import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";

describe("crm: leads, follow-ups, visits, conversion, dashboard, reports", () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });

  it("creates a lead with a follow-up due today and completes it", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const res = await sales.post("/api/leads", { name: "Mr. Ramesh", phone: "9840012345", source: "WALK_IN", requirement: "Living room 600x1200 + 2 bathrooms", nextFollowupAt: new Date().toISOString() });
    expect(res.status).toBe(201);
    const today = await sales.get("/api/followups?when=today");
    expect(today.body.total).toBe(1);
    const done = await sales.post(`/api/followups/${today.body.items[0].id}/done`, { outcome: "Visited showroom, liked Calacatta", nextDueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    expect(done.status).toBe(201);
    const lead = await sales.get(`/api/leads/${res.body.id}`);
    expect(lead.body.status).toBe("CONTACTED");
    expect(lead.body.followups).toHaveLength(2);
    const visit = await sales.post("/api/site-visits", { leadId: res.body.id, lat: 11.0168, lng: 76.9558, notes: "Measured rooms" });
    expect(visit.status).toBe(201);
  });

  it("converts a lead into a draft quotation once", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const lead = await sales.post("/api/leads", { name: "Kavya Interiors", phone: "9443300000", source: "ARCHITECT" });
    const conv = await sales.post(`/api/leads/${lead.body.id}/convert`);
    expect(conv.status).toBe(201);
    expect(conv.body.number).toMatch(/^QT\/VLR\//);
    const q = await t.prisma.quotation.findUniqueOrThrow({ where: { id: conv.body.quotationId } });
    expect(q.status).toBe("DRAFT");
    expect(q.customerName).toBe("Kavya Interiors");
    const again = await sales.post(`/api/leads/${lead.body.id}/convert`);
    expect(again.body.quotationId).toBe(conv.body.quotationId);
    expect((await sales.get(`/api/leads/${lead.body.id}`)).body.status).toBe("QUOTED");
  });

  it("the staff box lists only the people who match what is typed", async () => {
    const sales = await loginAs(t.app, "sales@kailashceramics.com");
    const all = (await sales.get("/api/crm/users")).body.items as { id: string; name: string; email: string | null }[];
    expect(all.length).toBeGreaterThan(1);
    const one = all.find((u) => u.email?.startsWith("sales@"))!;
    const found = await sales.get("/api/crm/users?q=SALES@&pageSize=20");
    expect(found.body.items.map((u: { id: string }) => u.id)).toEqual([one.id]);
    expect((await sales.get("/api/crm/users?q=nobody-like-this")).body.items).toEqual([]);
    expect((await sales.get(`/api/crm/users/${one.id}`)).body).toEqual(one);
    expect((await sales.get("/api/crm/users/no-such-id")).status).toBe(404);
  });

  it("dashboard and reports count goods, never money", async () => {
    const owner = await loginAs(t.app);
    const d = await owner.get("/api/dashboard");
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ ordersToday: 0, sentToday: { boxes: 0, units: 0, sqft: 0 }, reservedOrders: 0, toDispatch: 0, onTheWay: 0 });
    expect(JSON.stringify(d.body)).not.toMatch(/Paise|tally/);
    const list = (await owner.get("/api/reports")).body as { key: string }[];
    expect(list.length).toBeGreaterThan(5);
    for (const { key } of list) {
      const res = await owner.get(`/api/reports/${key}`);
      expect(res.status, key).toBe(200);
      expect(res.body.columns.every((c: { type: string }) => ["text", "number", "date"].includes(c.type)), key).toBe(true);
    }
    for (const gone of ["margin-by-brand", "outstanding-summary", "sales-by-brand"]) expect((await owner.get(`/api/reports/${gone}`)).status, gone).toBe(400);
  });
});
