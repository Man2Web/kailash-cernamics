import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("sales: quotation → order → reserve or dispatch → sent → delivered, returns", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  const balance = async (productId: string, batchId: string, stockType: string) =>
    (await t.prisma.stockBalance.aggregate({ where: { productId, batchId, stockType: stockType as never }, _sum: { qtyPcs: true } }))._sum.qtyPcs ?? 0;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const sanitary = await p.category.create({ data: { name: "WC", type: "SANITARY" } });
    const tile = await p.product.create({
      data: { sku: "TL-KJ-6012-CAL", name: "Calacatta Gold Glossy", brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 2, sqftPerBox: 15.5, mrpPaise: 248000n },
    });
    const wc = await p.product.create({
      data: { sku: "SN-HW-WC-ONE", name: "One-piece WC", brandId: brand.id, categoryId: sanitary.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 1850000n },
    });
    const local = await p.party.create({ data: { type: "CUSTOMER", segment: "CONTRACTOR", name: "Sri Murugan Constructions", phone: "9843012345", stateCode: "33" } });
    const kerala = await p.party.create({ data: { type: "CUSTOMER", name: "Kochi Interiors", stateCode: "32" } });
    const site = await p.site.create({ data: { partyId: local.id, name: "RS Puram villa" } });
    const batchA = await p.batch.create({ data: { productId: tile.id, batchNo: "B-A", shadeCode: "S1", caliber: "C1", grade: "PREMIUM" } });
    const batchB = await p.batch.create({ data: { productId: tile.id, batchNo: "B-B", shadeCode: "S2", caliber: "C1", grade: "PREMIUM" } });
    const ledger = t.app.get(LedgerService);
    const g = t.base.mainGodown.id;
    const b = t.base.branch.id;
    await t.prisma.tx(async (tx) => {
      const wcBatch = await ledger.defaultBatch(tx, wc.id);
      ids.wcBatch = wcBatch.id;
      await ledger.post(tx, [
        { branchId: b, productId: tile.id, batchId: batchA.id, godownId: g, qtyPcs: 40, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: b, productId: tile.id, batchId: batchB.id, godownId: g, qtyPcs: 10, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: b, productId: wc.id, batchId: wcBatch.id, godownId: g, qtyPcs: 5, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]);
    });
    Object.assign(ids, { tile: tile.id, wc: wc.id, local: local.id, kerala: kerala.id, site: site.id, batchA: batchA.id, batchB: batchB.id });
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("room-wise quotation computes area, boxes and GST on the server", async () => {
    const res = await owner.post("/api/quotations", {
      partyId: ids.local,
      siteId: ids.site,
      transportPaise: 50000,
      rooms: [
        { name: "Living", lengthFt: 12, widthFt: 10, areas: [{ areaType: "FLOOR", productId: ids.tile, priceBasis: "PER_SQFT", enteredRatePaise: 8000 }] },
        { name: "Bath", lengthFt: 8, widthFt: 6, heightFt: 7, deductionsSqft: 21, areas: [{ areaType: "WALL", wastagePct: 8, productId: ids.tile, priceBasis: "PER_BOX", enteredRatePaise: 124000 }] },
      ],
      items: [{ productId: ids.wc, qtyPcs: 1, priceBasis: "PER_UNIT", enteredRatePaise: 1850000 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const q = res.body;
    expect(q.number).toMatch(/^QT\/VLR\/\d{2}-\d{2}\/0001$/);
    const floor = q.rooms[0].areas[0];
    expect(floor.areaSqft).toBe(120);
    expect(floor.wastagePct).toBe(5);
    expect(floor.lines[0]).toMatchObject({ qtyPcs: 18, boxes: 9, loosePcs: 0, ratePaise: 62000 });
    const wall = q.rooms[1].areas[0];
    expect(wall.areaSqft).toBe(175); // 2 × 14 × 7 − 21
    expect(wall.lines[0].boxes).toBe(13); // 175 × 1.08 / 15.5 = 12.19 → 13
    expect(q.cgstPaise).toBe(q.sgstPaise);
    expect(q.igstPaise).toBe(0);
    expect(q.totalPaise % 100).toBe(0);
    ids.quote = q.id;
  });

  it("revision keeps the number and bumps the revision", async () => {
    const res = await owner.post(`/api/quotations/${ids.quote}/revise`);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.revisionNo).toBe(2);
    expect(res.body.number).toMatch(/0001$/);
    ids.quote = res.body.id;
    const share = await owner.get(`/api/quotations/${ids.quote}/share`);
    expect(share.body.whatsappUrl).toContain("wa.me/919843012345");
  });

  const orderFor = (route: "DRAFT" | "RESERVE" | "DISPATCH", lines: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
    owner.post("/api/sales-orders", { partyId: ids.local, route, lines, ...extra });
  const sendOff = (challanId: string, vehicleNo = "TN 37 AB 1234") => owner.post(`/api/challans/${challanId}/dispatch`, { vehicleNo, driverName: "Ravi", driverPhone: "9876500000" });

  it("an order made from a quotation takes the items and leaves every amount on the quotation", async () => {
    const conv = await owner.post(`/api/quotations/${ids.quote}/convert`);
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    expect(conv.body.stage).toBe("DRAFT");
    expect(conv.body.lines.map((l: any) => l.qtyPcs)).toEqual([18, 26, 1]);
    expect(JSON.stringify(conv.body)).not.toMatch(/(total|taxable|rate|cgst|discount|transport)Paise|discountPct/i);
    const quote = await owner.get(`/api/quotations/${ids.quote}`);
    expect(quote.body.totalPaise).toBeGreaterThan(0);
    const saved = await t.prisma.salesOrder.findUniqueOrThrow({ where: { id: conv.body.id }, include: { lines: true } });
    expect(saved.totalPaise).toBe(0n);
    expect(saved.lines.every((l) => l.ratePaise === 0n)).toBe(true);
    ids.order = conv.body.id;
  });

  it("Reserve holds each line from one batch for the customer; no stock leaves", async () => {
    // keep only the floor line for this test
    const upd = await owner.patch(`/api/sales-orders/${ids.order}`, { partyId: ids.local, siteId: ids.site, route: "RESERVE", lines: [{ productId: ids.tile, qtyPcs: 18 }] });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.stage).toBe("RESERVED");
    expect(upd.body.lines[0]).toMatchObject({ batchId: ids.batchA, reservedPcs: 18, waitingPcs: 0, outPcs: 0 });
    expect(upd.body.deliveries).toEqual([]);
    expect(await balance(ids.tile, ids.batchA, "RESERVED")).toBe(18);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(40);
    // a reserved order can no longer be edited or reserved again
    expect((await owner.patch(`/api/sales-orders/${ids.order}`, { partyId: ids.local, lines: [{ productId: ids.tile, qtyPcs: 2 }] })).status).toBe(400);
    expect((await owner.post(`/api/sales-orders/${ids.order}/reserve`)).status).toBe(400);
    const audit = await t.prisma.auditLog.findMany({ where: { entity: "sales_order", entityId: ids.order } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["create", "update", "reserve"]));
  });

  it("returns available batches when one batch is short", async () => {
    const res = await orderFor("RESERVE", [{ productId: ids.tile, qtyPcs: 30 }]);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("BATCH_SHORT");
    expect(res.body.batches.map((b: any) => b.available).sort((a: number, b: number) => a - b)).toEqual([10, 22]);
  });

  it("part of a reserved order goes to dispatch, the rest stays reserved; stock goes down only when it is sent", async () => {
    const line = (await owner.get(`/api/sales-orders/${ids.order}`)).body.lines[0].id;
    expect((await owner.post(`/api/sales-orders/${ids.order}/dispatch`, { lines: [{ orderLineId: line, qtyPcs: 20 }] })).status).toBe(400);
    const part = await owner.post(`/api/sales-orders/${ids.order}/dispatch`, { notes: "Send the living room first", lines: [{ orderLineId: line, qtyPcs: 8 }] });
    expect(part.status, JSON.stringify(part.body)).toBe(201);
    expect(part.body.stage).toBe("TO_DISPATCH");
    expect(part.body.lines[0]).toMatchObject({ reservedPcs: 10, waitingPcs: 8, outPcs: 0 });
    expect(part.body.deliveries).toHaveLength(1);
    expect(part.body.deliveries[0].number).toMatch(/^DC\/VLR/);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(40);

    ids.challan = part.body.deliveries[0].id;
    const sent = await sendOff(ids.challan);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    ids.dispatch = sent.body.id;
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(32);
    expect(await balance(ids.tile, ids.batchA, "RESERVED")).toBe(10);
    const order = (await owner.get(`/api/sales-orders/${ids.order}`)).body;
    expect(order.stage).toBe("PART_DISPATCHED");
    expect(order.lines[0]).toMatchObject({ reservedPcs: 10, waitingPcs: 0, outPcs: 8 });
    // the same goods cannot leave twice
    expect((await sendOff(ids.challan)).status).toBe(400);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(32);
  });

  it("the rest follows later; the order is delivered once every delivery is", async () => {
    const rest = await owner.post(`/api/sales-orders/${ids.order}/dispatch`);
    expect(rest.status, JSON.stringify(rest.body)).toBe(201);
    const second = rest.body.deliveries[1];
    expect(second.lines[0].qtyPcs).toBe(10);
    expect((await owner.post(`/api/sales-orders/${ids.order}/dispatch`)).status).toBe(400); // nothing left
    const d2 = await sendOff(second.id, "TN 38 CD 5678");
    expect((await owner.get(`/api/sales-orders/${ids.order}`)).body.stage).toBe("DISPATCHED");
    expect(await balance(ids.tile, ids.batchA, "RESERVED")).toBe(0);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(22);
    for (const id of [ids.dispatch, d2.body.id]) expect((await owner.post(`/api/dispatches/${id}/deliver`, { podPhoto: "/api/files/pod/x.jpg" })).status).toBe(201);
    expect((await owner.get(`/api/sales-orders/${ids.order}`)).body.stage).toBe("DELIVERED");
    expect((await owner.post(`/api/sales-orders/${ids.order}/cancel`, { reason: "late" })).status).toBe(400);
  });

  it("Dispatch puts a new order straight on the dispatch list, still reserved until it is sent", async () => {
    const res = await orderFor("DISPATCH", [{ productId: ids.wc, qtyPcs: 2 }], { partyId: ids.kerala });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.stage).toBe("TO_DISPATCH");
    expect(res.body.lines[0]).toMatchObject({ reservedPcs: 0, waitingPcs: 2 });
    expect(await balance(ids.wc, ids.wcBatch, "RESERVED")).toBe(2);
    expect(await balance(ids.wc, ids.wcBatch, "SALEABLE")).toBe(5);
    ids.wcOrder = res.body.id;
    ids.wcChallan = res.body.deliveries[0].id;
    // nothing about it is money
    for (const path of [`/api/sales-orders/${ids.wcOrder}`, "/api/sales-orders", `/api/challans/${ids.wcChallan}`, "/api/challans"]) {
      const body = JSON.stringify((await owner.get(path)).body);
      expect(body, path).not.toMatch(/(total|taxable|rate|cgst|igst|discount|loading|creditLimit|openingBalance)Paise/i);
    }
  });

  it("taking a delivery off the list leaves the goods reserved; cancelling a sent one brings the stock back", async () => {
    const off = await owner.post(`/api/challans/${ids.wcChallan}/cancel`);
    expect(off.status, JSON.stringify(off.body)).toBe(201);
    let order = (await owner.get(`/api/sales-orders/${ids.wcOrder}`)).body;
    expect(order.stage).toBe("RESERVED");
    expect(order.lines[0]).toMatchObject({ reservedPcs: 2, waitingPcs: 0 });
    expect(await balance(ids.wc, ids.wcBatch, "RESERVED")).toBe(2);
    expect((await sendOff(ids.wcChallan)).status).toBe(400);

    const again = (await owner.post(`/api/sales-orders/${ids.wcOrder}/dispatch`)).body.deliveries.find((d: any) => d.id !== ids.wcChallan);
    expect((await sendOff(again.id)).status).toBe(201);
    expect(await balance(ids.wc, ids.wcBatch, "SALEABLE")).toBe(3);
    expect((await owner.post(`/api/challans/${again.id}/cancel`)).status).toBe(201);
    expect(await balance(ids.wc, ids.wcBatch, "SALEABLE")).toBe(5);
    expect(await balance(ids.wc, ids.wcBatch, "RESERVED")).toBe(2);
    order = (await owner.get(`/api/sales-orders/${ids.wcOrder}`)).body;
    expect(order.stage).toBe("RESERVED");
    expect(order.lines[0].outPcs).toBe(0);
  });

  it("cancelling an order frees its stock and takes its waiting delivery off the list", async () => {
    const res = await orderFor("DISPATCH", [{ productId: ids.tile, qtyPcs: 4 }]);
    const challan = res.body.deliveries[0].id;
    const reserved = await balance(ids.tile, ids.batchA, "RESERVED");
    const off = await owner.post(`/api/sales-orders/${res.body.id}/cancel`, { reason: "Customer changed the design" });
    expect(off.status, JSON.stringify(off.body)).toBe(201);
    expect(off.body.stage).toBe("CANCELLED");
    expect(await balance(ids.tile, ids.batchA, "RESERVED")).toBe(reserved - 4);
    expect((await owner.get(`/api/challans/${challan}`)).body.status).toBe("CANCELLED");
    expect((await sendOff(challan)).status).toBe(400);
  });

  it("two people sending the same order at once make one delivery, not two", async () => {
    const res = await orderFor("RESERVE", [{ productId: ids.tile, qtyPcs: 4 }]);
    const both = await Promise.all([1, 2].map(() => owner.post(`/api/sales-orders/${res.body.id}/dispatch`)));
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    const order = (await owner.get(`/api/sales-orders/${res.body.id}`)).body;
    expect(order.deliveries).toHaveLength(1);
    const sends = await Promise.all([1, 2].map(() => sendOff(order.deliveries[0].id)));
    expect(sends.map((r) => r.status).sort()).toEqual([201, 400]);
    expect((await owner.get(`/api/sales-orders/${res.body.id}`)).body.lines[0].outPcs).toBe(4);
    ids.sentChallan = order.deliveries[0].id;
  });

  it("the order list filters by stage", async () => {
    const stage = async (s: string) => (await owner.get(`/api/sales-orders?stage=${s}`)).body.items;
    expect((await stage("DELIVERED")).map((o: any) => o.id)).toEqual([ids.order]);
    expect((await stage("RESERVED")).map((o: any) => o.id)).toEqual([ids.wcOrder]);
    expect((await stage("CANCELLED")).every((o: any) => o.stage === "CANCELLED")).toBe(true);
    expect((await stage("DISPATCHED"))).toHaveLength(1);
    expect((await owner.get("/api/sales-orders?stage=NOPE")).status).toBe(400);
  });

  it("goods come back from a sent delivery as saleable or damaged stock, never more than was sent, with no credit note", async () => {
    const key = `delivery-${ids.sentChallan}`;
    const found = (await owner.get("/api/sales-returns/sources?q=murugan")).body.items;
    expect(found.map((s: any) => s.id)).toContain(key);
    const src = (await owner.get(`/api/sales-returns/sources/${key}`)).body;
    const line = src.lines[0];
    expect(line).toMatchObject({ qtyPcs: 4, leftPcs: 4 });
    const batch = line.batchId as string;
    const before = await balance(ids.tile, batch, "SALEABLE");
    const res = await owner.post("/api/sales-returns", {
      challanId: ids.sentChallan,
      reason: "Cracked in transit",
      lines: [{ lineId: line.id, qtyPcs: 1, toStockType: "DAMAGED" }, { lineId: line.id, qtyPcs: 2, toStockType: "SALEABLE" }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.challan.id).toBe(ids.sentChallan);
    expect(JSON.stringify(res.body)).not.toMatch(/creditNote|totalPaise/);
    expect(await balance(ids.tile, batch, "DAMAGED")).toBe(1);
    expect(await balance(ids.tile, batch, "SALEABLE")).toBe(before + 2);
    expect(await t.prisma.creditNote.count()).toBe(0);
    expect((await owner.get(`/api/sales-returns/sources/${key}`)).body.lines[0].leftPcs).toBe(1);
    const tooMany = await owner.post("/api/sales-returns", { challanId: ids.sentChallan, lines: [{ lineId: line.id, qtyPcs: 2, toStockType: "SALEABLE" }] });
    expect(tooMany.status).toBe(400);
    // a delivery that has returns can no longer be cancelled
    expect((await owner.post(`/api/challans/${ids.sentChallan}/cancel`)).status).toBe(400);
    expect((await owner.get(`/api/sales-returns/sources/delivery-${ids.wcChallan}`)).status).toBe(400); // never sent
  });

  it("who may do what: sales staff route orders, the godown sends deliveries, others are refused", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const godown = await loginAs(t.app, "godown@kailashceramics.com");
    const res = await sales.post("/api/sales-orders", { partyId: ids.local, route: "DISPATCH", lines: [{ productId: ids.tile, qtyPcs: 2 }] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await godown.post(`/api/sales-orders/${res.body.id}/dispatch`)).status).toBe(403);
    expect((await godown.post("/api/sales-orders", { partyId: ids.local, route: "RESERVE", lines: [{ productId: ids.tile, qtyPcs: 2 }] })).status).toBe(403);
    expect((await godown.post(`/api/challans/${res.body.deliveries[0].id}/dispatch`, { vehicleNo: "TN 37 AB 1234" })).status).toBe(201);
  });

  it("goods billed on an older invoice still get their challan, vehicle and delivery, without touching stock again", async () => {
    const inv = await t.prisma.invoice.create({
      data: {
        branchId: t.base.branch.id, number: "KC/VLR/OLD/1", date: new Date(), partyId: ids.kerala, placeOfSupply: "32", isInterState: true, status: "POSTED", totalPaise: 4366000n,
        lines: { create: [{ productId: ids.wc, batchId: ids.wcBatch, godownId: t.base.mainGodown.id, hsn: "6910", qtyPcs: 2, ratePaise: 1850000n, gstRate: 18 }] },
      },
      include: { lines: true },
    });
    const list = (await owner.get("/api/challans/invoices?q=kochi")).body;
    expect(list.items.map((i: any) => i.id)).toEqual([inv.id]);
    expect(JSON.stringify(list)).not.toMatch(/Paise/);
    const stock = await balance(ids.wc, ids.wcBatch, "SALEABLE");
    const c = await owner.post("/api/challans", { invoiceId: inv.id });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const d = await sendOff(c.body.id);
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect((await owner.post(`/api/dispatches/${d.body.id}/deliver`, {})).status).toBe(201);
    expect((await owner.get(`/api/challans/${c.body.id}`)).body.status).toBe("COMPLETED");
    expect(await balance(ids.wc, ids.wcBatch, "SALEABLE")).toBe(stock);
    expect((await owner.get("/api/challans/invoices")).body.items).toEqual([]);
    // and its goods can still come back
    const back = await owner.post("/api/sales-returns", { invoiceId: inv.id, lines: [{ lineId: inv.lines[0].id, qtyPcs: 1, toStockType: "SALEABLE" }] });
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    expect(await balance(ids.wc, ids.wcBatch, "SALEABLE")).toBe(stock + 1);
  });
});
