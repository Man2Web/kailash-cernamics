/**
 * Deletes everything that was entered in the app (test entries before go-live): orders, quotations, dispatches, returns,
 * goods receipts, stock, CRM entries, attendance, products, brands, price lists, customers and suppliers.
 *
 *   Keeps:  logins, employees, roles, branch, godowns, racks, settings, and the audit log and login history.
 *           Document numbers start again from 1. Uploaded pictures stay on the disk, no longer linked to anything.
 *
 * SAFE BY DEFAULT
 *   - Without CONFIRM it only counts and lists; nothing is changed.
 *   - Deleting needs the total that count printed. If anything was entered since, it refuses.
 *   - All or nothing: an error leaves everything as it was.
 *   - It cannot be undone. Take a database backup first (Coolify > the PostgreSQL resource > Backups > Backup Now).
 *
 * USAGE (in the api container's terminal)
 *   cd /app && node_modules/.bin/tsx scripts/clear-entries.ts
 *   cd /app && CONFIRM=DELETE_ALL_ENTRIES ENTRIES=<total> node_modules/.bin/tsx scripts/clear-entries.ts
 */
import { PrismaClient } from "@prisma/client";
import { clearEntries, countEntries } from "../apps/api/src/seed/clear-entries";

const prisma = new PrismaClient();
const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-");

async function main() {
  const { tables, total } = await countEntries(prisma);
  console.log("TO BE DELETED");
  for (const t of tables) console.log(`  ${t.table.padEnd(26)} ${String(t.rows).padStart(6)}   newest ${when(t.newest)}`);
  console.log(`  TOTAL ${total}`);

  const names = async (label: string, rows: Promise<{ name: string }[]>, all: Promise<number>) => {
    const [r, n] = [await rows, await all];
    if (n) console.log(`  ${label} (${n}): ${r.map((x) => x.name).join(", ")}${n > r.length ? ", ..." : ""}`);
  };
  const newest = { orderBy: { createdAt: "desc" as const }, take: 25, select: { name: true } };
  await names("Products", prisma.product.findMany(newest), prisma.product.count());
  await names("Brands", prisma.brand.findMany(newest), prisma.brand.count());
  await names("Customers and suppliers", prisma.party.findMany(newest), prisma.party.count());
  await names("Leads", prisma.lead.findMany(newest), prisma.lead.count());

  console.log("KEPT");
  for (const u of await prisma.user.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "asc" }, select: { name: true, isActive: true, role: { select: { name: true } } } }))
    console.log(`  Login     ${u.name} (${u.role.name})${u.isActive ? "" : " - switched off"}`);
  for (const e of await prisma.employee.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "asc" }, select: { name: true, employeeNo: true } })) console.log(`  Employee  ${e.name} (${e.employeeNo})`);
  for (const g of await prisma.godown.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "asc" }, select: { name: true } })) console.log(`  Godown    ${g.name}`);

  if (!process.env.CONFIRM) return console.log("\nCOUNT ONLY. Nothing was changed.");
  if (process.env.CONFIRM !== "DELETE_ALL_ENTRIES") throw new Error("CONFIRM is not DELETE_ALL_ENTRIES. Nothing was deleted.");
  if (!/^\d+$/.test(process.env.ENTRIES ?? "")) throw new Error("Set ENTRIES to the TOTAL of the count. Nothing was deleted.");
  const gone = await clearEntries(prisma, Number(process.env.ENTRIES));
  console.log(`\nDELETED ${gone.total} entries. Left now: ${(await countEntries(prisma)).total}.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
