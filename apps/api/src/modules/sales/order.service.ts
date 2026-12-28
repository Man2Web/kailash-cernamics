import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { ListQuery, OrderRoute, OrderStage, Paged, SalesOrderDispatchInput, SalesOrderHoldInput, SalesOrderInput } from "@gc/shared";
import { z } from "zod";
import { salesSplitSchema } from "@gc/shared";
import { PrismaService, Tx } from "../../prisma/prisma.service";
import { AuditService } from "../../core/audit.service";
import { NumberingService } from "../../core/numbering.service";
import { LedgerService } from "../../core/ledger.service";
import { activeDispatch, orderDelivery, waitingDelivery } from "../../core/goods-out";
import { ctx, stampCreate, stampUpdate } from "../../common/context";
import { loadProducts, lockOrder, normaliseQty, pickBatch, productInclude, resolvePlace } from "./sales.common";
import { productUnitSelect, qtyText } from "../inventory/stock-helpers";

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
/** Calendar day number in India time, so hold days count whole days whatever the time of the order. */
const istDay = (d: Date) => Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS);

export interface SoldDetailsQuery extends ListQuery {
  hold?: "OVERDUE" | "ON_HOLD" | "NO_HOLD";
  brandId?: string;
  phone?: string;
  name?: string;
  location?: string;
  item?: string;
}

/** Sold details "any to any" filters: mobile, customer name, location and item, each narrowing the list. */
function soldFilters(q: SoldDetailsQuery): Prisma.SalesOrderLineWhereInput[] {
  const like = (v: string) => ({ contains: v, mode: "insensitive" as const });
  const and: Prisma.SalesOrderLineWhereInput[] = [];
  if (q.phone) and.push({ order: { party: { phone: like(q.phone.replace(/\D/g, "") || q.phone) } } });
  if (q.name) and.push({ order: { party: { name: like(q.name) } } });
  if (q.location) {
    const v = like(q.location);
    and.push({ OR: [{ order: { party: { city: v } } }, { order: { party: { billingAddress: v } } }, { order: { party: { shippingAddress: v } } }, { order: { site: { name: v } } }, { order: { site: { address: v } } }] });
  }
  if (q.item) and.push({ product: { OR: [{ name: like(q.item) }, { sku: like(q.item) }] } });
  return and;
}

export const orderInclude = {
  party: true,
  site: true,
  branch: { include: { company: true } },
  lines: {
    where: { deletedAt: null },
    orderBy: { sortOrder: "asc" as const },
    include: { product: { include: productInclude }, batch: true },
  },
};

type OrderIn = Omit<SalesOrderInput, "route">;

/** Pieces of each order line that are on a delivery the godown has not sent yet. */
async function waitingByLine(db: Tx | PrismaService, orderIds: string[]): Promise<Map<string, number>> {
  const rows = await db.challanLine.groupBy({
    by: ["orderLineId"],
    where: { deletedAt: null, orderLineId: { not: null }, challan: { ...waitingDelivery, salesOrderId: { in: orderIds } } },
    _sum: { qtyPcs: true },
  });
  return new Map(rows.map((r) => [r.orderLineId!, r._sum.qtyPcs ?? 0]));
}

/** What an order's stage is worked out from; loaded with the order. */
export const stageInclude = {
  challans: { where: { deletedAt: null, status: { not: "CANCELLED" as const } }, select: { status: true, _count: { select: { dispatches: { where: activeDispatch } } } } },
};

export function orderStage(o: { status: string; challans: { status: string; _count: { dispatches: number } }[] }): OrderStage {
  if (o.status === "CANCELLED") return "CANCELLED";
  if (o.status === "PARTIAL") return "PART_DISPATCHED";
  if (o.status === "COMPLETED") {
    const delivered = o.challans.some((c) => c.status === "COMPLETED") && o.challans.every((c) => c.status === "COMPLETED");
    return delivered ? "DELIVERED" : "DISPATCHED";
  }
  if (o.status !== "APPROVED") return "DRAFT";
  return o.challans.some((c) => c._count.dispatches === 0) ? "TO_DISPATCH" : "RESERVED";
}

