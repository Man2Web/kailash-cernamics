import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("reports: sales in boxes by employee, day, month, year, warehouse and brand", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  /** order → invoice → post; returns the invoice id */
  const sell = async (_date: string, lines: { productId: string; qtyPcs: number }[]) => {
    const order = await owner.post("/api/sales-orders", { partyId: ids.customer, confirm: true, lines: lines.map((l) => ({ ...l, priceBasis: "PER_UNIT", enteredRatePaise: 50000 })) });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const draft = await owner.post(`/api/sales-orders/${order.body.id}/invoice`);
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const posted = await owner.post(`/api/invoices/${draft.body.id}/post`);
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    return draft.body.id as string;
  };
  const run = async (name: string, extra = "") =>
    (await owner.get(`/api/reports/${name}?from=2026-03-01T00:00:00%2B05:30&to=2026-12-31T00:00:00%2B05:30${extra}`)).body;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const kaj = await p.brand.create({ data: { name: "Kajaria" } });
    const hw = await p.brand.create({ data: { name: "Hindware" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const wcCat = await p.category.create({ data: { name: "WC", type: "SANITARY" } });
    const tile = await p.product.create({ data: { sku: "TL-KJ-6060-IVY", name: "Ivory Matt", brandId: kaj.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", allowLooseSale: true, pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 60000n } });
    const wc = await p.product.create({ data: { sku: "SN-HW-WC", name: "One-piece WC", brandId: hw.id, categoryId: wcCat.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 60000n } });
    ids.customer = (await p.party.create({ data: { type: "CUSTOMER", name: "Lakshmi Builders", stateCode: "33" } })).id;
    const ledger = t.app.get(LedgerService);
    await t.prisma.tx(async (tx) => {
      const b = await tx.batch.create({ data: { productId: tile.id, batchNo: "IV-1", shadeCode: "S1", caliber: "C1" } });
      const wb = await ledger.defaultBatch(tx, wc.id);
      await ledger.post(tx, [
        { branchId: t.base.branch.id, productId: tile.id, batchId: b.id, godownId: t.base.mainGodown.id, qtyPcs: 400, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: t.base.branch.id, productId: wc.id, batchId: wb.id, godownId: t.base.mainGodown.id, qtyPcs: 20, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]);
    });
    Object.assign(ids, { tile: tile.id, wc: wc.id, kaj: kaj.id, hw: hw.id });
    const sales: [string, string][] = [
      ["2026-03-20", await sell("2026-03-20", [{ productId: tile.id, qtyPcs: 40 }])], // FY 2025-26: 10 boxes
      ["2026-12-05", await sell("2026-12-05", [{ productId: tile.id, qtyPcs: 22 }, { productId: wc.id, qtyPcs: 2 }])], // 5.5 boxes + 2 units
      ["2026-12-05", await sell("2026-12-05", [{ productId: tile.id, qtyPcs: 8 }])], // 2 boxes
    ];
    // back-date after posting, so the credit check on later orders does not see an old overdue bill
    for (const [date, id] of sales) await p.invoice.update({ where: { id }, data: { date: new Date(`${date}T10:00:00+05:30`) } });
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("lists the six box reports", async () => {
    const keys = (await owner.get("/api/reports")).body.map((r: any) => r.key);
    expect(keys).toEqual(expect.arrayContaining(["boxes-by-salesperson", "boxes-by-day", "boxes-by-month", "boxes-by-year", "boxes-by-warehouse", "boxes-by-brand"]));
  });

  it("counts tiles in boxes and sanitary in units, per day, month and financial year", async () => {
    const day = await run("boxes-by-day");
    expect(day.rows.map((r: any) => [r.name, r.invoices, r.boxes, r.units])).toEqual([
      ["2026-12-05", 2, 7.5, 2],
      ["2026-03-20", 1, 10, 0],
    ]);
    expect(day.totals).toMatchObject({ boxes: 17.5, units: 2 });
    const month = await run("boxes-by-month");
    expect(month.rows.map((r: any) => [r.name, r.boxes])).toEqual([["Dec 2026", 7.5], ["Mar 2026", 10]]);
    const year = await run("boxes-by-year");
    expect(year.rows.map((r: any) => [r.name, r.boxes])).toEqual([["FY 2026-27", 7.5], ["FY 2025-26", 10]]);
  });

  it("groups by brand, warehouse and employee, and filters combine", async () => {
    const brand = await run("boxes-by-brand");
    expect(brand.rows.map((r: any) => [r.name, r.boxes, r.units])).toEqual([["Kajaria", 17.5, 0], ["Hindware", 0, 2]]);
    const wh = await run("boxes-by-warehouse");
    expect(wh.rows).toHaveLength(1);
    expect(wh.rows[0].boxes).toBe(17.5);
    const emp = await run("boxes-by-salesperson");
    // the invoices record who sold them, so nothing lands under "Not set"
    expect(emp.rows.map((r: any) => [r.name, r.boxes])).toEqual([[expect.not.stringMatching(/Not set/), 17.5]]);
    const me = emp.options.salespersonId.find((o: any) => o.label === emp.rows[0].name);
    expect((await run("boxes-by-day", `&salespersonId=${me.value}`)).totals.boxes).toBe(17.5);
    expect(emp.options.brandId.map((o: any) => o.label)).toEqual(["Hindware", "Kajaria"]);
    const kajByMonth = await run("boxes-by-month", `&brandId=${ids.hw}`);
    expect(kajByMonth.rows.map((r: any) => [r.name, r.boxes, r.units])).toEqual([["Dec 2026", 0, 2]]);
  });
});
