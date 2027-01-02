import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { clearedTables, clearEntries, countEntries, KEPT_TABLES } from "../src/seed/clear-entries";
import { seedBase } from "../src/seed/base";
import { seedDemoAccounts } from "../src/seed/demo-accounts";
import { seedDemoCatalogue } from "../src/seed/demo-catalogue";
import { seedDemoInventory } from "../src/seed/demo-inventory";
import { seedDemoLots } from "../src/seed/demo-lots";
import { seedDemoOffice } from "../src/seed/demo-office";
import { seedDemoOps } from "../src/seed/demo-ops";
import { seedDemoSales } from "../src/seed/demo-sales";
import { seedDemoSamples } from "../src/seed/demo-samples";

describe("clearing everything that was entered before go-live", () => {
  let t: TestCtx;
  const rowsIn = async (table: string) => (await t.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}"`))[0].n;
  const keptRows = async () => Object.fromEntries(await Promise.all(KEPT_TABLES.filter((k) => k !== "audit_log" && k !== "refresh_token" && k !== "login_event").map(async (k) => [k, await rowsIn(k)] as const)));

  beforeAll(async () => {
    t = await createTestApp();
    for (const seed of [seedDemoCatalogue, seedDemoInventory, seedDemoSales, seedDemoAccounts, seedDemoLots, seedDemoOps, seedDemoSamples, seedDemoOffice]) await seed(t.prisma, t.base);
  });
  afterAll(async () => {
    await t.app.close();
  });

  it("every table of the database is either kept or emptied", async () => {
    const inDb = (await t.prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`).map((r) => r.tablename);
    expect([...KEPT_TABLES, ...clearedTables()].sort()).toEqual(inDb.sort());
  });

  it("counting changes nothing", async () => {
    const before = await countEntries(t.prisma);
    expect(before.total).toBeGreaterThan(100);
    expect(before.tables.map((x) => x.table)).toEqual(expect.arrayContaining(["product", "party", "sales_order", "stock_ledger", "stock_balance", "quotation", "grn", "lead"]));
    expect(await countEntries(t.prisma)).toEqual(before);
  });

  it("refuses when something was entered since the count, and deletes nothing", async () => {
    const { total } = await countEntries(t.prisma);
    await t.prisma.brand.create({ data: { name: "Entered meanwhile", code: "NEWB" } });
    await expect(clearEntries(t.prisma, total)).rejects.toThrow("Nothing was deleted");
    expect((await countEntries(t.prisma)).total).toBe(total + 1);
  });

  it("empties the entries, keeps logins and set-up, and the app works from a clean start", async () => {
    const kept = await keptRows();
    const history = await rowsIn("audit_log");
    const { total } = await countEntries(t.prisma);
    expect((await clearEntries(t.prisma, total)).total).toBe(total);

    for (const table of clearedTables()) expect(await rowsIn(table), table).toBe(0);
    expect(await keptRows()).toEqual(kept);
    expect(await rowsIn("audit_log")).toBe(history + 1);
    expect(await t.prisma.auditLog.findFirst({ where: { action: "clear-entries" } })).toMatchObject({ after: { total } });
    expect(await t.prisma.numberSeries.count({ where: { nextNo: { not: 1 } } })).toBe(0);

    // the next deploy brings nothing back
    await seedBase(t.prisma);
    expect((await countEntries(t.prisma)).total).toBe(0);

    const owner = await loginAs(t.app);
    for (const url of ["/api/dashboard", "/api/products", "/api/parties", "/api/sales-orders", "/api/stock/summary", "/api/challans", "/api/leads"]) expect((await owner.get(url)).status, url).toBe(200);
    const lead = await owner.post("/api/leads", { name: "First real lead", phone: "9840012345", source: "WALK_IN" });
    const quote = await owner.post(`/api/leads/${lead.body.id}/convert`);
    expect(quote.body.number).toMatch(/\/0001$/);
  });
});