/** The same stages as a list filter. */
export function stageWhere(stage: OrderStage): Prisma.SalesOrderWhereInput {
  switch (stage) {
    case "DRAFT":
      return { status: { in: ["DRAFT", "PENDING_APPROVAL"] } };
    case "RESERVED":
      return { status: "APPROVED", challans: { none: waitingDelivery } };
    case "TO_DISPATCH":
      return { status: "APPROVED", challans: { some: waitingDelivery } };
    case "PART_DISPATCHED":
      return { status: "PARTIAL" };
    case "DELIVERED":
      return { status: "COMPLETED", challans: { some: { deletedAt: null, status: "COMPLETED" }, none: { deletedAt: null, status: { notIn: ["COMPLETED", "CANCELLED"] } } } };
    case "DISPATCHED":
      return { status: "COMPLETED", OR: [{ challans: { none: { deletedAt: null, status: "COMPLETED" } } }, { challans: { some: { deletedAt: null, status: { notIn: ["COMPLETED", "CANCELLED"] } } } }] };
    case "CANCELLED":
      return { status: "CANCELLED" };
  }
}

/**
 * Sales orders. They carry no amounts (prices stay on the quotation), so nothing needs approval. An order goes one of
 * two ways: RESERVE holds each line for the customer from ONE batch (RESERVED ledger rows); DISPATCH does the same and
 * puts the goods on a delivery for the godown. A reserved order, or part of it, can go to dispatch later. Stock leaves
 * when the godown sends the delivery (DispatchService).
 */
