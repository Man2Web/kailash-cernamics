import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { inventoryFixtures } from "./inventory-fixtures";

describe("GRN date-wise report: boxes per day and per design", () => {
  let t: TestCtx;
  let fx: Awaited<ReturnType<typeof inventoryFixtures>>;
  let owner: Awaited<ReturnType<typeof loginAs>>;

  const grn = async (date: string, lines: { productId: string; qtyPcs: number; damagedPcs?: number; batchNo?: string }[], post = true, supplierId = fx.supplier.id) => {
    const res = await owner.post("/api/grns", {
      date,
      supplierId,
      godownId: t.base.mainGodown.id,
      lines: lines.map((l) => ({ batchNo: l.batchNo ?? "B1", shadeCode: "S1", caliber: "C1", ratePaise: 10000, damagedPcs: 0, ...l })),
    });
    expect(res.status).toBe(201);
    if (post) expect((await owner.post(`/api/grns/${res.body.id}/post`)).status).toBe(201);
    return res.body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    fx = await inventoryFixtures(t.prisma);
    owner = await loginAs(t.app);
    // 1 Dec: 80 tile pcs (10 boxes) + 5 WCs; 2 Dec: 160 tile pcs with 8 broken (19 good boxes), and a draft that must not count
    await grn("2026-12-01", [{ productId: fx.tile.id, qtyPcs: 80 }, { productId: fx.wc.id, qtyPcs: 5 }]);
    await grn("2026-12-02", [{ productId: fx.tile.id, qtyPcs: 160, damagedPcs: 8 }], true, fx.outsider.id);
    await grn("2026-12-02", [{ productId: fx.tile.id, qtyPcs: 800 }], false);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("totals good boxes per day, newest first, with the designs of each day", async () => {
    const res = await owner.get("/api/grns/date-wise?from=2026-12-01&to=2026-12-02");
    expect(res.status).toBe(200);
    expect(res.body.byDate.map((d: any) => [d.date, d.boxes, d.grnCount])).toEqual([
      ["2026-12-02", 19, 1],
      ["2026-12-01", 15, 1],
    ]);
    expect(res.body.byDate[0].damagedPcs).toBe(8);
    expect(res.body.byDate[1].designs.map((d: any) => [d.name, d.boxes])).toEqual([
      [fx.tile.name, 10],
      [fx.wc.name, 5],
    ]);
    expect(res.body.totals).toMatchObject({ boxes: 34, grnCount: 2, designCount: 2 });
  });

  it("totals by design for the period, and filters by supplier", async () => {
    const res = await owner.get("/api/grns/date-wise?from=2026-12-01&to=2026-12-02");
    const tile = res.body.byDesign.find((d: any) => d.productId === fx.tile.id);
    expect(tile).toMatchObject({ boxes: 29, pcs: 232, damagedPcs: 8, grnCount: 2, dayCount: 2 });
    const one = await owner.get(`/api/grns/date-wise?from=2026-12-01&to=2026-12-02&supplierId=${fx.outsider.id}`);
    expect(one.body.totals.boxes).toBe(19);
  });

  it("refuses a reversed period and needs purchase.read", async () => {
    expect((await owner.get("/api/grns/date-wise?from=2026-12-05&to=2026-12-01")).status).toBe(400);
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    expect((await sales.get("/api/grns/date-wise")).status).toBe(403);
  });
});
