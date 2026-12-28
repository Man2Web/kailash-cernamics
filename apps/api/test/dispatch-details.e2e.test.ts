import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("dispatch details: every item sent to dispatch with its challan, vehicle and delivery state", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  const sell = async (route: "RESERVE" | "DISPATCH", lines: { productId: string; qtyPcs: number }[]) => {
    const order = await owner.post("/api/sales-orders", { partyId: ids.customer, route, lines });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    return order.body;
  };
  const rowsOf = (items: any[], orderId: string) => items.filter((r) => r.docId === orderId).map((r) => [r.product.sku, r.state]).sort();

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const sanitary = await p.category.create({ data: { name: "WC", type: "SANITARY" } });
    const tile = await p.product.create({
      data: { sku: "TL-KJ-6060-IVY", name: "Ivory Matt", brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 60000n },
    });
    const wc = await p.product.create({ data: { sku: "SN-HW-WC", name: "One-piece WC", brandId: brand.id, categoryId: sanitary.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 60000n } });
    ids.customer = (await p.party.create({ data: { type: "CUSTOMER", name: "Lakshmi Builders", phone: "9843099999", stateCode: "33" } })).id;
    const batch = await p.batch.create({ data: { productId: tile.id, batchNo: "IV-1", shadeCode: "S1", caliber: "C1" } });
    const ledger = t.app.get(LedgerService);
    await t.prisma.tx(async (tx) => {
      const wcBatch = await ledger.defaultBatch(tx, wc.id);
      await ledger.post(tx, [
        { branchId: t.base.branch.id, productId: tile.id, batchId: batch.id, godownId: t.base.mainGodown.id, qtyPcs: 100, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: t.base.branch.id, productId: wc.id, batchId: wcBatch.id, godownId: t.base.mainGodown.id, qtyPcs: 10, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]);
    });
    Object.assign(ids, { tile: tile.id, wc: wc.id });

    // A: 8 tiles + 2 WCs; half the tiles are sent, the WCs wait on the list, the other tiles stay reserved
    const a = await sell("RESERVE", [{ productId: tile.id, qtyPcs: 8 }, { productId: wc.id, qtyPcs: 2 }]);
    const line = (productId: string) => a.lines.find((l: any) => l.productId === productId).id;
    const ca = (await owner.post(`/api/sales-orders/${a.id}/dispatch`, { lines: [{ orderLineId: line(tile.id), qtyPcs: 4 }] })).body.deliveries[0];
    expect((await owner.post(`/api/challans/${ca.id}/dispatch`, { vehicleNo: "TN 37 AB 1234", driverName: "Ravi", driverPhone: "9876500000" })).status).toBe(201);
    expect((await owner.post(`/api/sales-orders/${a.id}/dispatch`, { lines: [{ orderLineId: line(wc.id), qtyPcs: 2 }] })).status).toBe(201);
    ids.a = a.id;

    // B: delivered in full
    const b = await sell("DISPATCH", [{ productId: tile.id, qtyPcs: 4 }]);
    const db = await owner.post(`/api/challans/${b.deliveries[0].id}/dispatch`, { vehicleNo: "TN 38 CD 5678", driverName: "Kumar" });
    expect((await owner.post(`/api/dispatches/${db.body.id}/deliver`, {})).status).toBe(201);
    ids.b = b.id;

    // C: billed on an older invoice; one of its two WCs is on a challan that has left
    const c = await p.invoice.create({
      data: {
        branchId: t.base.branch.id, number: "KC/VLR/OLD/9", date: new Date(Date.now() - 5 * 86_400_000), partyId: ids.customer, placeOfSupply: "33", status: "POSTED",
        lines: { create: [{ productId: wc.id, hsn: "6910", qtyPcs: 2, ratePaise: 60000n, gstRate: 18 }, { productId: tile.id, batchId: batch.id, hsn: "6907", qtyPcs: 4, ratePaise: 60000n, gstRate: 18, sortOrder: 1 }] },
      },
      include: { lines: true },
    });
    const cc = await owner.post("/api/challans", { invoiceId: c.id, lines: [{ invoiceLineId: c.lines.find((l) => l.productId === wc.id)!.id, qtyPcs: 1 }] });
    expect(cc.status, JSON.stringify(cc.body)).toBe(201);
    expect((await owner.post(`/api/challans/${cc.body.id}/dispatch`, { vehicleNo: "TN 37 AB 1234" })).status).toBe(201);
    ids.c = c.id;
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("lists every item with its dispatch state, vehicle and driver, orders before older invoices, and no prices", async () => {
    const r = await owner.get("/api/challans/dispatch-details?pageSize=100");
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(5);
    expect(rowsOf(r.body.items, ids.a)).toEqual([
      ["SN-HW-WC", "READY"],
      ["TL-KJ-6060-IVY", "DISPATCHED"],
    ]);
    expect(rowsOf(r.body.items, ids.b)).toEqual([["TL-KJ-6060-IVY", "DELIVERED"]]);
    expect(rowsOf(r.body.items, ids.c)).toEqual([
      ["SN-HW-WC", "PART_DISPATCHED"],
      ["TL-KJ-6060-IVY", "NOT_DISPATCHED"],
    ]);
    expect(r.body.items.map((x: any) => x.docType)).toEqual(["ORDER", "ORDER", "ORDER", "INVOICE", "INVOICE"]);

    const sent = r.body.items.find((x: any) => x.docId === ids.a && x.product.sku === "TL-KJ-6060-IVY");
    expect(sent).toMatchObject({ qtyText: "1 box (15.5 sq ft)", dispatchedText: "1 box (15.5 sq ft)", vehicle: "TN37AB1234", driver: "Ravi · 9876500000" });
    expect(sent.docNo).toMatch(/^SO\/VLR/);
    expect(sent.customer).toMatchObject({ name: "Lakshmi Builders", phone: "9843099999" });
    expect(sent.batch).toEqual({ batchNo: "IV-1", shadeCode: "S1" });
    expect(JSON.stringify(r.body)).not.toMatch(/Paise/);
  });

  it("pages run on from orders into older invoices without gaps or repeats", async () => {
    const all = (await owner.get("/api/challans/dispatch-details?pageSize=100")).body.items.map((x: any) => x.id);
    const paged: string[] = [];
    for (const page of [1, 2, 3]) {
      const r = (await owner.get(`/api/challans/dispatch-details?pageSize=2&page=${page}`)).body;
      expect(r.total).toBe(5);
      paged.push(...r.items.map((x: any) => x.id));
    }
    expect(paged).toEqual(all);
  });

  it("filters by state and searches by vehicle and order number", async () => {
    const delivered = await owner.get("/api/challans/dispatch-details?state=DELIVERED");
    expect(delivered.body.items.map((x: any) => x.docId)).toEqual([ids.b]);
    const pending = await owner.get("/api/challans/dispatch-details?state=NOT_DISPATCHED");
    expect(pending.body.items.map((x: any) => x.docId)).toEqual([ids.c]);
    const byVehicle = await owner.get("/api/challans/dispatch-details?q=TN 38");
    expect([...new Set(byVehicle.body.items.map((x: any) => x.docId))]).toEqual([ids.b]);
    const no = delivered.body.items[0].docNo;
    expect((await owner.get(`/api/challans/dispatch-details?q=${encodeURIComponent(no)}`)).body.items.map((x: any) => x.docId)).toEqual([ids.b]);
  });

  it("summarises items and boxes per state, boxes sent per day, and who is still waiting", async () => {
    const r = await owner.get("/api/challans/dispatch-summary?period=30");
    expect(r.status).toBe(200);
    expect(Object.fromEntries(r.body.byState.map((s: any) => [s.state, [s.items, s.boxes]]))).toEqual({
      NOT_DISPATCHED: [1, 1],
      READY: [1, 2],
      PART_DISPATCHED: [1, 2],
      DISPATCHED: [1, 1],
      DELIVERED: [1, 1],
    });
    expect(r.body.totals).toEqual({ items: 5, boxes: 7, dispatchedBoxes: 3 });
    expect(r.body.byDay).toHaveLength(1);
    expect(r.body.byDay[0]).toMatchObject({ dispatches: 3, boxes: 3, delivered: 1 });
    expect(r.body.byDay[0].vehicles.sort()).toEqual(["TN37AB1234", "TN38CD5678"]);
    // order A's 2 WCs, and 1 WC + 1 tile box of the older invoice
    expect(r.body.waiting).toEqual([{ customer: "Lakshmi Builders", phone: "9843099999", orders: 2, boxes: 4 }]);
  });

  it("follows the challans module switch", async () => {
    const attendance = await loginAs(t.app, "godown@kailashceramics.com");
    expect((await attendance.get("/api/challans/dispatch-details")).status).toBe(200);
  });
});
