import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("dispatch details: every item sold with its challan, vehicle and delivery state", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  /** order → invoice → post; returns the posted invoice with its lines */
  const sell = async (lines: { productId: string; qtyPcs: number }[]) => {
    const order = await owner.post("/api/sales-orders", { partyId: ids.customer, confirm: true, lines: lines.map((l) => ({ ...l, priceBasis: "PER_UNIT", enteredRatePaise: 50000 })) });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const draft = await owner.post(`/api/sales-orders/${order.body.id}/invoice`);
    expect((await owner.post(`/api/invoices/${draft.body.id}/post`)).status).toBe(201);
    return (await owner.get(`/api/invoices/${draft.body.id}`)).body;
  };
  const rowsOf = (items: any[], invoiceId: string) => items.filter((r) => r.invoiceId === invoiceId).map((r) => [r.product.sku, r.state]).sort();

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

    // A: 8 tiles + 2 WCs; half the tiles go on a challan that is sent, the WCs stay
    const a = await sell([{ productId: tile.id, qtyPcs: 8 }, { productId: wc.id, qtyPcs: 2 }]);
    const tileLine = a.lines.find((l: any) => l.productId === tile.id);
    const ca = await owner.post("/api/challans", { invoiceId: a.id, lines: [{ invoiceLineId: tileLine.id, qtyPcs: 4 }] });
    expect(ca.status, JSON.stringify(ca.body)).toBe(201);
    expect((await owner.post(`/api/challans/${ca.body.id}/dispatch`, { vehicleNo: "TN 37 AB 1234", driverName: "Ravi", driverPhone: "9876500000" })).status).toBe(201);
    ids.a = a.id;

    // B: delivered in full
    const b = await sell([{ productId: tile.id, qtyPcs: 4 }]);
    const cb = await owner.post("/api/challans", { invoiceId: b.id });
    const db = await owner.post(`/api/challans/${cb.body.id}/dispatch`, { vehicleNo: "TN 38 CD 5678", driverName: "Kumar" });
    expect((await owner.post(`/api/dispatches/${db.body.id}/deliver`, {})).status).toBe(201);
    ids.b = b.id;

    // C: challan made, not yet sent
    const c = await sell([{ productId: wc.id, qtyPcs: 1 }]);
    expect((await owner.post("/api/challans", { invoiceId: c.id })).status).toBe(201);
    ids.c = c.id;
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("lists every sold item with its dispatch state, vehicle and driver, and no prices", async () => {
    const r = await owner.get("/api/challans/dispatch-details?pageSize=100");
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(4);
    expect(rowsOf(r.body.items, ids.a)).toEqual([
      ["SN-HW-WC", "NOT_DISPATCHED"],
      ["TL-KJ-6060-IVY", "PART_DISPATCHED"],
    ]);
    expect(rowsOf(r.body.items, ids.b)).toEqual([["TL-KJ-6060-IVY", "DELIVERED"]]);
    expect(rowsOf(r.body.items, ids.c)).toEqual([["SN-HW-WC", "READY"]]);

    const sent = r.body.items.find((x: any) => x.invoiceId === ids.a && x.product.sku === "TL-KJ-6060-IVY");
    expect(sent).toMatchObject({ qtyText: "2 box (31.0 sq ft)", dispatchedText: "1 box (15.5 sq ft)", vehicle: "TN37AB1234", driver: "Ravi · 9876500000" });
    expect(sent.customer).toMatchObject({ name: "Lakshmi Builders", phone: "9843099999" });
    expect(sent.batch).toEqual({ batchNo: "IV-1", shadeCode: "S1" });
    expect(JSON.stringify(r.body)).not.toMatch(/Paise/);
  });

  it("filters by state and searches by vehicle number", async () => {
    const delivered = await owner.get("/api/challans/dispatch-details?state=DELIVERED");
    expect(delivered.body.items.map((x: any) => x.invoiceId)).toEqual([ids.b]);
    const pending = await owner.get("/api/challans/dispatch-details?state=NOT_DISPATCHED");
    expect(pending.body.total).toBe(1);
    const byVehicle = await owner.get("/api/challans/dispatch-details?q=TN 38");
    expect([...new Set(byVehicle.body.items.map((x: any) => x.invoiceId))]).toEqual([ids.b]);
  });

  it("summarises items and boxes per state, boxes sent per day, and who is still waiting", async () => {
    const r = await owner.get("/api/challans/dispatch-summary?period=30");
    expect(r.status).toBe(200);
    expect(Object.fromEntries(r.body.byState.map((s: any) => [s.state, [s.items, s.boxes]]))).toEqual({
      NOT_DISPATCHED: [1, 2],
      READY: [1, 1],
      PART_DISPATCHED: [1, 2],
      DISPATCHED: [0, 0],
      DELIVERED: [1, 1],
    });
    expect(r.body.totals).toEqual({ items: 4, boxes: 6, dispatchedBoxes: 2 });
    expect(r.body.byDay).toHaveLength(1);
    expect(r.body.byDay[0]).toMatchObject({ dispatches: 2, boxes: 2, delivered: 1 });
    expect(r.body.byDay[0].vehicles.sort()).toEqual(["TN37AB1234", "TN38CD5678"]);
    // invoices A (2 tile boxes − 1 sent + 2 WCs) and C (1 WC) are still waiting
    expect(r.body.waiting).toEqual([{ customer: "Lakshmi Builders", phone: "9843099999", invoices: 2, boxes: 4 }]);
  });

  it("follows the challans module switch", async () => {
    const attendance = await loginAs(t.app, "godown@kailashceramics.com");
    expect((await attendance.get("/api/challans/dispatch-details")).status).toBe(200);
  });
});
