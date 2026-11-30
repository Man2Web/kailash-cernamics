import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, SEED_PASSWORD, TestCtx } from "./helpers";
import { inventoryFixtures } from "./inventory-fixtures";

describe("check stock: brand → size → product, with batches and breakages", () => {
  let t: TestCtx;
  let f: Awaited<ReturnType<typeof inventoryFixtures>>;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  let sizeId: string;

  beforeAll(async () => {
    t = await createTestApp();
    f = await inventoryFixtures(t.prisma);
    owner = await loginAs(t.app);
    sizeId = (await t.prisma.size.create({ data: { name: "300x600", lengthMm: 600, widthMm: 300 } })).id;
    await t.prisma.product.update({ where: { id: f.tile.id }, data: { sizeId } });

    // 80 pieces received, 8 of them broken on arrival
    const g = await owner.post("/api/grns", {
      supplierId: f.supplier.id,
      godownId: t.base.mainGodown.id,
      lines: [{ productId: f.tile.id, batchNo: "KJ-1", shadeCode: "S1", caliber: "C1", qtyPcs: 80, damagedPcs: 8, ratePaise: 10000 }],
    });
    expect((await owner.post(`/api/grns/${g.body.id}/post`)).status).toBe(201);
  });
  afterAll(async () => {
    await t.app.close();
  });

  it("lists only the sizes the brand comes in", async () => {
    const r = await owner.get(`/api/stock/check/sizes?brandId=${f.brand.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual([{ id: sizeId, name: "300x600" }]);
  });

  it("shows available stock by batch and location, and the breakages, without any prices", async () => {
    const r = await owner.get(`/api/stock/check/${f.tile.id}`);
    expect(r.status).toBe(200);
    expect(r.body.totals.saleable).toBe(72);
    expect(r.body.totals.availableText).toMatch(/^9 box/);
    expect(r.body.batches).toHaveLength(1);
    expect(r.body.batches[0].batch).toEqual({ id: expect.any(String), batchNo: "KJ-1", shadeCode: "S1", caliber: "C1", grade: "STANDARD" });
    expect(r.body.batches[0].locations.map((l: any) => [l.godown.name, l.stockType, l.qtyPcs]).sort()).toEqual(
      [
        [t.base.mainGodown.name, "DAMAGED", 8],
        [t.base.mainGodown.name, "SALEABLE", 72],
      ].sort(),
    );
    expect(r.body.breakages).toMatchObject({ damagedPcs: 8, totalPcs: 8, count: 1 });
    expect(r.body.breakages.recent[0]).toMatchObject({ stage: "RECEIPT", batchNo: "KJ-1", shadeCode: "S1" });
    expect(JSON.stringify(r.body)).not.toMatch(/Paise/);
  });

  it("needs permission to view stock", async () => {
    const roleId = (await t.prisma.role.findFirstOrThrow({ where: { code: "ATTENDANCE_DISPLAY" } })).id;
    expect((await owner.post("/api/users", { email: "screen@check.local", name: "QR Screen", roleId, password: SEED_PASSWORD })).status).toBe(201);
    const screen = await loginAs(t.app, "screen@check.local");
    expect((await screen.get(`/api/stock/check/${f.tile.id}`)).status).toBe(403);
    expect((await screen.get("/api/stock/check/sizes")).status).toBe(403);
  });
});
