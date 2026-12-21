import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { inventoryFixtures } from "./inventory-fixtures";

describe("shipment status: factory loads on the way, received on a GRN", () => {
  let t: TestCtx;
  let fx: Awaited<ReturnType<typeof inventoryFixtures>>;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  let sales: Awaited<ReturnType<typeof loginAs>>;

  const load = (over: Record<string, unknown> = {}) => ({
    supplierId: fx.supplier.id,
    mode: "TRAIN",
    vehicleNo: "WGN-4471",
    loadedAt: "2026-12-10",
    lines: [
      { productId: fx.tile.id, qtyPcs: 800, shadeCode: "S1" },
      { productId: fx.wc.id, qtyPcs: 12 },
    ],
    ...over,
  });

  beforeAll(async () => {
    t = await createTestApp();
    fx = await inventoryFixtures(t.prisma);
    owner = await loginAs(t.app);
    sales = await loginAs(t.app, "sales@kailashceramics.com");
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("enters a load with supplier, mode and items, totals in boxes, and writes the audit log", async () => {
    const res = await owner.post("/api/shipments", load());
    expect(res.status).toBe(201);
    expect(res.body.number).toMatch(/^SH\/VLR\//);
    expect(res.body.status).toBe("DEPARTED");
    expect(res.body.supplier.name).toBe(fx.supplier.name);
    // tile: 800 pcs / 8 per box = 100 boxes; sanitary: 12 units = 12 boxes
    expect(res.body.totalBoxes).toBe(112);
    expect(res.body.lines.map((l: any) => l.boxes)).toEqual([100, 12]);
    expect(res.body.events).toHaveLength(1);
    expect(await t.prisma.auditLog.count({ where: { entity: "shipment", entityId: res.body.id, action: "create" } })).toBe(1);
    // a load never touches stock
    expect(await t.prisma.stockLedger.count({ where: { productId: fx.tile.id } })).toBe(0);
  });

  it("validates the input: supplier, mode and at least one item", async () => {
    expect((await owner.post("/api/shipments", load({ lines: [] }))).status).toBe(400);
    expect((await owner.post("/api/shipments", load({ mode: "AIR" }))).status).toBe(400);
    const customer = await t.prisma.party.create({ data: { type: "CUSTOMER", name: "Walk-in" } });
    expect((await owner.post("/api/shipments", load({ supplierId: customer.id }))).status).toBe(400);
  });

  it("moves through the stages with a history, and sales can see the items on the way", async () => {
    const s = (await owner.post("/api/shipments", load({ mode: "SHIP", lines: [{ productId: fx.tile.id, qtyPcs: 160 }] }))).body;
    for (const status of ["IN_TRANSIT", "REACHED_CHENNAI"]) {
      const r = await owner.post(`/api/shipments/${s.id}/status`, { status, note: "on time" });
      expect(r.status).toBe(201);
      expect(r.body.status).toBe(status);
    }
    const got = await owner.get(`/api/shipments/${s.id}`);
    expect(got.body.events.map((e: any) => e.status)).toEqual(["DEPARTED", "IN_TRANSIT", "REACHED_CHENNAI"]);
    // same status twice is refused
    expect((await owner.post(`/api/shipments/${s.id}/status`, { status: "REACHED_CHENNAI" })).status).toBe(400);
    // RECEIVED only comes from a GRN
    expect((await owner.post(`/api/shipments/${s.id}/status`, { status: "RECEIVED" })).status).toBe(400);

    // sales counter: can read loads and items on the way, cannot enter or move them
    const list = await sales.get("/api/shipments?status=OPEN");
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: any) => i.id)).toContain(s.id);
    const items = await sales.get("/api/shipments/items?q=" + encodeURIComponent(fx.tile.name));
    expect(items.status).toBe(200);
    const tileRow = items.body.find((r: any) => r.product.id === fx.tile.id);
    expect(tileRow.totalBoxes).toBe(100 + 20);
    expect(tileRow.loads.map((l: any) => l.shipment.id)).toContain(s.id);
    expect((await sales.post("/api/shipments", load())).status).toBe(403);
    expect((await sales.post(`/api/shipments/${s.id}/status`, { status: "REACHED_VELLORE" })).status).toBe(403);
  });

  it("posting the GRN for a load marks it received; cancelling the GRN reopens it", async () => {
    const s = (await owner.post("/api/shipments", load({ lines: [{ productId: fx.tile.id, qtyPcs: 80 }] }))).body;
    await owner.post(`/api/shipments/${s.id}/status`, { status: "REACHED_VELLORE" });
    const grn = await owner.post("/api/grns", {
      supplierId: fx.supplier.id,
      shipmentId: s.id,
      godownId: t.base.mainGodown.id,
      lines: [{ productId: fx.tile.id, batchNo: "KJ-9", shadeCode: "S1", caliber: "C1", qtyPcs: 80, ratePaise: 10000 }],
    });
    expect(grn.status).toBe(201);
    expect((await owner.post(`/api/grns/${grn.body.id}/post`)).status).toBe(201);
    let got = (await owner.get(`/api/shipments/${s.id}`)).body;
    expect(got.status).toBe("RECEIVED");
    expect(got.grns.map((g: any) => g.id)).toEqual([grn.body.id]);
    // received loads are no longer "on the way"
    const open = await owner.get("/api/shipments?status=OPEN");
    expect(open.body.items.map((i: any) => i.id)).not.toContain(s.id);
    // and cannot be moved or edited
    expect((await owner.post(`/api/shipments/${s.id}/status`, { status: "IN_TRANSIT" })).status).toBe(400);
    expect((await owner.put(`/api/shipments/${s.id}`, load())).status).toBe(400);
    // a second GRN cannot receive the same load
    const again = await owner.post("/api/grns", {
      supplierId: fx.supplier.id,
      shipmentId: s.id,
      godownId: t.base.mainGodown.id,
      lines: [{ productId: fx.tile.id, batchNo: "KJ-9", shadeCode: "S1", caliber: "C1", qtyPcs: 8, ratePaise: 10000 }],
    });
    expect(again.status).toBe(400);

    expect((await owner.post(`/api/grns/${grn.body.id}/cancel`)).status).toBe(201);
    got = (await owner.get(`/api/shipments/${s.id}`)).body;
    expect(got.status).toBe("REACHED_VELLORE");
  });

  it("a GRN cannot receive another supplier's load", async () => {
    const s = (await owner.post("/api/shipments", load())).body;
    const grn = await owner.post("/api/grns", {
      supplierId: fx.outsider.id,
      shipmentId: s.id,
      godownId: t.base.mainGodown.id,
      lines: [{ productId: fx.tile.id, batchNo: "X", shadeCode: "S1", caliber: "C1", qtyPcs: 8, ratePaise: 10000 }],
    });
    expect(grn.status).toBe(400);
  });

  it("corrects a load on the way, and cancels it with a reason", async () => {
    const s = (await owner.post("/api/shipments", load())).body;
    const upd = await owner.put(`/api/shipments/${s.id}`, load({ mode: "ROAD", lines: [{ productId: fx.tile.id, qtyPcs: 40 }] }));
    expect(upd.status).toBe(200);
    expect(upd.body.mode).toBe("ROAD");
    expect(upd.body.totalBoxes).toBe(5);
    expect((await owner.post(`/api/shipments/${s.id}/cancel`, { reason: "" })).status).toBe(400);
    const c = await owner.post(`/api/shipments/${s.id}/cancel`, { reason: "Supplier held the wagon" });
    expect(c.status).toBe(201);
    expect(c.body.status).toBe("CANCELLED");
    expect(await t.prisma.auditLog.count({ where: { entity: "shipment", entityId: s.id } })).toBe(3);
  });
});
