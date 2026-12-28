import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("sold details: reserved order lines with the customer's hold note and days", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const tile = await p.product.create({
      data: { sku: "TL-KJ-6060-IVY", name: "Ivory Matt", brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 90000n },
    });
    const customer = await p.party.create({ data: { type: "CUSTOMER", name: "Lakshmi Builders", phone: "9843099999", stateCode: "33" } });
    const batch = await p.batch.create({ data: { productId: tile.id, batchNo: "IV-1", shadeCode: "S1", caliber: "C1" } });
    const ledger = t.app.get(LedgerService);
    await t.prisma.tx((tx) =>
      ledger.post(tx, [{ branchId: t.base.branch.id, productId: tile.id, batchId: batch.id, godownId: t.base.mainGodown.id, qtyPcs: 100, stockType: "SALEABLE", refType: "OPENING", refId: "test" }]),
    );
    Object.assign(ids, { tile: tile.id, customer: customer.id, brand: brand.id });

    const order = (date: Date, qtyPcs: number, hold: Record<string, unknown>) =>
      owner.post("/api/sales-orders", { partyId: customer.id, date, route: "RESERVE", ...hold, lines: [{ productId: tile.id, qtyPcs }] });

    // 10 days ago, asked to hold 3 days → 7 days over
    const late = await order(daysAgo(10), 8, { customerHoldNote: "Customer asked to hold, site not ready", customerHoldDays: 3 });
    expect(late.status, JSON.stringify(late.body)).toBe(201);
    expect(late.body.status).toBe("APPROVED");
    expect(late.body.customerHoldDays).toBe(3);
    ids.late = late.body.id;

    // today, hold 5 days → 5 days left
    const fresh = await order(new Date(), 12, { customerHoldNote: "Collect after Pongal", customerHoldDays: 5 });
    ids.fresh = fresh.body.id;

    // no hold asked
    ids.plain = (await order(daysAgo(2), 4, {})).body.id;
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("lists reserved lines, overdue holds first, with days left and no prices", async () => {
    const r = await owner.get("/api/sales-orders/sold");
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(3);
    expect(r.body.items.map((i: any) => [i.orderId, i.holdStatus, i.daysLeft, i.reservedPcs])).toEqual([
      [ids.late, "OVERDUE", -7, 8],
      [ids.fresh, "ON_HOLD", 5, 12],
      [ids.plain, "NO_HOLD", null, 4],
    ]);
    const late = r.body.items[0];
    expect(late.holdNote).toBe("Customer asked to hold, site not ready");
    expect(late.reservedText).toBe("2 box (31.0 sq ft)");
    expect(late.customer).toMatchObject({ name: "Lakshmi Builders", phone: "9843099999" });
    expect(late.batch).toEqual({ batchNo: "IV-1", shadeCode: "S1" });
    expect(late.godown).toBe(t.base.mainGodown.name);
    expect(JSON.stringify(r.body)).not.toMatch(/Paise/);
  });

  it("filters by hold status and searches the description", async () => {
    const overdue = await owner.get("/api/sales-orders/sold?hold=OVERDUE");
    expect(overdue.body.items.map((i: any) => i.orderId)).toEqual([ids.late]);
    const search = await owner.get("/api/sales-orders/sold?q=pongal");
    expect(search.body.items.map((i: any) => i.orderId)).toEqual([ids.fresh]);
  });

  it("changes the hold on a reserved order, validates days and writes an audit row", async () => {
    expect((await owner.patch(`/api/sales-orders/${ids.plain}/hold`, { customerHoldNote: "Hold", customerHoldDays: 0 })).status).toBe(400);
    const r = await owner.patch(`/api/sales-orders/${ids.plain}/hold`, { customerHoldNote: "Customer will collect after painting", customerHoldDays: 10 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.customerHoldDays).toBe(10);
    const row = (await owner.get("/api/sales-orders/sold")).body.items.find((i: any) => i.orderId === ids.plain);
    expect(row).toMatchObject({ holdStatus: "ON_HOLD", daysLeft: 8 });
    const audit = await t.prisma.auditLog.findFirst({ where: { entity: "sales_order", entityId: ids.plain, action: "customer_hold" } });
    expect(audit?.after).toMatchObject({ customerHoldDays: 10 });
  });

  it("what is sent to dispatch drops off the list; the part left behind stays", async () => {
    const row = async () => (await owner.get("/api/sales-orders/sold")).body.items.find((i: any) => i.orderId === ids.fresh);
    const line = (await row()).id;
    const part = await owner.post(`/api/sales-orders/${ids.fresh}/dispatch`, { lines: [{ orderLineId: line, qtyPcs: 8 }] });
    expect(part.status, JSON.stringify(part.body)).toBe(201);
    expect((await row()).reservedPcs).toBe(4);
    expect((await owner.post(`/api/sales-orders/${ids.fresh}/dispatch`)).status).toBe(201);
    expect(await row()).toBeUndefined();
  });

  it("needs permission to change a hold", async () => {
    const godown = await loginAs(t.app, "godown@kailashceramics.com");
    expect((await godown.patch(`/api/sales-orders/${ids.late}/hold`, { customerHoldDays: 30 })).status).toBe(403);
  });
});
