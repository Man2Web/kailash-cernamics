import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";

describe("crm: walk-ins, quotation pending / taken on follow-ups, customer type", () => {
  let t: TestCtx;
  let sales: Awaited<ReturnType<typeof loginAs>>;
  beforeAll(async () => {
    t = await createTestApp();
    sales = await loginAs(t.app, "sales@kailashceramics.com");
  });
  afterAll(async () => {
    await t.app.close();
  });

  it("lists walk-ins apart from other enquiries", async () => {
    const due = new Date(Date.now() + 60_000).toISOString();
    expect((await sales.post("/api/leads", { name: "Walk-in Ravi", phone: "9840011111", source: "WALK_IN", siteAddress: "Katpadi", nextFollowupAt: due })).status).toBe(201);
    expect((await sales.post("/api/leads", { name: "Phone Priya", phone: "9840022222", source: "PHONE", nextFollowupAt: due })).status).toBe(201);
    const r = await sales.get("/api/leads?source=WALK_IN");
    expect(r.body.items.map((l: any) => l.name)).toEqual(["Walk-in Ravi"]);
    expect((await sales.get("/api/leads?source=WALK_IN&q=katpadi")).body.total).toBe(1);
  });

  it("marks each follow-up quotation pending or taken, and filters by it", async () => {
    const lead = await sales.post("/api/leads", { name: "Kavya Interiors", phone: "9443300000", source: "WALK_IN", nextFollowupAt: new Date(Date.now() + 60_000).toISOString() });
    const conv = await sales.post(`/api/leads/${lead.body.id}/convert`);
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    const all = await sales.get("/api/followups?when=all&pageSize=100");
    const byName = Object.fromEntries(all.body.items.map((f: any) => [f.lead.name, f]));
    expect(byName["Walk-in Ravi"].quoteStatus).toBe("PENDING");
    expect(byName["Kavya Interiors"].quoteStatus).toBe("TAKEN");
    expect(byName["Kavya Interiors"].quotation).toBeTruthy();
    const taken = await sales.get("/api/followups?when=all&quote=TAKEN");
    expect(taken.body.items.map((f: any) => f.lead.name)).toEqual(["Kavya Interiors"]);
    const pending = await sales.get("/api/followups?when=all&quote=PENDING&q=priya");
    expect(pending.body.items.map((f: any) => f.lead.name)).toEqual(["Phone Priya"]);
  });

  it("keeps customer type (engineer, architect, builder) on customers and filters by it", async () => {
    const owner = await loginAs(t.app);
    const eng = await owner.post("/api/parties", { type: "CUSTOMER", name: "Er. Senthil", phone: "9790000001", customerType: "ENGINEER" });
    expect(eng.status, JSON.stringify(eng.body)).toBe(201);
    expect((await owner.post("/api/parties", { type: "CUSTOMER", name: "Ar. Meena", customerType: "ARCHITECT" })).status).toBe(201);
    expect((await owner.post("/api/parties", { type: "CUSTOMER", name: "Plain Retail" })).status).toBe(201);
    expect((await owner.post("/api/parties", { type: "CUSTOMER", name: "Bad type", customerType: "ASTRONAUT" })).status).toBe(400);
    const engineers = await owner.get("/api/parties?type=CUSTOMER&customerType=ENGINEER");
    expect(engineers.body.items.map((p: any) => p.name)).toEqual(["Er. Senthil"]);
    expect((await owner.get(`/api/parties/${eng.body.id}`)).body.customerType).toBe("ENGINEER");
    const upd = await owner.patch(`/api/parties/${eng.body.id}`, { customerType: "BUILDER" });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: eng.body.id, action: "update" }, orderBy: { createdAt: "desc" } });
    expect(audit).toBeTruthy();
  });
});
