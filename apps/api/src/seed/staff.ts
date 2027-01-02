// Kailash's own staff (not demo data): an employee record plus a login for each (Sales counter, unless a role is given),
// signing in with their mobile number. Created by the deploy seed when STAFF_DEFAULT_PASSWORD is set; each person changes it in My account.
import type { Prisma, PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";
import { mobileDigits } from "@gc/shared";

export interface StaffMember {
  name: string;
  phone: string;
  /** role code; GODOWN is the stock person: goods receipts, transfers, counts, breakage and dispatch */
  role?: "SALES" | "GODOWN";
}

export const STAFF: StaffMember[] = [
  { name: "Vishwa", phone: "9789394212" },
  { name: "Mustafa", phone: "8144809488" },
  { name: "Priya", phone: "8667234170" },
  { name: "Vasudevan", phone: "9597488910" },
];

const EMPLOYEE_PREFIX = "KC-EMP-";

/**
 * Creates each listed person once. A login that already uses the number, even a deleted one, means they were created
 * before or added by hand, so a redeploy never re-creates someone the Super Admin deleted and never resets a password.
 * Never throws for a bad setting: the seed runs before the API starts on every deploy.
 */
export async function seedStaff(prisma: PrismaClient, password = process.env.STAFF_DEFAULT_PASSWORD, staff = STAFF) {
  const created: string[] = [];
  if (!password) return created;
  if (password.length < 8) {
    console.warn("STAFF_DEFAULT_PASSWORD is shorter than 8 characters: staff logins not created.");
    return created;
  }
  const roles = new Map((await prisma.role.findMany({ select: { id: true, code: true } })).map((r) => [r.code, r.id]));
  const branches = await prisma.branch.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!branches.length) return created;
  const passwordHash = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

  for (const person of staff) {
    const digits = mobileDigits(person.phone);
    const roleCode = person.role ?? "SALES";
    const roleId = roles.get(roleCode);
    if (!roleId) continue;
    const logins = await prisma.user.findMany({ where: { phone: { not: null } }, select: { phone: true } });
    if (logins.some((u) => mobileDigits(u.phone) === digits)) continue;

    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name: person.name, phone: person.phone, email: null, roleId, passwordHash, defaultBranchId: branches[0].id },
      });
      await tx.userBranch.createMany({ data: branches.map((b) => ({ userId: user.id, branchId: b.id })), skipDuplicates: true });

      // An employee record already holding this mobile (added without a login) gets the login; otherwise a new one.
      const unlinked = await tx.employee.findMany({ where: { deletedAt: null, userId: null, phone: { not: null } }, select: { id: true, phone: true } });
      const existing = unlinked.find((e) => mobileDigits(e.phone) === digits);
      const employee = existing
        ? await tx.employee.update({ where: { id: existing.id }, data: { userId: user.id } })
        : await tx.employee.create({
            data: { employeeNo: await nextEmployeeNo(tx), name: person.name, phone: person.phone, branchId: branches[0].id, userId: user.id },
          });

      await tx.auditLog.create({
        data: { entity: "user", entityId: user.id, action: "create", after: { name: person.name, phone: person.phone, role: roleCode, source: "staff list (deploy seed)" } },
      });
      await tx.auditLog.create({
        data: {
          entity: "employee",
          entityId: employee.id,
          action: existing ? "update" : "create",
          after: { employeeNo: employee.employeeNo, name: employee.name, userId: user.id, source: "staff list (deploy seed)" },
        },
      });
    });
    created.push(person.name);
  }
  if (created.length) console.log(`Staff logins created (mobile number + STAFF_DEFAULT_PASSWORD): ${created.join(", ")}`);
  return created;
}

/** Next free KC-EMP-NNN, after the highest one in use (deleted employees included, so a number is never reused). */
async function nextEmployeeNo(tx: Prisma.TransactionClient) {
  const rows = await tx.employee.findMany({ where: { employeeNo: { startsWith: EMPLOYEE_PREFIX } }, select: { employeeNo: true } });
  const max = rows.reduce((m, r) => Math.max(m, Number(r.employeeNo.slice(EMPLOYEE_PREFIX.length)) || 0), 0);
  return `${EMPLOYEE_PREFIX}${String(max + 1).padStart(3, "0")}`;
}
