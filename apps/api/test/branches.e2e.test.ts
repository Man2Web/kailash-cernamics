import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, TestCtx } from "./helpers";
import { invalidateUserCache } from "../src/common/guards";
import { LedgerService } from "../src/core/ledger.service";

describe("branches: edit and delete", () => {
  let t: TestCtx;
  let owner: Awaited<ReturnType<typeof loginAs>>;

  const newBranch = async (code: string) => {
    const res = await owner.post("/api/branches", { code, name: `KAILAS CERAMIX - ${code}`, city: "Katpadi", stateCode: "33" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const godown = await t.prisma.godown.create({ data: { branchId: res.body.id, code: "MAIN", name: `${code} Godown` } });
    const rack = await t.prisma.rack.create({ data: { godownId: godown.id, code: "R1" } });
    return { branch: res.body as { id: string }, godown, rack };
  };

  beforeAll(async () => {
    t = await createTestApp();
    owner = await loginAs(t.app);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("edits a branch and records it in the audit log", async () => {
    const res = await owner.patch(`/api/branches/${t.base.branch.id}`, { name: "KAILAS CERAMIX - Vellore Main", phone: "0416 2220000", gstin: "" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ code: "VLR", name: "KAILAS CERAMIX - Vellore Main", phone: "0416 2220000", gstin: null });
    const audit = await t.prisma.auditLog.findFirst({ where: { entity: "branch", entityId: t.base.branch.id, action: "update" }, orderBy: { createdAt: "desc" } });
    expect(audit?.after).toMatchObject({ name: "KAILAS CERAMIX - Vellore Main" });
  });

  it("never switches off or deletes the only active branch", async () => {
    const off = await owner.patch(`/api/branches/${t.base.branch.id}`, { isActive: false });
    expect(off.status).toBe(400);
    expect(off.body.message).toMatch(/only active branch/);
    const del = await owner.del(`/api/branches/${t.base.branch.id}`);
    expect(del.status).toBe(400);
    expect((await t.prisma.branch.findUniqueOrThrow({ where: { id: t.base.branch.id } })).deletedAt).toBeNull();
  });

  it("deletes an empty branch: hidden from lists, godowns and racks removed, staff unlinked, history kept", async () => {
    const { branch, godown, rack } = await newBranch("KPD");
    const manager = await t.prisma.user.findUniqueOrThrow({ where: { email: "manager@kailashceramics.com" } });
    await t.prisma.userBranch.create({ data: { userId: manager.id, branchId: branch.id } });
    await t.prisma.user.update({ where: { id: manager.id }, data: { defaultBranchId: branch.id } });

    const res = await owner.del(`/api/branches/${branch.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const list = await owner.get("/api/branches?pageSize=50");
    expect(list.body.items.map((b: { code: string }) => b.code)).toEqual(["VLR"]);
    expect((await owner.get(`/api/branches/${branch.id}`)).status).toBe(404);
    expect((await owner.get("/api/godowns?pageSize=50")).body.items.map((g: { id: string }) => g.id)).not.toContain(godown.id);

    const row = await t.prisma.branch.findUniqueOrThrow({ where: { id: branch.id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.isActive).toBe(false);
    expect((await t.prisma.godown.findUniqueOrThrow({ where: { id: godown.id } })).deletedAt).not.toBeNull();
    expect((await t.prisma.rack.findUniqueOrThrow({ where: { id: rack.id } })).deletedAt).not.toBeNull();
    expect(await t.prisma.userBranch.count({ where: { branchId: branch.id } })).toBe(0);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: manager.id } })).defaultBranchId).toBeNull();

    const audit = await t.prisma.auditLog.findFirst({ where: { entity: "branch", entityId: branch.id, action: "delete" } });
    expect(audit?.after).toMatchObject({ godownsRemoved: ["MAIN"] });

    // the owner's session no longer offers it
    invalidateUserCache();
    const me = await owner.get("/api/auth/me");
    expect(me.body.branches.map((b: { code: string }) => b.code)).toEqual(["VLR"]);
  });

  it("refuses to delete a branch that still holds stock", async () => {
    const { branch, godown } = await newBranch("ARK");
    const brand = await t.prisma.brand.create({ data: { name: "Somany" } });
    const category = await t.prisma.category.create({ data: { name: "WC", type: "SANITARY" } });
    const wc = await t.prisma.product.create({ data: { sku: "SN-SM-WC", name: "Wall-hung WC", brandId: brand.id, categoryId: category.id, hsn: "6910", gstRate: 18, uomType: "UNIT", mrpPaise: 900000n } });
    const ledger = t.app.get(LedgerService);
    await t.prisma.tx(async (tx) => {
      const batch = await ledger.defaultBatch(tx, wc.id);
      await ledger.post(tx, [{ branchId: branch.id, productId: wc.id, batchId: batch.id, godownId: godown.id, qtyPcs: 3, stockType: "SALEABLE", refType: "OPENING", refId: "test" }]);
    });

    const res = await owner.del(`/api/branches/${branch.id}`);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/still holds stock/);
    expect((await t.prisma.branch.findUniqueOrThrow({ where: { id: branch.id } })).deletedAt).toBeNull();
  });

  it("only the Super Admin can delete a branch, even with branch-settings access", async () => {
    const { branch } = await newBranch("GDY");
    await t.prisma.user.update({
      where: { email: "manager@kailashceramics.com" },
      data: { useCustomAccess: true, customPermissions: ["org.read", "org.write"] },
    });
    invalidateUserCache();
    const manager = await loginAs(t.app, "manager@kailashceramics.com");
    expect((await manager.patch(`/api/branches/${branch.id}`, { city: "Gudiyatham" })).status).toBe(200);
    const res = await manager.del(`/api/branches/${branch.id}`);
    expect(res.status).toBe(403);
    expect((await t.prisma.branch.findUniqueOrThrow({ where: { id: branch.id } })).deletedAt).toBeNull();
  });
});
