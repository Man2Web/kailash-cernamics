import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";

describe("sizes: typed and shown in feet or mm, stored in mm", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
  });
  afterAll(async () => {
    await t.app.close();
  });

  it("creates a size in feet, names it the trade way and keeps the maker's mm", async () => {
    const res = await owner.post("/api/sizes", { unit: "FT", length: 2, width: 4, thicknessMm: 9 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ name: "2x4 ft", unit: "FT", lengthMm: 600, widthMm: 1200, thicknessMm: 9, isActive: true });
    const audit = await t.prisma.auditLog.findFirst({ where: { entity: "size", entityId: res.body.id, action: "create" } });
    expect(audit?.after).toMatchObject({ name: "2x4 ft", unit: "FT", lengthMm: 600 });
  });

  it("feet is the unit when none is sent; odd feet keep one decimal", async () => {
    const odd = await owner.post("/api/sizes", { length: 2.6, width: 5.2 });
    expect(odd.body).toMatchObject({ name: "2.6x5.2 ft", unit: "FT", lengthMm: 792, widthMm: 1585 });
  });

  it("creates a size in mm and names it in mm", async () => {
    const res = await owner.post("/api/sizes", { unit: "MM", length: 800, width: 1600, thicknessMm: 9 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ name: "800x1600 mm", unit: "MM", lengthMm: 800, widthMm: 1600 });
    const list = await owner.get("/api/sizes?unit=MM");
    expect(list.body.items.map((s: any) => s.name)).toEqual(["800x1600 mm"]);
  });

  it("an auto name follows the sides and the unit; a typed name stays", async () => {
    const s = (await owner.post("/api/sizes", { unit: "FT", length: 3, width: 3 })).body;
    expect(s.name).toBe("3x3 ft");

    // the edit form sends the name back unchanged with the new size
    const moved = await owner.patch(`/api/sizes/${s.id}`, { name: "3x3 ft", unit: "FT", length: 3, width: 3.5 });
    expect(moved.body).toMatchObject({ name: "3x3.5 ft", lengthMm: 900, widthMm: 1050 });

    const toMm = await owner.patch(`/api/sizes/${s.id}`, { name: "3x3.5 ft", unit: "MM", length: 900, width: 1050 });
    expect(toMm.body).toMatchObject({ name: "900x1050 mm", unit: "MM", lengthMm: 900, widthMm: 1050 });
    const backToFeet = await owner.patch(`/api/sizes/${s.id}`, { unit: "FT" });
    expect(backToFeet.body).toMatchObject({ name: "3x3.5 ft", unit: "FT", lengthMm: 900 });

    const typed = await owner.patch(`/api/sizes/${s.id}`, { name: "Step riser", unit: "FT", length: 3, width: 3.5 });
    expect(typed.body.name).toBe("Step riser");
    const kept = await owner.patch(`/api/sizes/${s.id}`, { name: "Step riser", unit: "FT", length: 3, width: 0.5 });
    expect(kept.body).toMatchObject({ name: "Step riser", widthMm: 150 });

    const cleared = await owner.patch(`/api/sizes/${s.id}`, { name: "" });
    expect(cleared.body).toMatchObject({ name: "3x0.5 ft", isActive: true });
    expect(await t.prisma.auditLog.count({ where: { entity: "size", entityId: s.id, action: "update" } })).toBe(6);
  });

  it("an edit that leaves out Active doesn't switch the size back on", async () => {
    const s = (await owner.post("/api/sizes", { unit: "FT", length: 1, width: 1, isActive: false })).body;
    const renamed = await owner.patch(`/api/sizes/${s.id}`, { name: "Small square" });
    expect(renamed.body).toMatchObject({ name: "Small square", isActive: false });
  });

  it("checks each side against its unit", async () => {
    const issues = async (body: object) => (await owner.post("/api/sizes", body)).body.issues?.map((i: any) => `${i.path}: ${i.message}`);
    expect(await issues({ unit: "FT", width: 4 })).toEqual(["length: Length is required"]);
    expect(await issues({ unit: "FT", length: 2.65, width: 4 })).toEqual(["length: Length can have one decimal at most, e.g. 2.5"]);
    expect(await issues({ unit: "FT", length: 600, width: 1200 })).toEqual([
      "length: Length can be at most 20 ft (for mm, pick mm)",
      "width: Width can be at most 20 ft (for mm, pick mm)",
    ]);
    expect(await issues({ unit: "MM", length: 2, width: 600 })).toEqual(["length: Length must be at least 10 mm (for feet, pick feet)"]);
    expect(await issues({ unit: "MM", length: 600.5, width: 600 })).toEqual(["length: Length must be whole mm"]);
    expect(await issues({ unit: "FT", length: 0, width: 4 })).toEqual(["length: Length must be more than 0"]);
    const s = (await owner.get("/api/sizes?q=2x4")).body.items[0];
    expect((await owner.patch(`/api/sizes/${s.id}`, { length: 3 })).body.issues?.[0]).toMatchObject({ path: "unit", message: "Pick feet or mm" });
  });

  it("won't save the same tile twice, in either unit or either way round", async () => {
    const again = await owner.post("/api/sizes", { unit: "FT", length: 2, width: 4 });
    expect(again.status).toBe(409);
    const inMm = await owner.post("/api/sizes", { unit: "MM", length: 1200, width: 600, thicknessMm: 9 });
    expect(inMm.status).toBe(409);
    expect(inMm.body.message).toBe('This size is already saved as "2x4 ft"');
    // a different thickness is a different size
    const parking = await owner.post("/api/sizes", { unit: "MM", length: 600, width: 1200, thicknessMm: 20 });
    expect(parking.status, JSON.stringify(parking.body)).toBe(201);
    expect(parking.body.name).toBe("600x1200 mm");
  });

  it("search finds a size by what's typed, in either unit", async () => {
    const names = async (q: string) => (await owner.get(`/api/sizes?q=${encodeURIComponent(q)}`)).body.items.map((s: any) => s.name).sort();
    expect(await names("2x4 ft")).toEqual(["2x4 ft", "600x1200 mm"]);
    expect(await names("600x1200 mm")).toEqual(["2x4 ft", "600x1200 mm"]);
    expect(await names("4x2")).toEqual(["2x4 ft", "600x1200 mm"]);
    expect(await names("800")).toEqual(["800x1600 mm"]);
  });

  it("only users who can edit the catalogue add sizes", async () => {
    const godown = await loginAs(t.app, "godown@kailashceramics.com");
    expect((await godown.get("/api/sizes")).status).toBe(200);
    expect((await godown.post("/api/sizes", { unit: "FT", length: 1, width: 1.5 })).status).toBe(403);
  });

  it("Excel import reads the size in feet or mm and uses a size already saved in either unit", async () => {
    const twoByFour = await t.prisma.size.findFirstOrThrow({ where: { name: "2x4 ft" } });
    const row = {
      sku: "TL-IMP-24", name: "Imported Plank", brand: "Somany", category_type: "TILE", series: "Woodland", size: "2x4",
      finish: "Matt", color: "Brown", hsn: "6907", gst_rate: "18", uom_type: "PIECE_BOX_AREA", pcs_per_box: "2", sqft_per_box: "15.50", mrp_per_box: "2400",
    };
    const prev = await owner.post("/api/import/products/preview", { rows: [row] });
    expect(prev.body.errorCount, JSON.stringify(prev.body)).toBe(0);
    expect(JSON.stringify(prev.body)).not.toContain("New size");
    expect((await owner.post("/api/import/products/commit", { rows: [row] })).body.committed).toBe(true);
    expect((await t.prisma.product.findUniqueOrThrow({ where: { sku: "TL-IMP-24" } })).sizeId).toBe(twoByFour.id);

    // the same tile in mm finds the size saved in feet
    const mmRow = { ...row, sku: "TL-IMP-MM", size: "1200 x 600", size_unit: "mm" };
    expect((await owner.post("/api/import/products/commit", { rows: [mmRow] })).body.committed).toBe(true);
    expect((await t.prisma.product.findUniqueOrThrow({ where: { sku: "TL-IMP-MM" } })).sizeId).toBe(twoByFour.id);

    // a new size typed in mm is saved in mm
    const newMm = { ...row, sku: "TL-IMP-NEW", size: "25x25", size_unit: "MM" };
    const prevNew = await owner.post("/api/import/products/preview", { rows: [newMm] });
    expect(JSON.stringify(prevNew.body)).toContain('New size \\"25x25 mm\\"');
    expect((await owner.post("/api/import/products/commit", { rows: [newMm] })).body.committed).toBe(true);
    const p = await t.prisma.product.findUniqueOrThrow({ where: { sku: "TL-IMP-NEW" }, include: { size: true } });
    expect(p.size).toMatchObject({ name: "25x25 mm", unit: "MM", lengthMm: 25, widthMm: 25 });

    const bad = await owner.post("/api/import/products/preview", {
      rows: [
        { ...row, sku: "TL-IMP-BAD", size: "2x600" },
        { ...row, sku: "TL-IMP-BAD2", size: "2x4", size_unit: "inch" },
      ],
    });
    expect(bad.body.errorCount).toBe(2);
  });
});
