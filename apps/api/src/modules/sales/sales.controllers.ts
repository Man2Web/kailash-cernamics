import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import {
  listQuerySchema,
  salesCancelSchema,
  salesChallanSchema,
  salesDeliverSchema,
  salesDispatchSchema,
  salesInvoiceSchema,
  salesOrderDispatchSchema,
  salesOrderHoldSchema,
  salesOrderSchema,
  salesQuotationSchema,
  salesQuotationStatusSchema,
  salesReturnSchema,
  salesSplitSchema,
  DISPATCH_PERIODS,
  DISPATCH_STATES,
  ORDER_STAGES,
  type SalesInvoiceInput,
  type SalesOrderDispatchInput,
  type SalesOrderHoldInput,
  type SalesOrderInput,
  SOLD_HOLD_FILTERS,
  type SalesQuotationInput,
  type SalesReturnInput,
} from "@gc/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { LedgerService } from "../../core/ledger.service";
import { BranchId, Perm } from "../../common/decorators";
import { ZodPipe } from "../../common/zod.pipe";
import { paginate } from "../../common/pagination";
import { activeDispatch, otherShadesAtSite } from "../../core/goods-out";
import { docWhere, priceFor } from "./sales.common";
import { QuotationService } from "./quotation.service";
import { orderStage, OrderService, type SoldDetailsQuery, stageInclude, stageWhere } from "./order.service";
import { InvoiceService } from "./invoice.service";
import { DispatchService, type DispatchDetailsQuery } from "./dispatch.service";
import { ReturnService } from "./return.service";

const soldListSchema = listQuerySchema.extend({
  hold: z.enum(SOLD_HOLD_FILTERS).optional(),
  brandId: z.string().optional(),
  phone: z.string().trim().max(20).optional(),
  name: z.string().trim().max(100).optional(),
  location: z.string().trim().max(100).optional(),
  item: z.string().trim().max(100).optional(),
});

const dispatchDetailsSchema = listQuerySchema.extend({
  state: z.enum(DISPATCH_STATES).optional(),
  period: z.enum(DISPATCH_PERIODS).optional(),
});

const docListSchema = listQuerySchema.extend({
  status: z.string().optional(),
  partyId: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  syncStatus: z.string().optional(),
  // "any to any" search: each one narrows the list
  phone: z.string().trim().max(20).optional(),
  name: z.string().trim().max(100).optional(),
  location: z.string().trim().max(100).optional(),
  item: z.string().trim().max(100).optional(),
});
type DocList = z.infer<typeof docListSchema>;
const orderListSchema = docListSchema.omit({ status: true }).extend({ stage: z.enum(ORDER_STAGES).optional() });
const searchSchema = z.object({ q: z.string().trim().max(100).optional() });
const party = { select: { id: true, name: true, phone: true } };

