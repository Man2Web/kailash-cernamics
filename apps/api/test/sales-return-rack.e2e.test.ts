import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("sales return: stock goes back to its original position (godown, shade lot and rack)", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  const onRack = async (rackId: string | null, stockType = "SALEABLE") =>
    (await t.prisma.stockBalance.aggregate({ where: { productId: ids.tile, batchId: ids.batch, rackId, stockType: stockType as never }, _sum: { qtyPcs: true } }))._sum.qtyPcs ?? 0;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const tile = await p.product.create({
      data: { sku: "TL-KJ-6060-IVY", name: "Ivory Matt", brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 60000n },
    });
    const batch = await p.batch.create({ data: { productId: tile.id, batchNo: "IV-1", shadeCode: "S1", caliber: "C1" } });
    const g = t.base.mainGodown.id;
    const rackA = await p.rack.create({ data: { godownId: g, code: "RA", name: "Rack RA" } });
    const rackB = await p.rack.create({ data: { godownId: g, code: "RB", name: "Rack RB" } });
    const customer = await p.party.create({ data: { type: "CUSTOMER", name: "Lakshmi Builders", phone: "9843099999", stateCode: "33" } });
    // 12 pcs on rack A, 20 on rack B, nothing loose
    const ledger = t.app.get(LedgerService);
    await t.prisma.tx((tx) =>
      ledger.post(tx, [
        { branchId: t.base.branch.id, productId: tile.id, batchId: batch.id, godownId: g, rackId: rackA.id, qtyPcs: 12, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: t.base.branch.id, productId: tile.id, batchId: batch.id, godownId: g, rackId: rackB.id, qtyPcs: 20, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]),
    );
    Object.assign(ids, { tile: tile.id, batch: batch.id, rackA: rackA.id, rackB: rackB.id, customer: customer.id });

    // sell 28 pcs: the ledger takes the largest rack first → 20 from B, 8 from A
    const order = await owner.post("/api/sales-orders", { partyId: customer.id, confirm: true, lines: [{ productId: tile.id, qtyPcs: 28, priceBasis: "PER_UNIT", enteredRatePaise: 50000 }] });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const draft = await owner.post(`/api/sales-orders/${order.body.id}/invoice`);
    expect((await owner.post(`/api/invoices/${draft.body.id}/post`)).status).toBe(201);
    const inv = (await owner.get(`/api/invoices/${draft.body.id}`)).body;
    ids.invoice = inv.id;
    ids.line = inv.lines[0].id;
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("the sale emptied rack B and took 8 from rack A", async () => {
    expect(await onRack(ids.rackA)).toBe(4);
    expect(await onRack(ids.rackB)).toBe(0);
  });

  it("a saleable return refills the racks it came from, not a loose pile", async () => {
    const r = await owner.post("/api/sales-returns", { invoiceId: ids.invoice, reason: "Extra boxes", lines: [{ invoiceLineId: ids.line, qtyPcs: 24, toStockType: "SALEABLE" }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // 20 back to B (drawn first), 4 back to A
    expect(await onRack(ids.rackB)).toBe(20);
    expect(await onRack(ids.rackA)).toBe(8);
    expect(await onRack(null)).toBe(0);
  });

  it("a second return only fills what is still missing on each rack; damaged goes to damaged stock", async () => {
    const r = await owner.post("/api/sales-returns", {
      invoiceId: ids.invoice,
      lines: [{ invoiceLineId: ids.line, qtyPcs: 2, toStockType: "SALEABLE" }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await onRack(ids.rackA)).toBe(10);
    const d = await owner.post("/api/sales-returns", { invoiceId: ids.invoice, lines: [{ invoiceLineId: ids.line, qtyPcs: 2, toStockType: "DAMAGED" }] });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(await onRack(null, "DAMAGED")).toBe(2);
    expect(await onRack(ids.rackA)).toBe(10);
  });
});
