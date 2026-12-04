import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { listQuerySchema, orgBranchSchema, orgCompanySchema, orgNumberSeriesSchema } from "@gc/shared";
import { PrismaService, type Tx } from "../../prisma/prisma.service";
import { AuditService } from "../../core/audit.service";
import { CurrentUser, Perm } from "../../common/decorators";
import { ZodPipe } from "../../common/zod.pipe";
import { paginate, pickFilters, searchWhere } from "../../common/pagination";
import { stampCreate, stampUpdate, type AuthUser } from "../../common/context";
import { invalidateUserCache } from "../../common/guards";
import { assertSuperAdmin } from "../../common/super-admin";

/** The app always needs one working branch: refuse to delete or switch off the last one. */
async function assertNotLastBranch(tx: Tx, id: string, what: string) {
  const others = await tx.branch.count({ where: { id: { not: id }, deletedAt: null, isActive: true } });
  if (!others) throw new BadRequestException(`This is the only active branch, so it cannot be ${what}. Add or switch on another branch first.`);
}

@Controller()
export class OrgController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---- company (single row)
  @Get("company")
  @Perm("org.read")
  async company() {
    const c = await this.prisma.company.findFirst({ where: { deletedAt: null } });
    if (!c) throw new NotFoundException("Company not set up");
    return c;
  }

  @Patch("company")
  @Perm("org.write")
  async updateCompany(@Body(new ZodPipe(orgCompanySchema.partial())) body: z.infer<typeof orgCompanySchema>) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.company.findFirst({ where: { deletedAt: null } });
      if (!before) throw new NotFoundException("Company not set up");
      const after = await tx.company.update({ where: { id: before.id }, data: { ...body, gstin: body.gstin || null, ...stampUpdate() } });
      await this.audit.log({ entity: "company", entityId: before.id, action: "update", before, after }, tx);
      return after;
    });
  }

  // ---- branches
  @Get("branches")
  @Perm("org.read")
  branches(@Query(new ZodPipe(listQuerySchema.extend({ isActive: z.string().optional() }))) q: any) {
    return paginate(this.prisma.branch, q, {
      where: { deletedAt: null, ...searchWhere(q.q, ["name", "code", "city"]), ...pickFilters(q, ["isActive"]) },
      include: { godowns: { where: { deletedAt: null }, orderBy: { code: "asc" } } },
      orderBy: { code: "asc" },
    });
  }

  @Get("branches/:id")
  @Perm("org.read")
  async branch(@Param("id") id: string) {
    const b = await this.prisma.branch.findFirst({
      where: { id, deletedAt: null },
      include: { godowns: { where: { deletedAt: null }, include: { racks: { where: { deletedAt: null }, orderBy: { code: "asc" } } }, orderBy: { code: "asc" } } },
    });
    if (!b) throw new NotFoundException();
    return b;
  }

  @Post("branches")
  @Perm("org.write")
  async createBranch(@Body(new ZodPipe(orgBranchSchema)) body: z.infer<typeof orgBranchSchema>) {
    return this.prisma.tx(async (tx) => {
      const company = await tx.company.findFirst({ where: { deletedAt: null } });
      if (!company) throw new NotFoundException("Company not set up");
      const row = await tx.branch.create({ data: { ...body, gstin: body.gstin || null, companyId: company.id, ...stampCreate() } });
      await this.audit.log({ entity: "branch", entityId: row.id, action: "create", after: row }, tx);
      invalidateUserCache();
      return row;
    });
  }

  @Patch("branches/:id")
  @Perm("org.write")
  async updateBranch(@Param("id") id: string, @Body(new ZodPipe(orgBranchSchema.partial())) body: Partial<z.infer<typeof orgBranchSchema>>) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.branch.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new NotFoundException();
      if (body.isActive === false && before.isActive) await assertNotLastBranch(tx, id, "switched off");
      const after = await tx.branch.update({ where: { id }, data: { ...body, ...(body.gstin !== undefined ? { gstin: body.gstin || null } : {}), ...stampUpdate() } });
      await this.audit.log({ entity: "branch", entityId: id, action: "update", before, after }, tx);
      invalidateUserCache();
      return after;
    });
  }

  /**
   * Remove a branch (Super Admin only). Soft delete: its invoices, GRNs and stock ledger stay for the record, but the
   * branch, its godowns and racks disappear from lists and nobody can switch to it. Refused for the last active branch
   * and while the branch still holds stock (including stock on its way to it), so nothing vanishes from stock reports.
   */
  @Delete("branches/:id")
  @Perm("org.write")
  async deleteBranch(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    assertSuperAdmin(me);
    return this.prisma.tx(async (tx) => {
      const before = await tx.branch.findFirst({ where: { id, deletedAt: null }, include: { godowns: { where: { deletedAt: null }, select: { id: true, code: true } } } });
      if (!before) throw new NotFoundException();
      await assertNotLastBranch(tx, id, "deleted");
      const stocked = await tx.stockBalance.count({ where: { branchId: id, qtyPcs: { not: 0 } } });
      if (stocked) throw new BadRequestException(`${before.name} still holds stock (${stocked} stock line${stocked === 1 ? "" : "s"}, including stock in transit). Transfer or adjust it to zero first.`);

      const now = new Date();
      const godownIds = before.godowns.map((g) => g.id);
      await tx.rack.updateMany({ where: { godownId: { in: godownIds }, deletedAt: null }, data: { deletedAt: now, isActive: false, ...stampUpdate() } });
      await tx.godown.updateMany({ where: { id: { in: godownIds } }, data: { deletedAt: now, isActive: false, ...stampUpdate() } });
      await tx.userBranch.deleteMany({ where: { branchId: id } });
      await tx.user.updateMany({ where: { defaultBranchId: id }, data: { defaultBranchId: null } });
      await tx.branch.update({ where: { id }, data: { deletedAt: now, isActive: false, ...stampUpdate() } });
      await this.audit.log({ entity: "branch", entityId: id, action: "delete", before, after: { deletedAt: now, godownsRemoved: before.godowns.map((g) => g.code) } }, tx);
      invalidateUserCache();
      return { ok: true };
    });
  }

  // ---- number series (per branch, doc type, FY)
  @Get("number-series")
  @Perm("org.read")
  numberSeries(@Query(new ZodPipe(listQuerySchema.extend({ branchId: z.string().optional(), fy: z.string().optional() }))) q: any) {
    return paginate(this.prisma.numberSeries, q, {
      where: { deletedAt: null, ...pickFilters(q, ["branchId", "fy"]), ...searchWhere(q.q, ["docType", "prefix"]) },
      orderBy: [{ fy: "desc" }, { docType: "asc" }],
    });
  }

  @Patch("number-series/:id")
  @Perm("org.write")
  async updateSeries(@Param("id") id: string, @Body(new ZodPipe(orgNumberSeriesSchema.partial())) body: Partial<z.infer<typeof orgNumberSeriesSchema>>) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.numberSeries.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new NotFoundException();
      if (body.nextNo !== undefined && body.nextNo < before.nextNo) {
        // never reuse numbers
        throw new NotFoundException("Next number can only move forward (numbers are never reused)");
      }
      const after = await tx.numberSeries.update({ where: { id }, data: { ...body, ...stampUpdate() } });
      await this.audit.log({ entity: "number_series", entityId: id, action: "update", before, after }, tx);
      return after;
    });
  }
}
