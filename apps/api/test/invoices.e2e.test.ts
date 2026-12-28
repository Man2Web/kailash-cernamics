import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

// Invoices are switched off in the app; this keeps the code that older invoices rely on working.
describe("sales invoices (finance switched on)", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  const balance = async (productId: string, batchId: string, stockType: string) =>
    (await t.prisma.stockBalance.aggregate({ where: { productId, batchId, stockType: stockType as never }, _sum: { qtyPcs: true } }))._sum.qtyPcs ?? 0;

  beforeAll(async () => {
    t = await createTestApp({ finance: true });
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const sanitary = await p.category.create({ data: { name: "WC", type: "SANITARY" } });
    const tile = await p.product.create({
      data: { sku: "TL-KJ-6012-CAL", name: "Calacatta Gold Glossy", brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 2, sqftPerBox: 15.5, mrpPaise: 248000n },
    });
    const wc = await p.product.create({
      data: { sku: "SN-HW-WC-ONE", name: "One-piece WC", brandId: brand.id, categoryId: sanitary.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 1850000n },
    });
    const local = await p.party.create({ data: { type: "CUSTOMER", segment: "CONTRACTOR", name: "Sri Murugan Constructions", phone: "9843012345", stateCode: "33" } });
    const kerala = await p.party.create({ data: { type: "CUSTOMER", name: "Kochi Interiors", stateCode: "32" } });
    const site = await p.site.create({ data: { partyId: local.id, name: "RS Puram villa" } });
    const batchA = await p.batch.create({ data: { productId: tile.id, batchNo: "B-A", shadeCode: "S1", caliber: "C1", grade: "PREMIUM" } });
    const batchB = await p.batch.create({ data: { productId: tile.id, batchNo: "B-B", shadeCode: "S2", caliber: "C1", grade: "PREMIUM" } });
    const ledger = t.app.get(LedgerService);
    const g = t.base.mainGodown.id;
    const b = t.base.branch.id;
    await t.prisma.tx(async (tx) => {
      const wcBatch = await ledger.defaultBatch(tx, wc.id);
      ids.wcBatch = wcBatch.id;
      await ledger.post(tx, [
        { branchId: b, productId: tile.id, batchId: batchA.id, godownId: g, qtyPcs: 40, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: b, productId: tile.id, batchId: batchB.id, godownId: g, qtyPcs: 10, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
        { branchId: b, productId: wc.id, batchId: wcBatch.id, godownId: g, qtyPcs: 5, stockType: "SALEABLE", refType: "OPENING", refId: "test" },
      ]);
    });
    Object.assign(ids, { tile: tile.id, wc: wc.id, local: local.id, kerala: kerala.id, site: site.id, batchA: batchA.id, batchB: batchB.id });
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("inter-state invoice uses IGST", async () => {
    const res = await owner.post("/api/invoices", {
      partyId: ids.kerala,
      post: true,
      lines: [{ productId: ids.wc, qtyPcs: 2, priceBasis: "PER_UNIT", enteredRatePaise: 1850000 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.isInterState).toBe(true);
    expect(res.body.igstPaise).toBe(666000);
    expect(res.body.cgstPaise).toBe(0);
    expect(res.body.number).toMatch(/0001$/);
    ids.igstInvoice = res.body.id;
  });

  it("a posted local invoice takes the stock out with CGST + SGST; cancelling puts it back and keeps the number", async () => {
    const res = await owner.post("/api/invoices", {
      partyId: ids.local,
      post: true,
      lines: [{ productId: ids.tile, batchId: ids.batchA, godownId: t.base.mainGodown.id, qtyPcs: 18, priceBasis: "PER_BOX", enteredRatePaise: 124000 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const inv = res.body;
    expect(inv.number).toMatch(/^KC\/VLR\/\d{2}-\d{2}\/0002$/);
    expect(inv.cgstPaise).toBeGreaterThan(0);
    expect(inv.cgstPaise).toBe(inv.sgstPaise);
    expect(inv.igstPaise).toBe(0);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(22);
    expect((await t.prisma.tallySyncQueue.findMany({ where: { entityId: inv.id } })).map((x) => x.entityType)).toContain("INVOICE");
    const cancelled = await owner.post(`/api/invoices/${inv.id}/cancel`, { reason: "Wrong shade billed" });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(201);
    expect(cancelled.body.status).toBe("CANCELLED");
    expect(cancelled.body.number).toMatch(/0002$/);
    expect(await balance(ids.tile, ids.batchA, "SALEABLE")).toBe(40);
    expect(await t.prisma.tallySyncQueue.findFirst({ where: { entityId: inv.id, entityType: "INVOICE_CANCEL" } })).toBeTruthy();
    expect((await owner.post(`/api/invoices/${inv.id}/cancel`, { reason: "twice" })).status).toBe(400);
  });

  it("direct invoice with a discount above the role limit cannot be posted", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const draft = await sales.post("/api/invoices", {
      partyId: ids.local,
      lines: [{ productId: ids.wc, qtyPcs: 1, priceBasis: "PER_UNIT", enteredRatePaise: 1850000, discountPct: 12 }],
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const posted = await sales.post(`/api/invoices/${draft.body.id}/post`, {});
    expect(posted.status).toBe(400);
    expect(posted.body.message).toMatch(/Discount above your limit of 5%/);
    const after = await t.prisma.invoice.findUniqueOrThrow({ where: { id: draft.body.id } });
    expect(after.status).toBe("DRAFT");
    expect(after.number).toBeNull();
  });
});
