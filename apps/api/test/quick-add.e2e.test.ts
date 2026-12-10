import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";

/**
 * The "+ New …" option in a document's search boxes (customer, supplier, site, influencer, product, godown, rack)
 * saves through the ordinary create endpoints, so the API alone decides who may add what: the screen only hides
 * the option from people the API would refuse.
 */
describe("quick add from a document's search boxes", () => {
  let t: TestCtx;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("sales counter adds a walk-in customer, a site and an influencer, and finds the customer again by phone", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const customer = await sales.post("/api/parties", { type: "CUSTOMER", segment: "RETAIL", name: "Ravi (walk-in)", phone: "9876543210", stateCode: "33" });
    expect(customer.status).toBe(201);
    expect(await t.prisma.auditLog.findFirst({ where: { entity: "party", entityId: customer.body.id, action: "create" } })).toBeTruthy();

    // the quick form's "already saved" check searches by the last 10 digits
    const found = await sales.get("/api/parties?type=CUSTOMER&q=9876543210");
    expect(found.body.items.map((p: { id: string }) => p.id)).toContain(customer.body.id);

    // a phone saved with spaces or dashes is found by its digits, and the other way round
    const spaced = await sales.post("/api/parties", { type: "CUSTOMER", segment: "RETAIL", name: "Suresh (walk-in)", phone: "+91 98400-12345", stateCode: "33" });
    expect(spaced.status).toBe(201);
    for (const typed of ["9840012345", "98400 12345", "0012345"]) {
      const r = await sales.get(`/api/parties?type=CUSTOMER&q=${encodeURIComponent(typed)}`);
      expect(r.body.items.map((p: { id: string }) => p.id)).toContain(spaced.body.id);
    }
    const plain = await sales.get(`/api/parties?type=CUSTOMER&q=${encodeURIComponent("98765 43210")}`);
    expect(plain.body.items.map((p: { id: string }) => p.id)).toContain(customer.body.id);
    // a supplier with that phone is not offered as a customer
    expect((await sales.get("/api/parties?type=SUPPLIER&q=9840012345")).body.items).toHaveLength(0);

    const site = await sales.post(`/api/parties/${customer.body.id}/sites`, { name: "Katpadi house", contactPhone: "9876500000" });
    expect(site.status).toBe(201);
    const influencer = await sales.post("/api/influencers", { type: "ARCHITECT", name: "Ar. Meena", phone: "9000000001" });
    expect(influencer.status).toBe(201);
  });

  it("sales counter cannot add products, godowns or racks", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    expect((await sales.post("/api/products", { sku: "TL-NEW", name: "New tile" })).status).toBe(403);
    expect((await sales.post("/api/godowns", { branchId: t.base.branch.id, code: "GD9", name: "Back godown" })).status).toBe(403);
    expect((await sales.post("/api/racks", { godownId: "x", code: "Z9" })).status).toBe(403);
  });

  it("godown staff cannot add a supplier; the branch manager can add a supplier and a product but not a godown", async () => {
    const godown = await loginAs(t.app, "godown@kailashceramics.com");
    expect((await godown.post("/api/parties", { type: "SUPPLIER", segment: "DEALER", name: "New Distributor", stateCode: "33" })).status).toBe(403);

    const manager = await loginAs(t.app, "manager@kailashceramics.com");
    const supplier = await manager.post("/api/parties", { type: "SUPPLIER", segment: "DEALER", name: "New Distributor", stateCode: "33" });
    expect(supplier.status).toBe(201);
    const brandId = (await manager.post("/api/brands", { name: "Somany" })).body.id;
    const categoryId = (await manager.post("/api/categories", { name: "Wall tiles", type: "TILE" })).body.id;
    const product = await manager.post("/api/products", {
      sku: "TL-SM-3060", name: "Wall tile 1x2", brandId, categoryId, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 6, sqftPerBox: 11.6, mrpPaise: 90000,
    });
    expect(product.status).toBe(201);
    // the box picks the new product by its id, in the shape the list gives
    const picked = await manager.get(`/api/products/${product.body.id}`);
    expect(picked.body).toMatchObject({ id: product.body.id, uomType: "PIECE_BOX_AREA", pcsPerBox: 6 });

    expect((await manager.post("/api/godowns", { branchId: t.base.branch.id, code: "GD9", name: "Back godown" })).status).toBe(403);
  });

  it("the Super Admin adds a godown and a rack in it", async () => {
    const owner = await loginAs(t.app);
    const godown = await owner.post("/api/godowns", { branchId: t.base.branch.id, code: "gd2", name: "Back godown", isDisplay: false });
    expect(godown.status).toBe(201);
    expect(godown.body.code).toBe("GD2");
    const rack = await owner.post("/api/racks", { godownId: godown.body.id, code: "b1" });
    expect(rack.status).toBe(201);
    const racks = await owner.get(`/api/racks?godownId=${godown.body.id}`);
    expect(racks.body.items.map((r: { code: string }) => r.code)).toEqual(["B1"]);
  });
});
