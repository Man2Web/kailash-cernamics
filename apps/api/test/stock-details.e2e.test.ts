import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("stock details: filters, sorting, brand-wise view and totals", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};
  const skus = (r: any) => r.body.items.map((i: any) => i.sku);

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const kajaria = await p.brand.create({ data: { name: "Kajaria" } });
    const somany = await p.brand.create({ data: { name: "Somany" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const sanitary = await p.category.create({ data: { name: "WC", type: "SANITARY" } });
    const size = await p.size.create({ data: { name: "600x600", lengthMm: 600, widthMm: 600 } });
    const tile = (sku: string, name: string, brandId: string, reorderLevelPcs = 0) =>
      p.product.create({
        data: { sku, name, brandId, categoryId: tiles.id, sizeId: size.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 60000n, reorderLevelPcs },
      });
    const ivory = await tile("KJ-IVORY", "Ivory Matt", kajaria.id);
    const black = await tile("KJ-BLACK", "Black Gloss", kajaria.id, 40); // 20 pcs < 40 → low stock
    const beige = await tile("SM-BEIGE", "Beige Stone", somany.id); // nothing in stock
    const wc = await p.product.create({ data: { sku: "SM-WC", name: "Wall-hung WC", brandId: somany.id, categoryId: sanitary.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 90000n } });
    Object.assign(ids, { kajaria: kajaria.id, somany: somany.id, size: size.id, sanitary: sanitary.id, beige: beige.id });

    const ledger = t.app.get(LedgerService);
    const g = t.base.mainGodown.id;
    const b = t.base.branch.id;
    await p.tx(async (tx) => {
      const batch = async (productId: string) => (await tx.batch.create({ data: { productId, batchNo: `B-${productId.slice(0, 6)}`, shadeCode: "S1", caliber: "C1" } })).id;
      const iv = await batch(ivory.id);
      const bl = await batch(black.id);
      const wcBatch = (await ledger.defaultBatch(tx, wc.id)).id;
      await ledger.post(tx, [
        { branchId: b, productId: ivory.id, batchId: iv, godownId: g, qtyPcs: 400, stockType: "SALEABLE", refType: "OPENING", refId: "test" }, // 100 box
        { branchId: b, productId: ivory.id, batchId: iv, godownId: g, qtyPcs: 8, stockType: "DAMAGED", refType: "OPENING", refId: "test" }, // 2 box
        { branchId: b, productId: black.id, batchId: bl, godownId: g, qtyPcs: 20, stockType: "SALEABLE", refType: "OPENING", refId: "test" }, // 5 box
        { branchId: b, productId: wc.id, batchId: wcBatch, godownId: g, qtyPcs: 6, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]);
    });
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("sorts A–Z, Z–A and by stock (boxes for tiles, units for the rest)", async () => {
    expect(skus(await owner.get("/api/stock/summary?order=NAME_ASC"))).toEqual(["SM-BEIGE", "KJ-BLACK", "KJ-IVORY", "SM-WC"]);
    expect(skus(await owner.get("/api/stock/summary?order=NAME_DESC"))).toEqual(["SM-WC", "KJ-IVORY", "KJ-BLACK", "SM-BEIGE"]);
    expect(skus(await owner.get("/api/stock/summary?order=STOCK_DESC"))).toEqual(["KJ-IVORY", "SM-WC", "KJ-BLACK", "SM-BEIGE"]);
    expect(skus(await owner.get("/api/stock/summary?order=BRAND_ASC"))).toEqual(["KJ-BLACK", "KJ-IVORY", "SM-BEIGE", "SM-WC"]);
  });

  it("filters by brand, size, category and stock status", async () => {
    expect(skus(await owner.get(`/api/stock/summary?brandId=${ids.kajaria}`))).toEqual(["KJ-BLACK", "KJ-IVORY"]);
    expect(skus(await owner.get(`/api/stock/summary?sizeId=${ids.size}&order=NAME_ASC`))).toEqual(["SM-BEIGE", "KJ-BLACK", "KJ-IVORY"]);
    expect(skus(await owner.get(`/api/stock/summary?categoryId=${ids.sanitary}`))).toEqual(["SM-WC"]);
    expect(skus(await owner.get("/api/stock/summary?stock=OUT_OF_STOCK"))).toEqual(["SM-BEIGE"]);
    expect(skus(await owner.get("/api/stock/summary?stock=LOW"))).toEqual(["KJ-BLACK"]);
    expect(skus(await owner.get("/api/stock/summary?stock=DAMAGED"))).toEqual(["KJ-IVORY"]);
    expect(skus(await owner.get("/api/stock/summary?stock=IN_STOCK&order=NAME_ASC"))).toEqual(["KJ-BLACK", "KJ-IVORY", "SM-WC"]);
    // the old "in stock only" switch still works
    expect(skus(await owner.get("/api/stock/summary?inStock=true"))).toEqual(["KJ-BLACK", "KJ-IVORY", "SM-WC"]);
  });

  it("totals the filtered stock: boxes and sq ft for tiles, units for the rest", async () => {
    const all = await owner.get("/api/stock/summary/totals");
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ products: 4, inStock: 3, outOfStock: 1, lowStock: 1, boxes: 105, sqft: 1627.5, units: 6, damagedBoxes: 2, damagedUnits: 0 });
    const kajaria = await owner.get(`/api/stock/summary/totals?brandId=${ids.kajaria}`);
    expect(kajaria.body).toMatchObject({ products: 2, boxes: 105, units: 0 });
  });

  it("groups stock by brand", async () => {
    const r = await owner.get("/api/stock/summary/brands");
    expect(r.status).toBe(200);
    expect(r.body.items.map((b: any) => [b.name, b.products, b.inStock, b.lowStock, b.boxes, b.units])).toEqual([
      ["Kajaria", 2, 2, 1, 105, 0],
      ["Somany", 2, 1, 0, 0, 6],
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/Paise/);
  });
});