@Controller("quotations")
export class QuotationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: QuotationService,
  ) {}

  @Get()
  @Perm("sales.read")
  list(@Query(new ZodPipe(docListSchema)) q: DocList, @BranchId() branchId: string) {
    // walk-in quotations carry the name and phone on the quotation itself, without a customer record
    const where: any = docWhere({ ...q, phone: undefined, name: undefined }, branchId);
    const like = (v: string) => ({ contains: v, mode: "insensitive" as const });
    if (q.q) where.OR.push({ customerName: like(q.q) }, { customerPhone: like(q.q) });
    const and: any[] = where.AND ?? [];
    if (q.phone) and.push({ OR: [{ party: { phone: like(q.phone.replace(/\D/g, "") || q.phone) } }, { customerPhone: like(q.phone.replace(/\D/g, "") || q.phone) }] });
    if (q.name) and.push({ OR: [{ party: { name: like(q.name) } }, { customerName: like(q.name) }] });
    if (and.length) where.AND = and;
    return paginate(this.prisma.quotation, q, { where, include: { party }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  }

  @Get(":id")
  @Perm("sales.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Post()
  @Perm("quotation.write")
  create(@Body(new ZodPipe(salesQuotationSchema)) body: SalesQuotationInput, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Patch(":id")
  @Perm("quotation.write")
  update(@Param("id") id: string, @Body(new ZodPipe(salesQuotationSchema)) body: SalesQuotationInput, @BranchId() branchId: string) {
    return this.svc.update(id, branchId, body);
  }

  @Post(":id/revise")
  @Perm("quotation.write")
  revise(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.revise(id, branchId);
  }

  @Post(":id/status")
  @Perm("quotation.write")
  status(@Param("id") id: string, @Body(new ZodPipe(salesQuotationStatusSchema)) body: { status: "SENT" | "ACCEPTED" | "REJECTED" }, @BranchId() branchId: string) {
    return this.svc.setStatus(id, branchId, body.status);
  }

  @Get(":id/share")
  @Perm("sales.read")
  share(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.share(id, branchId);
  }

  @Post(":id/convert")
  @Perm("order.write")
  convert(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.convert(id, branchId);
  }
}

@Controller("sales-orders")
export class SalesOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: OrderService,
  ) {}

  @Get()
  @Perm("sales.read")
  async list(@Query(new ZodPipe(orderListSchema)) q: z.infer<typeof orderListSchema>, @BranchId() branchId: string) {
    const where = docWhere(q, branchId, "number", { lines: true, site: true });
    // kept apart from the search's own OR/AND
    if (q.stage) where.AND = [...((where.AND as object[] | undefined) ?? []), stageWhere(q.stage)];
    const page = await paginate(this.prisma.salesOrder, q, { where, include: { party, ...stageInclude }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
    return { ...page, items: (page.items as any[]).map(({ challans, ...o }) => ({ ...o, stage: orderStage({ status: o.status, challans }) })) };
  }

  /** Sold details: goods reserved for customers, not sent to dispatch yet, with the hold note and days left. */
  @Get("sold")
  @Perm("sales.read")
  sold(@Query(new ZodPipe(soldListSchema)) q: SoldDetailsQuery, @BranchId() branchId: string) {
    return this.svc.soldDetails(branchId, q);
  }

  @Get(":id")
  @Perm("sales.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Patch(":id/hold")
  @Perm("order.write")
  hold(@Param("id") id: string, @Body(new ZodPipe(salesOrderHoldSchema)) body: SalesOrderHoldInput, @BranchId() branchId: string) {
    return this.svc.setCustomerHold(id, branchId, body);
  }

  @Post()
  @Perm("order.write")
  create(@Body(new ZodPipe(salesOrderSchema)) body: SalesOrderInput, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Patch(":id")
  @Perm("order.write")
  update(@Param("id") id: string, @Body(new ZodPipe(salesOrderSchema)) body: SalesOrderInput, @BranchId() branchId: string) {
    return this.svc.update(id, branchId, body);
  }

  /** Hold the order's stock for the customer. */
  @Post(":id/reserve")
  @Perm("order.write")
  reserve(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.reserveOrder(id, branchId);
  }

  /** Put the order, or part of it, on the godown's dispatch list. */
  @Post(":id/dispatch")
  @Perm("order.write")
  dispatch(@Param("id") id: string, @Body(new ZodPipe(salesOrderDispatchSchema)) body: SalesOrderDispatchInput, @BranchId() branchId: string) {
    return this.svc.sendToDispatch(id, branchId, body);
  }

  @Post(":id/lines/:lineId/split")
  @Perm("order.write")
  split(@Param("id") id: string, @Param("lineId") lineId: string, @Body(new ZodPipe(salesSplitSchema)) body: z.infer<typeof salesSplitSchema>, @BranchId() branchId: string) {
    return this.svc.split(id, lineId, branchId, body);
  }

  @Post(":id/cancel")
  @Perm("order.write")
  cancel(@Param("id") id: string, @Body(new ZodPipe(salesCancelSchema)) body: { reason: string }, @BranchId() branchId: string) {
    return this.svc.cancel(id, branchId, body.reason);
  }
}

@Controller("invoices")
export class InvoicesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: InvoiceService,
  ) {}

  @Get()
  @Perm("sales.read")
  list(@Query(new ZodPipe(docListSchema)) q: DocList, @BranchId() branchId: string) {
    const where: any = docWhere(q, branchId, "number", { lines: true, site: true });
    if (q.syncStatus) where.syncStatus = q.syncStatus;
    return paginate(this.prisma.invoice, q, { where, include: { party }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  }

  @Get(":id")
  @Perm("sales.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Post()
  @Perm("invoice.write")
  create(@Body(new ZodPipe(salesInvoiceSchema)) body: SalesInvoiceInput, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Patch(":id")
  @Perm("invoice.write")
  update(@Param("id") id: string, @Body(new ZodPipe(salesInvoiceSchema)) body: SalesInvoiceInput, @BranchId() branchId: string) {
    return this.svc.update(id, branchId, body);
  }

  @Post(":id/post")
  @Perm("invoice.write")
  post(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.post(id, branchId);
  }

  @Post(":id/cancel")
  @Perm("invoice.cancel")
  cancel(@Param("id") id: string, @Body(new ZodPipe(salesCancelSchema)) body: { reason: string }, @BranchId() branchId: string) {
    return this.svc.cancel(id, branchId, body.reason);
  }
}

@Controller()
export class DispatchController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: DispatchService,
  ) {}

  @Get("challans")
  @Perm("sales.read")
  list(@Query(new ZodPipe(docListSchema)) q: DocList, @BranchId() branchId: string) {
    return paginate(this.prisma.deliveryChallan, q, {
      where: docWhere(q, branchId),
      include: {
        party,
        invoice: { select: { id: true, number: true } },
        salesOrder: { select: { id: true, number: true } },
        dispatches: { where: activeDispatch, select: { id: true, dispatchedAt: true, deliveredAt: true, vehicle: { select: { number: true } } } },
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    });
  }

  /** Dispatch details: every item sold with its challan, vehicle, driver and delivery state. */
  @Get("challans/dispatch-details")
  @Perm("sales.read")
  dispatchDetails(@Query(new ZodPipe(dispatchDetailsSchema)) q: DispatchDetailsQuery, @BranchId() branchId: string) {
    return this.svc.dispatchDetails(branchId, q);
  }

  /** Dispatch summary: items and boxes per dispatch state, boxes sent per day, customers still waiting. */
  @Get("challans/dispatch-summary")
  @Perm("sales.read")
  dispatchSummary(@Query(new ZodPipe(z.object({ period: z.enum(DISPATCH_PERIODS).optional() }))) q: { period?: (typeof DISPATCH_PERIODS)[number] }, @BranchId() branchId: string) {
    return this.svc.dispatchSummary(branchId, q);
  }

  /** Older invoices with goods still to deliver (for making their delivery). */
  @Get("challans/invoices")
  @Perm("sales.read")
  async invoicesToDeliver(@Query(new ZodPipe(searchSchema)) q: z.infer<typeof searchSchema>, @BranchId() branchId: string) {
    return { items: await this.svc.invoicesToDeliver(branchId, q.q) };
  }

  @Get("challans/invoices/:id")
  @Perm("sales.read")
  async invoiceToDeliver(@Param("id") id: string, @BranchId() branchId: string) {
    const [invoice] = await this.svc.invoicesToDeliver(branchId, undefined, id);
    if (!invoice) throw new NotFoundException("Everything on this invoice is already on a challan");
    return invoice;
  }

  @Get("challans/:id")
  @Perm("sales.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Post("challans")
  @Perm("dispatch.write")
  create(@Body(new ZodPipe(salesChallanSchema)) body: z.infer<typeof salesChallanSchema>, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Post("challans/:id/cancel")
  @Perm("dispatch.write")
  cancel(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.cancel(id, branchId);
  }

  @Post("challans/:id/dispatch")
  @Perm("dispatch.write")
  dispatch(@Param("id") id: string, @Body(new ZodPipe(salesDispatchSchema)) body: z.infer<typeof salesDispatchSchema>, @BranchId() branchId: string) {
    return this.svc.dispatch(id, branchId, body);
  }

  @Post("dispatches/:id/deliver")
  @Perm("dispatch.write")
  deliver(@Param("id") id: string, @Body(new ZodPipe(salesDeliverSchema)) body: z.infer<typeof salesDeliverSchema>, @BranchId() branchId: string) {
    return this.svc.deliver(id, branchId, body);
  }
}

@Controller()
export class ReturnsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: ReturnService,
  ) {}

  @Get("sales-returns")
  @Perm("sales.read")
  async list(@Query(new ZodPipe(docListSchema)) q: DocList, @BranchId() branchId: string) {
    const page = await paginate(this.prisma.salesReturn, q, {
      where: docWhere(q, branchId),
      include: { party, invoice: { select: { id: true, number: true } }, challan: { select: { id: true, number: true } } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    });
    return page;
  }

  /** What goods can come back from: deliveries that were sent, and older invoices. */
  @Get("sales-returns/sources")
  @Perm("sales.read")
  async sources(@Query(new ZodPipe(searchSchema)) q: z.infer<typeof searchSchema>, @BranchId() branchId: string) {
    return { items: await this.svc.sources(branchId, q.q) };
  }

  /** One of them, with how much of each line can still come back. */
  @Get("sales-returns/sources/:key")
  @Perm("sales.read")
  source(@Param("key") key: string, @BranchId() branchId: string) {
    return this.svc.source(branchId, key);
  }

  @Get("sales-returns/:id")
  @Perm("sales.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Post("sales-returns")
  @Perm("return.write")
  create(@Body(new ZodPipe(salesReturnSchema)) body: SalesReturnInput, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Get("credit-notes")
  @Perm("sales.read")
  creditNotes(@Query(new ZodPipe(docListSchema)) q: DocList, @BranchId() branchId: string) {
    return paginate(this.prisma.creditNote, q, { where: docWhere(q, branchId, "number", {}), include: { party }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  }
}

/** Helpers for the quotation and order screens: per-batch availability, default price and the shade a site already has. */
@Controller("sales")
export class SalesLookupController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  @Get("availability")
  @Perm("sales.read")
  async availability(@Query(new ZodPipe(z.object({ productId: z.string().min(1) }))) q: { productId: string }, @BranchId() branchId: string) {
    const rows = await this.ledger.batchAvailability(this.prisma, q.productId, branchId);
    return rows.map((r) => ({
      batchId: r.batchId,
      godownId: r.godownId,
      saleable: r.saleable,
      reserved: r.reserved,
      available: r.available,
      batchNo: r.batch?.batchNo,
      shadeCode: r.batch?.shadeCode,
      caliber: r.batch?.caliber,
      grade: r.batch?.grade,
      godownName: r.godown?.name,
    }));
  }

  @Get("shade-check")
  @Perm("sales.read")
  async shadeCheck(@Query(new ZodPipe(z.object({ siteId: z.string().min(1), productId: z.string().min(1), batchId: z.string().min(1) }))) q: { siteId: string; productId: string; batchId: string }) {
    const batch = await this.prisma.batch.findUnique({ where: { id: q.batchId } });
    if (!batch) throw new BadRequestException("Batch not found");
    const earlierShades = await otherShadesAtSite(this.prisma, q.siteId, q.productId, batch.shadeCode);
    return {
      mismatch: earlierShades.length > 0,
      shade: batch.shadeCode,
      earlierShades,
      message: earlierShades.length ? `This site earlier received shade ${earlierShades.join(", ")}; you picked ${batch.shadeCode}` : null,
    };
  }

  @Get("price")
  @Perm("sales.read")
  async price(@Query(new ZodPipe(z.object({ productId: z.string().min(1), partyId: z.string().optional() }))) q: { productId: string; partyId?: string }) {
    const p = q.partyId ? await this.prisma.party.findUnique({ where: { id: q.partyId }, select: { segment: true } }) : null;
    return priceFor(this.prisma, q.productId, p?.segment ?? "RETAIL");
  }
}
