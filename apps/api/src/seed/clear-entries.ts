// Empties the app of everything people entered (test entries before go-live), and keeps what it needs to run.
// Used by scripts/clear-entries.ts. Never called by the app itself.
import { Prisma, type PrismaClient } from "@prisma/client";

/** Kept: the company set-up, logins and staff, and the history of who did what. Every other table is emptied. */
export const KEPT_TABLES = [
  "company",
  "branch",
  "godown",
  "rack",
  "user",
  "user_branch",
  "employee",
  "role",
  "permission",
  "role_permission",
  "setting",
  "tally_agent",
  "number_series", // the rows stay, but numbering starts again from 1
  "refresh_token",
  "login_event",
  "audit_log",
] as const;

/** Emptied like the rest, but the app writes these by itself, so they don't count as entries. */
const NOT_ENTRIES = ["notification", "idempotency_key"];

const q = (table: string) => `"${table}"`;

/** All tables of the schema that are emptied. */
export function clearedTables(): string[] {
  const kept = new Set<string>(KEPT_TABLES);
  return Prisma.dmmf.datamodel.models.map((m) => m.dbName ?? m.name).filter((t) => !kept.has(t));
}

export interface EntryCount {
  table: string;
  rows: number;
  newest: Date | null;
}

type Db = PrismaClient | Prisma.TransactionClient;

/** Rows per emptied table, and when the newest one was made. Changes nothing. */
export async function countEntries(db: Db): Promise<{ tables: EntryCount[]; total: number }> {
  const tables: EntryCount[] = [];
  for (const table of clearedTables().filter((t) => !NOT_ENTRIES.includes(t))) {
    const dated = Prisma.dmmf.datamodel.models.find((m) => (m.dbName ?? m.name) === table)!.fields.some((f) => f.name === "createdAt");
    const [r] = await db.$queryRawUnsafe<{ rows: number; newest: Date | null }[]>(`SELECT count(*)::int AS rows, ${dated ? 'max("createdAt")' : "NULL::timestamp"} AS newest FROM ${q(table)}`);
    if (r.rows) tables.push({ table, rows: r.rows, newest: r.newest });
  }
  return { tables, total: tables.reduce((a, t) => a + t.rows, 0) };
}

/**
 * Empties those tables for good, all or nothing. `expected` is the total a count gave just before: when it differs now,
 * someone has entered something since, and nothing is deleted.
 */
export async function clearEntries(prisma: PrismaClient, expected: number) {
  return prisma.$transaction(
    async (tx) => {
      const list = clearedTables().map(q).join(", ");
      // nobody can add anything between the count and the delete
      await tx.$executeRawUnsafe(`LOCK TABLE ${list} IN ACCESS EXCLUSIVE MODE`);
      const found = await countEntries(tx);
      if (found.total !== expected) throw new Error(`There are ${found.total} entries now, not ${expected}. Nothing was deleted. Count again and check what is new.`);
      // without CASCADE: if a kept table ever points at an emptied one, this fails instead of emptying the kept one too
      await tx.$executeRawUnsafe(`TRUNCATE ${list}`);
      await tx.numberSeries.updateMany({ data: { nextNo: 1 } });
      await tx.auditLog.create({
        data: { entity: "company", entityId: "all", action: "clear-entries", after: { total: found.total, tables: Object.fromEntries(found.tables.map((t) => [t.table, t.rows])) } },
      });
      return found;
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}
