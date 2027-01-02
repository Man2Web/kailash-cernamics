import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx, SEED_PASSWORD } from "./helpers";
import { invalidateUserCache } from "../src/common/guards";
import { seedBase } from "../src/seed/base";
import { seedStaff, STAFF } from "../src/seed/staff";

describe("users: delete, and the staff list created on deploy", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;
  const roleId = async (code: string) => (await t.prisma.role.findFirstOrThrow({ where: { code } })).id;
  const signIn = async (id: string, password = SEED_PASSWORD) => {
    const supertest = (await import("supertest")).default;
    return supertest(t.app.getHttpServer()).post("/api/auth/login").send({ email: id, password });
  };

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("deletes a login: signed out, gone from the list, employee and history kept, mobile free for a new login", async () => {
    const e = await owner.post("/api/employees/with-login", { employeeNo: "KC-201", name: "Leaving Staff", phone: "9876520001", roleId: await roleId("SALES"), password: SEED_PASSWORD });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    const userId = e.body.userId as string;
    const session = await signIn("9876520001");
    expect(session.status).toBe(200);

    const res = await owner.del(`/api/users/${userId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    expect((await signIn("9876520001")).status).toBe(401);
    expect(await t.prisma.refreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
    const list = await owner.get("/api/users?pageSize=100");
    expect(list.body.items.map((u: { id: string }) => u.id)).not.toContain(userId);
    expect((await owner.get(`/api/users/${userId}`)).status).toBe(404);

    // soft delete: the row and the employee record stay; the employee just has no login now
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.isActive).toBe(false);
    const emp = await t.prisma.employee.findUniqueOrThrow({ where: { id: e.body.id } });
    expect(emp.deletedAt).toBeNull();
    expect(emp.userId).toBeNull();
    const audit = await t.prisma.auditLog.findFirst({ where: { entity: "user", entityId: userId, action: "delete" } });
    expect(audit?.before).toMatchObject({ name: "Leaving Staff", phone: "9876520001" });
    expect(audit?.after).toMatchObject({ employeeUnlinked: "KC-201" });
    expect(await t.prisma.auditLog.count({ where: { entity: "employee", entityId: e.body.id, action: "update" } })).toBe(1);

    // the mobile number can sign in again with a new login
    const again = await owner.post("/api/users", { name: "New Joiner", phone: "98765 20001", roleId: await roleId("SALES"), password: SEED_PASSWORD });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await signIn("9876520001")).body.name).toBe("New Joiner");
    // and the employee record can be given a login again
    expect((await owner.patch(`/api/employees/${e.body.id}`, { userId: again.body.id })).status).toBe(200);
  });

  it("a deleted login keeps its email until a new login takes it over", async () => {
    const u = await owner.post("/api/users", { name: "Old Accounts", email: "books@test.local", roleId: await roleId("ACCOUNTS"), password: SEED_PASSWORD });
    expect(u.status).toBe(201);
    expect((await owner.del(`/api/users/${u.body.id}`)).status).toBe(200);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: u.body.id } })).email).toBe("books@test.local");

    const taken = await owner.post("/api/users", { name: "New Accounts", email: "books@test.local", roleId: await roleId("ACCOUNTS"), password: SEED_PASSWORD });
    expect(taken.status, JSON.stringify(taken.body)).toBe(201);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: u.body.id } })).email).toBeNull();
    expect((await signIn("books@test.local")).body.name).toBe("New Accounts");
    expect(await t.prisma.auditLog.count({ where: { entity: "user", entityId: u.body.id, action: "update" } })).toBe(1);
  });

  it("nobody deletes themselves, and only the Super Admin deletes a Super Admin", async () => {
    expect((await owner.del(`/api/users/${owner.user.id}`)).status).toBe(400);

    await t.prisma.user.update({
      where: { email: "manager@kailashceramics.com" },
      data: { useCustomAccess: true, customPermissions: ["user.read", "user.write"] },
    });
    invalidateUserCache();
    const manager = await loginAs(t.app, "manager@kailashceramics.com");
    const res = await manager.del(`/api/users/${owner.user.id}`);
    expect(res.status).toBe(403);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).deletedAt).toBeNull();

    // they can still delete an ordinary login
    const u = await owner.post("/api/users", { name: "Temp", phone: "9876520009", roleId: await roleId("SALES"), password: SEED_PASSWORD });
    expect((await manager.del(`/api/users/${u.body.id}`)).status).toBe(200);
  });

  it("a redeploy never brings back a deleted built-in login", async () => {
    const godown = await t.prisma.user.findUniqueOrThrow({ where: { email: "godown@kailashceramics.com" } });
    expect((await owner.del(`/api/users/${godown.id}`)).status).toBe(200);
    await seedBase(t.prisma);
    const rows = await t.prisma.user.findMany({ where: { name: "Godown Staff" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].deletedAt).not.toBeNull();
  });

  it("staff list: nothing without STAFF_DEFAULT_PASSWORD, then each person once with a Sales counter login by mobile", async () => {
    expect(await seedStaff(t.prisma, undefined)).toEqual([]);
    expect(await seedStaff(t.prisma, "short")).toEqual([]);
    expect(await t.prisma.user.count({ where: { name: "Vishwa" } })).toBe(0);

    // someone already on the books (no login yet) keeps their employee record and gets the login
    await t.prisma.employee.create({ data: { employeeNo: "KC-EMP-007", name: "Priya S", phone: "086672 34170", branchId: t.base.branch.id } });

    const created = await seedStaff(t.prisma, "Staff@first1");
    expect(created).toEqual(STAFF.map((s) => s.name));

    const vishwa = await signIn("097893 94212", "Staff@first1");
    expect(vishwa.status, JSON.stringify(vishwa.body)).toBe(200);
    expect(vishwa.body).toMatchObject({ name: "Vishwa", email: null, phone: "9789394212", role: { code: "SALES" } });
    expect(vishwa.body.branches.map((b: { code: string }) => b.code)).toEqual(["VLR"]);

    const employees = await t.prisma.employee.findMany({ where: { user: { name: { in: STAFF.map((s) => s.name) } } }, include: { user: true }, orderBy: { employeeNo: "asc" } });
    expect(employees.map((e) => [e.employeeNo, e.user?.name])).toEqual([
      ["KC-EMP-007", "Priya"],
      ["KC-EMP-008", "Vishwa"],
      ["KC-EMP-009", "Mustafa"],
      ["KC-EMP-010", "Vasudevan"],
    ]);
    expect(await t.prisma.auditLog.count({ where: { entity: "user", action: "create", entityId: { in: employees.map((e) => e.userId!) } } })).toBe(4);

    // a redeploy: no duplicates, no password reset, and a deleted person stays deleted
    const mustafa = employees.find((e) => e.user?.name === "Mustafa")!;
    expect((await owner.del(`/api/users/${mustafa.userId}`)).status).toBe(200);
    expect(await seedStaff(t.prisma, "Another@pass1")).toEqual([]);
    expect(await t.prisma.user.count({ where: { name: "Mustafa" } })).toBe(1);
    expect((await signIn("8144809488", "Staff@first1")).status).toBe(401);
    expect((await signIn("9789394212", "Another@pass1")).status).toBe(401);
    expect((await signIn("9789394212", "Staff@first1")).status).toBe(200);
  });

  it("the stock person gets the Godown role: stock, goods receipts and dispatch, but no orders or users", async () => {
    expect(await seedStaff(t.prisma, "Staff@first1", [{ name: "Stock Person", phone: "9000011122", role: "GODOWN" }])).toEqual(["Stock Person"]);
    const res = await signIn("9000011122", "Staff@first1");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.role.code).toBe("GODOWN");
    expect(res.body.permissions).toEqual(expect.arrayContaining(["stock.read", "stock.transfer", "stock.count", "purchase.write", "dispatch.write"]));
    for (const no of ["order.write", "quotation.write", "user.write", "catalogue.write"]) expect(res.body.permissions, no).not.toContain(no);
  });
});
