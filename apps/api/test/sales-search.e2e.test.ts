import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { LedgerService } from "../src/core/ledger.service";

describe("sales details: search any to any (mobile, location, name, item)", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
    const p = t.prisma;
    const brand = await p.brand.create({ data: { name: "Kajaria" } });
    const tiles = await p.category.create({ data: { name: "Floor tiles", type: "TILE" } });
    const mk = (sku: string, name: string) =>
      p.product.create({ data: { sku, name, brandId: brand.id, categoryId: tiles.id, hsn: "6907", gstRate: 18, uomType: "PIECE_BOX_AREA", pcsPerBox: 4, sqftPerBox: 15.5, mrpPaise: 90000n } });
    const ivory = await mk("TL-KJ-6060-IVY", "Ivory Matt");
    const slate = await mk("TL-KJ-6060-SLT", "Slate Grey");
    const ledger = t.app.get(LedgerService);
    for (const prod of [ivory, slate]) {
      const batch = await p.batch.create({ data: { productId: prod.id, batchNo: "B1", shadeCode: "S1", caliber: "C1" } });
      await t.prisma.tx((tx) =>
        ledger.post(tx, [{ branchId: t.base.branch.id, productId: prod.id, batchId: batch.id, godownId: t.base.mainGodown.id, qtyPcs: 400, stockType: "SALEABLE", refType: "OPENING", refId: "test" }]),
      );
    }
    const vellore = await p.party.create({ data: { type: "CUSTOMER", name: "Lakshmi Builders", phone: "9843099999", city: "Vellore", stateCode: "33" } });
    const katpadi = await p.party.create({ data: { type: "CUSTOMER", name: "Ravi Kumar", phone: "9790012345", city: "Chennai", shippingAddress: "12 Gandhi Road, Katpadi", stateCode: "33" } });
    const order = async (partyId: string, productId: string) => {
      const r = await owner.post("/api/sales-orders", { partyId, confirm: true, lines: [{ productId, qtyPcs: 8, priceBasis: "PER_UNIT", enteredRatePaise: 90000 }] });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    ids.lakshmiIvory = await order(vellore.id, ivory.id);
    ids.raviSlate = await order(katpadi.id, slate.id);
  });

  afterAll(async () => {
    await t.app.close();
  });

  const orders = async (qs: string) => (await owner.get(`/api/sales-orders?${qs}`)).body.items.map((i: any) => i.id).sort();

  it("one search box finds by mobile, location, name or item", async () => {
    expect(await orders("q=97900")).toEqual([ids.raviSlate]);
    expect(await orders("q=vellore")).toEqual([ids.lakshmiIvory]);
    expect(await orders("q=katpadi")).toEqual([ids.raviSlate]);
    expect(await orders("q=lakshmi")).toEqual([ids.lakshmiIvory]);
    expect(await orders("q=slate")).toEqual([ids.raviSlate]);
    expect(await orders("q=TL-KJ-6060")).toEqual([ids.lakshmiIvory, ids.raviSlate].sort());
  });

  it("separate filters narrow together; a phone with spaces still matches", async () => {
    expect(await orders("phone=98430%2099999")).toEqual([ids.lakshmiIvory]);
    expect(await orders("location=chennai&item=slate")).toEqual([ids.raviSlate]);
    expect(await orders("location=chennai&item=ivory")).toEqual([]);
    expect(await orders("name=ravi")).toEqual([ids.raviSlate]);
  });

  it("sold details take the same filters", async () => {
    const sold = async (qs: string) => (await owner.get(`/api/sales-orders/sold?${qs}`)).body.items.map((i: any) => i.orderId);
    expect(await sold("location=vellore")).toEqual([ids.lakshmiIvory]);
    expect(await sold("q=katpadi")).toEqual([ids.raviSlate]);
    expect(await sold("item=ivory&phone=9843099999")).toEqual([ids.lakshmiIvory]);
  });
});