@Injectable()
export class OrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
  ) {}

  async get(id: string, branchId?: string) {
    const o = await this.prisma.salesOrder.findFirst({ where: { id, deletedAt: null, ...(branchId ? { branchId } : {}) }, include: { ...orderInclude, ...stageInclude } });
    if (!o) throw new NotFoundException("Sales order not found");
    const [deliveries, invoices, waiting] = await Promise.all([
      this.prisma.deliveryChallan.findMany({
        where: { ...orderDelivery, salesOrderId: id },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          number: true,
          date: true,
          status: true,
          lines: { where: { deletedAt: null }, select: { orderLineId: true, qtyPcs: true } },
          dispatches: { where: activeDispatch, select: { dispatchedAt: true, deliveredAt: true, driverName: true, vehicle: { select: { number: true } } }, orderBy: { dispatchedAt: "desc" } },
        },
      }),
      this.prisma.invoice.findMany({ where: { salesOrderId: id, deletedAt: null }, select: { id: true, number: true, status: true, date: true } }),
      waitingByLine(this.prisma, [id]),
    ]);
    const { challans, ...order } = o;
    return {
      ...order,
      stage: orderStage({ status: o.status, challans }),
      lines: o.lines.map((l) => ({ ...l, waitingPcs: waiting.get(l.id) ?? 0, reservedPcs: l.qtyPcs - l.outPcs - (waiting.get(l.id) ?? 0) })),
      deliveries,
      invoices,
    };
  }

  async create(branchId: string, input: SalesOrderInput) {
    const id = await this.prisma.tx(async (tx) => {
      const order = await this.createInTx(tx, branchId, input);
      await this.routeInTx(tx, order.id, input.route);
      return order.id;
    });
    return this.get(id, branchId);
  }

  async createInTx(tx: Tx, branchId: string, input: OrderIn) {
    const date = input.date ?? new Date();
    const number = await this.numbering.next(tx, branchId, "SALES_ORDER", date);
    // the sale belongs to whoever made the quotation, else whoever takes the order
    const quote = input.quotationId ? await tx.quotation.findUnique({ where: { id: input.quotationId }, select: { salespersonId: true } }) : null;
    const salespersonId = quote?.salespersonId ?? ctx().user?.id ?? null;
    const order = await tx.salesOrder.create({ data: { branchId, number, date, partyId: input.partyId, placeOfSupply: "33", salespersonId, ...stampCreate() } });
    await this.write(tx, branchId, order.id, input);
    const after = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    await this.audit.log({ entity: "sales_order", entityId: order.id, action: "create", after }, tx);
    return after;
  }

  async update(id: string, branchId: string, input: SalesOrderInput) {
    await this.prisma.tx(async (tx) => {
      await this.lock(tx, id, branchId);
      const before = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: orderInclude });
      if (before.status !== "DRAFT") throw new BadRequestException("This order is already reserved or sent to dispatch, so it can't be edited. Cancel it and make a new one.");
      await this.write(tx, branchId, id, input);
      const after = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: orderInclude });
      await this.audit.log({ entity: "sales_order", entityId: id, action: "update", before, after }, tx);
      await this.routeInTx(tx, id, input.route);
    });
    return this.get(id, branchId);
  }

  private async write(tx: Tx, branchId: string, id: string, input: OrderIn) {
    const place = await resolvePlace(tx, branchId, input.partyId, input.placeOfSupply);
    const products = await loadProducts(tx, input.lines.map((l) => l.productId));
    await tx.salesOrderLine.deleteMany({ where: { orderId: id } });
    const none = 0n;
    await tx.salesOrder.update({
      where: { id },
      data: {
        partyId: input.partyId,
        siteId: input.siteId ?? null,
        ...(input.quotationId !== undefined ? { quotationId: input.quotationId } : {}),
        influencerId: input.influencerId ?? null,
        date: input.date ?? undefined,
        deliveryDate: input.deliveryDate ?? null,
        placeOfSupply: place.placeOfSupply,
        notes: input.notes ?? null,
        customerHoldNote: input.customerHoldNote || null,
        customerHoldDays: input.customerHoldDays ?? null,
        // an older draft may still hold amounts
        transportPaise: none,
        loadingPaise: none,
        subtotalPaise: none,
        discountPaise: none,
        taxablePaise: none,
        cgstPaise: none,
        sgstPaise: none,
        igstPaise: none,
        roundOffPaise: none,
        totalPaise: none,
        ...stampUpdate(),
      },
    });
    for (const [i, l] of input.lines.entries()) {
      const p = products.get(l.productId)!;
      await tx.salesOrderLine.create({
        data: {
          orderId: id,
          productId: p.id,
          batchId: l.batchId ?? null,
          godownId: l.godownId ?? null,
          qtyPcs: normaliseQty(p, l.qtyPcs),
          ratePaise: none,
          gstRate: p.gstRate,
          deliveryDate: input.deliveryDate ?? null,
          sortOrder: i,
          ...stampCreate(),
        },
      });
    }
  }

  /** Record what the customer asked (e.g. hold until the site is ready) and for how many days. */
  async setCustomerHold(id: string, branchId: string, input: SalesOrderHoldInput) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.salesOrder.findFirst({ where: { id, branchId, deletedAt: null } });
      if (!before) throw new NotFoundException("Sales order not found");
      if (before.status === "CANCELLED" || before.status === "COMPLETED") throw new BadRequestException("This order is closed; its hold cannot be changed");
      const after = await tx.salesOrder.update({
        where: { id },
        data: { customerHoldNote: input.customerHoldNote || null, customerHoldDays: input.customerHoldDays ?? null, ...stampUpdate() },
      });
      await this.audit.log(
        {
          entity: "sales_order",
          entityId: id,
          action: "customer_hold",
          before: { customerHoldNote: before.customerHoldNote, customerHoldDays: before.customerHoldDays },
          after: { customerHoldNote: after.customerHoldNote, customerHoldDays: after.customerHoldDays },
        },
        tx,
      );
      return after;
    });
  }

  /**
   * Sold details: goods reserved for customers that are not sent to dispatch yet, with the customer's hold note and how
   * many days are left. Overdue holds first, then the oldest sales. No prices.
   */
  async soldDetails(branchId: string, q: SoldDetailsQuery): Promise<Paged<unknown>> {
    const like = q.q ? { contains: q.q, mode: "insensitive" as const } : null;
    const lines = await this.prisma.salesOrderLine.findMany({
      where: {
        deletedAt: null,
        qtyPcs: { gt: this.prisma.salesOrderLine.fields.outPcs },
        order: { branchId, deletedAt: null, status: { in: ["APPROVED", "PARTIAL"] } },
        ...(q.brandId ? { product: { brandId: q.brandId } } : {}),
        ...(like
          ? {
              OR: [
                { order: { number: like } },
                { order: { party: { name: like } } },
                { order: { party: { phone: like } } },
                { order: { customerHoldNote: like } },
                { order: { party: { city: like } } },
                { order: { party: { billingAddress: like } } },
                { order: { party: { shippingAddress: like } } },
                { order: { site: { name: like } } },
                { order: { site: { address: like } } },
                { product: { name: like } },
                { product: { sku: like } },
              ],
            }
          : {}),
        AND: soldFilters(q),
      },
      include: {
        order: { select: { id: true, number: true, date: true, customerHoldNote: true, customerHoldDays: true, party: { select: { id: true, name: true, phone: true } } } },
        product: { select: productUnitSelect },
        batch: { select: { batchNo: true, shadeCode: true } },
      },
    });
    const godowns = await this.prisma.godown.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.godownId).filter(Boolean) as string[])] } }, select: { id: true, name: true } });
    const waiting = await waitingByLine(this.prisma, [...new Set(lines.map((l) => l.orderId))]);
    const today = istDay(new Date());
    const rows = lines.flatMap((l) => {
      const reservedPcs = l.qtyPcs - l.outPcs - (waiting.get(l.id) ?? 0);
      if (reservedPcs <= 0) return [];
      const days = l.order.customerHoldDays;
      const untilDay = days ? istDay(l.order.date) + days : null;
      const daysLeft = untilDay === null ? null : untilDay - today;
      return {
        id: l.id,
        orderId: l.order.id,
        orderNo: l.order.number,
        date: l.order.date,
        customer: l.order.party,
        product: { id: l.product.id, sku: l.product.sku, name: l.product.name, brand: l.product.brand?.name ?? null },
        batch: l.batch ? { batchNo: l.batch.batchNo, shadeCode: l.batch.shadeCode } : null,
        godown: godowns.find((g) => g.id === l.godownId)?.name ?? null,
        /** for the "send to dispatch" quantity box */
        unit: { uomType: l.product.uomType, pcsPerBox: l.product.pcsPerBox, sqftPerBox: l.product.sqftPerBox },
        reservedPcs,
        reservedText: qtyText(reservedPcs, l.product),
        holdNote: l.order.customerHoldNote,
        holdDays: days,
        holdUntil: untilDay === null ? null : new Date(untilDay * DAY_MS - IST_OFFSET_MS),
        daysLeft,
        holdStatus: daysLeft === null ? "NO_HOLD" : daysLeft < 0 ? "OVERDUE" : "ON_HOLD",
      };
    });
    const filtered = q.hold ? rows.filter((r) => r.holdStatus === q.hold) : rows;
    const rank = (r: (typeof rows)[number]) => (r.holdStatus === "OVERDUE" ? 0 : r.holdStatus === "ON_HOLD" ? 1 : 2);
    filtered.sort((a, b) => rank(a) - rank(b) || (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || a.date.getTime() - b.date.getTime() || a.orderNo.localeCompare(b.orderNo));
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    return { items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize };
  }

  /** Hold the order's stock for the customer. */
  async reserveOrder(id: string, branchId: string) {
    await this.prisma.tx(async (tx) => {
      await this.lock(tx, id, branchId);
      await this.routeInTx(tx, id, "RESERVE");
    });
    return this.get(id, branchId);
  }

  /** Put a draft or reserved order, or part of it, on the godown's dispatch list. */
  async sendToDispatch(id: string, branchId: string, input: SalesOrderDispatchInput) {
    await this.prisma.tx(async (tx) => {
      const order = await this.lock(tx, id, branchId);
      if (order.status === "DRAFT") await this.reserveInTx(tx, id);
      await this.deliveryInTx(tx, id, input);
    });
    return this.get(id, branchId);
  }

  /** One change to an order at a time, so two people can't send the same goods twice. */
  private async lock(tx: Tx, id: string, branchId: string) {
    await lockOrder(tx, id);
    const order = await tx.salesOrder.findFirst({ where: { id, branchId, deletedAt: null } });
    if (!order) throw new NotFoundException("Sales order not found");
    return order;
  }

  private async routeInTx(tx: Tx, id: string, route: OrderRoute) {
    if (route === "DRAFT") return;
    await this.reserveInTx(tx, id);
    if (route === "DISPATCH") await this.deliveryInTx(tx, id, {});
  }

  private async reserveInTx(tx: Tx, id: string) {
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id } });
    if (order.status !== "DRAFT") throw new BadRequestException(order.status === "CANCELLED" ? "This order is cancelled" : "This order is already reserved");
    await this.reserve(tx, id);
    await tx.salesOrder.update({ where: { id }, data: { status: "APPROVED", ...stampUpdate() } });
    await this.audit.log({ entity: "sales_order", entityId: id, action: "reserve" }, tx);
  }

  /** A delivery for reserved goods. The stock stays reserved until the godown sends it. */
  private async deliveryInTx(tx: Tx, id: string, input: SalesOrderDispatchInput) {
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { lines: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" }, include: { product: { select: { sku: true } } } } } });
    if (order.status === "CANCELLED") throw new BadRequestException("This order is cancelled");
    const waiting = await waitingByLine(tx, [id]);
    const left = (l: (typeof order.lines)[number]) => l.qtyPcs - l.outPcs - (waiting.get(l.id) ?? 0);
    const wanted = input.lines?.length
      ? input.lines.map((w) => {
          const line = order.lines.find((l) => l.id === w.orderLineId);
          if (!line) throw new BadRequestException("Line is not on this order");
          return { line, qty: w.qtyPcs };
        })
      : order.lines.map((line) => ({ line, qty: left(line) })).filter((w) => w.qty > 0);
    if (!wanted.length) throw new BadRequestException("Everything on this order is already sent to dispatch");
    if (new Set(wanted.map((w) => w.line.id)).size !== wanted.length) throw new BadRequestException("A line is listed twice");
    for (const w of wanted) if (w.qty > left(w.line)) throw new BadRequestException(`Only ${left(w.line)} pcs of ${w.line.product.sku} are still reserved on this order`);
    const date = input.date ?? new Date();
    const challan = await tx.deliveryChallan.create({
      data: {
        branchId: order.branchId,
        number: await this.numbering.next(tx, order.branchId, "CHALLAN", date),
        date,
        salesOrderId: id,
        partyId: order.partyId,
        siteId: order.siteId,
        notes: input.notes ?? null,
        status: "POSTED",
        ...stampCreate(),
        lines: { create: wanted.map((w) => ({ orderLineId: w.line.id, productId: w.line.productId, batchId: w.line.batchId, godownId: w.line.godownId, qtyPcs: w.qty, ...stampCreate() })) },
      },
      include: { lines: true },
    });
    await this.audit.log({ entity: "delivery_challan", entityId: challan.id, action: "create", after: challan }, tx);
    return challan;
  }

  /** Reserve every line from one batch. */
  private async reserve(tx: Tx, id: string) {
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { lines: { where: { deletedAt: null }, include: { product: true } } } });
    for (const line of order.lines) {
      const qty = line.qtyPcs - line.outPcs;
      if (qty <= 0) continue;
      const pick = await pickBatch(tx, this.ledger, line.product, qty, order.branchId, { batchId: line.batchId, godownId: line.godownId }, line.id);
      await tx.salesOrderLine.update({ where: { id: line.id }, data: { batchId: pick.batchId, godownId: pick.godownId } });
      await this.ledger.post(tx, [
        {
          branchId: order.branchId,
          productId: line.productId,
          batchId: pick.batchId,
          godownId: pick.godownId,
          qtyPcs: qty,
          stockType: "RESERVED",
          refType: "SALES_ORDER",
          refId: order.id,
          refLineId: line.id,
          note: `Reserved for ${order.number}`,
        },
      ]);
    }
  }

  /** Release what is still reserved (qty − sent) for the given lines. */
  async release(tx: Tx, orderId: string, refType = "SALES_ORDER_RELEASE") {
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, include: { lines: { where: { deletedAt: null } } } });
    if (!["APPROVED", "PARTIAL"].includes(order.status)) return;
    for (const line of order.lines) {
      const qty = line.qtyPcs - line.outPcs;
      if (qty <= 0 || !line.batchId || !line.godownId) continue;
      await this.ledger.post(tx, [
        { branchId: order.branchId, productId: line.productId, batchId: line.batchId, godownId: line.godownId, qtyPcs: -qty, stockType: "RESERVED", refType, refId: order.id, refLineId: line.id },
      ]);
    }
  }

  /** Split a line across batches (shortage in one shade). Re-reserves when the order is already reserved. */
  async split(id: string, lineId: string, branchId: string, body: z.infer<typeof salesSplitSchema>) {
    await this.prisma.tx(async (tx) => {
      await this.lock(tx, id, branchId);
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { lines: { where: { deletedAt: null } } } });
      if (!["DRAFT", "APPROVED"].includes(order.status)) throw new BadRequestException("This order can no longer be changed");
      const line = order.lines.find((l) => l.id === lineId);
      if (!line) throw new NotFoundException("Line not found");
      if (line.outPcs > 0 || (await waitingByLine(tx, [id])).has(lineId)) throw new BadRequestException("Part of this line is already sent to dispatch");
      const total = body.parts.reduce((a, p) => a + p.qtyPcs, 0);
      if (total !== line.qtyPcs) throw new BadRequestException(`Split quantities must add up to ${line.qtyPcs} pcs`);
      const reserved = order.status === "APPROVED";
      if (reserved && line.batchId && line.godownId) {
        await this.ledger.post(tx, [
          { branchId: order.branchId, productId: line.productId, batchId: line.batchId, godownId: line.godownId, qtyPcs: -line.qtyPcs, stockType: "RESERVED", refType: "SALES_ORDER_SPLIT", refId: order.id, refLineId: line.id },
        ]);
      }
      const product = await tx.product.findUniqueOrThrow({ where: { id: line.productId } });
      await tx.salesOrderLine.update({ where: { id: line.id }, data: { deletedAt: new Date(), ...stampUpdate() } });
      for (const part of body.parts) {
        const pick = reserved ? await pickBatch(tx, this.ledger, product, part.qtyPcs, order.branchId, { batchId: part.batchId, godownId: part.godownId }) : { batchId: part.batchId, godownId: part.godownId ?? null };
        const created = await tx.salesOrderLine.create({
          data: {
            orderId: order.id,
            productId: line.productId,
            batchId: pick.batchId,
            godownId: pick.godownId,
            qtyPcs: part.qtyPcs,
            ratePaise: 0n,
            gstRate: line.gstRate,
            deliveryDate: line.deliveryDate,
            sortOrder: line.sortOrder,
            ...stampCreate(),
          },
        });
        if (reserved) {
          await this.ledger.post(tx, [
            { branchId: order.branchId, productId: line.productId, batchId: pick.batchId, godownId: pick.godownId!, qtyPcs: part.qtyPcs, stockType: "RESERVED", refType: "SALES_ORDER", refId: order.id, refLineId: created.id },
          ]);
        }
      }
      await this.audit.log({ entity: "sales_order", entityId: id, action: "split_line", before: line, after: body }, tx);
    });
    return this.get(id, branchId);
  }

  /** Cancel what has not left yet: deliveries still waiting go off the dispatch list and the reserved stock is free again. */
  async cancel(id: string, branchId: string, reason: string) {
    await this.prisma.tx(async (tx) => {
      const before = await this.lock(tx, id, branchId);
      if (before.status === "COMPLETED") throw new BadRequestException("Everything on this order has already been sent. Record a return instead.");
      if (before.status === "CANCELLED") throw new BadRequestException("Order is already cancelled");
      const waiting = await tx.deliveryChallan.findMany({ where: { ...waitingDelivery, salesOrderId: id } });
      for (const c of waiting) {
        const after = await tx.deliveryChallan.update({ where: { id: c.id }, data: { status: "CANCELLED", ...stampUpdate() } });
        await this.audit.log({ entity: "delivery_challan", entityId: c.id, action: "cancel", before: c, after }, tx);
      }
      await this.release(tx, id);
      const after = await tx.salesOrder.update({ where: { id }, data: { status: "CANCELLED", holdReason: reason, ...stampUpdate() } });
      await this.audit.log({ entity: "sales_order", entityId: id, action: "cancel", before, after }, tx);
    });
    return this.get(id, branchId);
  }

  /** After goods leave or come back: COMPLETED when everything has left, PARTIAL when some has, else reserved. */
  async refreshStatus(tx: Tx, orderId: string) {
    const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, include: { lines: { where: { deletedAt: null } } } });
    if (o.status === "CANCELLED") return;
    const out = o.lines.reduce((a, l) => a + l.outPcs, 0);
    const status = o.lines.every((l) => l.outPcs >= l.qtyPcs) ? "COMPLETED" : out > 0 ? "PARTIAL" : "APPROVED";
    if (status !== o.status) await tx.salesOrder.update({ where: { id: orderId }, data: { status } });
  }
}
