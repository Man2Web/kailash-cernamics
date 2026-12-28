import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { DISPATCH_STATES, salesChallanSchema, salesDeliverSchema, salesDispatchSchema, toDateInput, weightKg, type DispatchState, type ListQuery, type Paged } from "@gc/shared";
import type { Prisma } from "@prisma/client";
import { PrismaService, Tx } from "../../prisma/prisma.service";
import { AuditService } from "../../core/audit.service";
import { NumberingService } from "../../core/numbering.service";
import { LedgerService } from "../../core/ledger.service";
import { activeDispatch, boxesOf, orderDelivery, otherShadesAtSite } from "../../core/goods-out";
import { stampCreate, stampUpdate } from "../../common/context";
import { lockChallan, lockOrder, productInclude } from "./sales.common";
import { OrderService } from "./order.service";
import { productUnitSelect, qtyText } from "../inventory/stock-helpers";

export interface DispatchDetailsQuery extends ListQuery {
  state?: DispatchState;
  /** deliveries (and older invoices) of the last N days */
  period?: string;
}

/** One item on the dispatch list. */
export interface DispatchRow {
  id: string;
  /** what the goods were sold on: a sales order, or an invoice from before orders went straight to dispatch */
  docType: "ORDER" | "INVOICE";
  docId: string;
  docNo: string | null;
  date: Date;
  customer: { name: string; phone: string | null };
  site: string | null;
  product: { id: string; sku: string; name: string };
  batch: { batchNo: string; shadeCode: string } | null;
  qtyPcs: number;
  qtyText: string;
  boxes: number;
  dispatchedBoxes: number;
  dispatchedText: string | null;
  challans: { id: string; number: string }[];
  vehicle: string | null;
  driver: string | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  state: DispatchState;
}

export const challanInclude = {
  party: true,
  salesOrder: { select: { id: true, number: true } },
  invoice: { select: { id: true, number: true, siteId: true, date: true } },
  lines: { where: { deletedAt: null }, include: { product: { include: productInclude }, batch: true } },
  dispatches: { where: { deletedAt: null }, orderBy: { dispatchedAt: "desc" as const }, include: { vehicle: true } },
};

/**
 * Deliveries. An order sent to dispatch makes a delivery whose goods stay reserved until the godown sends it: recording
 * the vehicle takes the stock out and counts it as sent on the order. Goods billed on an older invoice already left the
 * stock with that invoice, so their deliveries only record the vehicle and the proof of delivery.
 */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
    private readonly orders: OrderService,
  ) {}

  /**
   * Dispatch details: every item on a delivery made from an order, newest first, then the items of older invoices with
   * how much of each was sent and delivered. No prices.
   */
  async dispatchDetails(branchId: string, q: DispatchDetailsQuery): Promise<Paged<DispatchRow>> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const skip = (page - 1) * pageSize;
    const orders = await this.orderRows(branchId, q, skip, pageSize);
    const invoices = await this.invoiceRows(branchId, q, Math.max(0, skip - orders.total), pageSize - orders.items.length);
    return { items: [...orders.items, ...invoices.items], total: orders.total + invoices.total, page, pageSize };
  }

  private since(q: DispatchDetailsQuery) {
    const days = Number(q.period);
    return days > 0 ? new Date(Date.now() - days * 86_400_000) : null;
  }

  /** Items on deliveries made from orders. */
  private async orderRows(branchId: string, q: DispatchDetailsQuery, skip: number, take: number): Promise<{ items: DispatchRow[]; total: number }> {
    if (q.state === "NOT_DISPATCHED" || q.state === "PART_DISPATCHED") return { items: [], total: 0 };
    const like = q.q ? { contains: q.q, mode: "insensitive" as const } : null;
    const since = this.since(q);
    const inState: Prisma.DeliveryChallanWhereInput =
      q.state === "READY"
        ? { status: "POSTED", dispatches: { none: activeDispatch } }
        : q.state === "DISPATCHED"
          ? { status: "POSTED", dispatches: { some: activeDispatch } }
          : q.state === "DELIVERED"
            ? { status: "COMPLETED" }
            : {};
    const where: Prisma.ChallanLineWhereInput = {
      deletedAt: null,
      challan: { ...orderDelivery, branchId, ...(since ? { date: { gte: since } } : {}), ...inState },
      ...(like
        ? {
            OR: [
              { challan: { number: like } },
              { challan: { salesOrder: { number: like } } },
              { challan: { party: { name: like } } },
              { challan: { party: { phone: like } } },
              { product: { name: like } },
              { product: { sku: like } },
              // vehicle numbers are stored without spaces ("TN37AB1234"); people type "TN 37 AB"
              { challan: { dispatches: { some: { ...activeDispatch, vehicle: { number: { contains: q.q!.replace(/\s+/g, ""), mode: "insensitive" } } } } } },
            ],
          }
        : {}),
    };
    const [lines, total] = await Promise.all([
      this.prisma.challanLine.findMany({
        where,
        include: {
          challan: {
            select: {
              id: true,
              number: true,
              date: true,
              status: true,
              party: { select: { name: true, phone: true } },
              salesOrder: { select: { id: true, number: true, site: { select: { name: true } } } },
              dispatches: { where: activeDispatch, include: { vehicle: { select: { number: true } } }, orderBy: { dispatchedAt: "desc" }, take: 1 },
            },
          },
          product: { select: productUnitSelect },
          batch: { select: { batchNo: true, shadeCode: true } },
        },
        orderBy: [{ challan: { date: "desc" } }, { challan: { number: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.challanLine.count({ where }),
    ]);
    const items = lines.map((l): DispatchRow => {
      const c = l.challan;
      const sent = c.dispatches[0] ?? null;
      const boxes = boxesOf(l.qtyPcs, l.product);
      const text = qtyText(l.qtyPcs, l.product);
      return {
        id: l.id,
        docType: "ORDER",
        docId: c.salesOrder!.id,
        docNo: c.salesOrder!.number,
        date: c.date,
        customer: c.party,
        site: c.salesOrder!.site?.name ?? null,
        product: { id: l.product.id, sku: l.product.sku, name: l.product.name },
        batch: l.batch,
        qtyPcs: l.qtyPcs,
        qtyText: text,
        boxes,
        dispatchedBoxes: sent ? boxes : 0,
        dispatchedText: sent ? text : null,
        challans: [{ id: c.id, number: c.number }],
        vehicle: sent?.vehicle?.number ?? null,
        driver: sent ? [sent.driverName, sent.driverPhone].filter(Boolean).join(" · ") || null : null,
        dispatchedAt: sent?.dispatchedAt ?? null,
        deliveredAt: sent?.deliveredAt ?? null,
        state: !sent ? "READY" : c.status === "COMPLETED" ? "DELIVERED" : "DISPATCHED",
      };
    });
    return { items, total };
  }

  /** Items of older invoices. Challan lines are matched to the invoice line by product (and batch when both have one). */
  private async invoiceRows(branchId: string, q: DispatchDetailsQuery, skip: number, take: number): Promise<{ items: DispatchRow[]; total: number }> {
    const like = q.q ? { contains: q.q, mode: "insensitive" as const } : null;
    const since = this.since(q);
    const where: Prisma.InvoiceLineWhereInput = {
      deletedAt: null,
      invoice: { branchId, deletedAt: null, status: "POSTED", ...(since ? { date: { gte: since } } : {}) },
      ...(like
        ? {
            OR: [
              { invoice: { number: like } },
              { invoice: { party: { name: like } } },
              { invoice: { party: { phone: like } } },
              { product: { name: like } },
              { product: { sku: like } },
              { invoice: { deliveryChallans: { some: { number: like } } } },
              // vehicle numbers are stored without spaces ("TN37AB1234"); people type "TN 37 AB"
              { invoice: { deliveryChallans: { some: { dispatches: { some: { vehicle: { number: { contains: q.q!.replace(/\s+/g, ""), mode: "insensitive" as const } } } } } } } },
            ],
          }
        : {}),
    };
    const args = {
      where,
      include: {
        invoice: { select: { id: true, number: true, date: true, party: { select: { name: true, phone: true } }, site: { select: { name: true } } } },
        product: { select: productUnitSelect },
        batch: { select: { batchNo: true, shadeCode: true } },
      },
      orderBy: [{ invoice: { date: "desc" as const } }, { invoice: { number: "desc" as const } }, { sortOrder: "asc" as const }],
    };
    // A state filter is worked out per line, so it needs every matching line; otherwise page in the database.
    const [lines, total] = q.state
      ? [await this.prisma.invoiceLine.findMany(args), 0]
      : await Promise.all([take > 0 ? this.prisma.invoiceLine.findMany({ ...args, skip, take }) : [], this.prisma.invoiceLine.count({ where })]);

    const challans = await this.prisma.deliveryChallan.findMany({
      where: { invoiceId: { in: [...new Set(lines.map((l) => l.invoiceId))] }, deletedAt: null, status: { not: "CANCELLED" } },
      include: {
        lines: { where: { deletedAt: null } },
        dispatches: { where: { deletedAt: null, status: { not: "CANCELLED" } }, include: { vehicle: { select: { number: true } } }, orderBy: { dispatchedAt: "desc" } },
      },
      orderBy: { date: "asc" },
    });

    const rows = lines.map((l): DispatchRow => {
      let onChallan = 0;
      let dispatched = 0;
      let delivered = 0;
      const challanRefs: { id: string; number: string }[] = [];
      let last: (typeof challans)[number]["dispatches"][number] | null = null;
      for (const c of challans) {
        if (c.invoiceId !== l.invoiceId) continue;
        const qty = c.lines.filter((cl) => cl.productId === l.productId && (!l.batchId || !cl.batchId || cl.batchId === l.batchId)).reduce((a, cl) => a + cl.qtyPcs, 0);
        if (!qty) continue;
        onChallan += qty;
        challanRefs.push({ id: c.id, number: c.number });
        const d = c.dispatches[0];
        if (d) {
          dispatched += qty;
          if (c.status === "COMPLETED" || d.deliveredAt) delivered += qty;
          if (!last || d.dispatchedAt > last.dispatchedAt) last = d;
        }
      }
      const state: DispatchState =
        delivered >= l.qtyPcs ? "DELIVERED" : dispatched >= l.qtyPcs ? "DISPATCHED" : dispatched > 0 ? "PART_DISPATCHED" : onChallan > 0 ? "READY" : "NOT_DISPATCHED";
      return {
        id: l.id,
        docType: "INVOICE",
        docId: l.invoice.id,
        docNo: l.invoice.number,
        date: l.invoice.date,
        customer: l.invoice.party,
        site: l.invoice.site?.name ?? null,
        product: { id: l.product.id, sku: l.product.sku, name: l.product.name },
        batch: l.batch ? { batchNo: l.batch.batchNo, shadeCode: l.batch.shadeCode } : null,
        qtyPcs: l.qtyPcs,
        qtyText: qtyText(l.qtyPcs, l.product),
        boxes: boxesOf(l.qtyPcs, l.product),
        dispatchedBoxes: boxesOf(Math.min(dispatched, l.qtyPcs), l.product),
        dispatchedText: dispatched ? qtyText(Math.min(dispatched, l.qtyPcs), l.product) : null,
        challans: challanRefs,
        vehicle: last?.vehicle?.number ?? null,
        driver: last ? [last.driverName, last.driverPhone].filter(Boolean).join(" · ") || null : null,
        dispatchedAt: last?.dispatchedAt ?? null,
        deliveredAt: last?.deliveredAt ?? null,
        state,
      };
    });
    if (!q.state) return { items: rows, total };
    const filtered = rows.filter((r) => r.state === q.state);
    return { items: filtered.slice(skip, skip + take), total: filtered.length };
  }

  /**
   * Dispatch summary for a period: how many items and boxes are in each dispatch state, boxes sent per day
   * (by dispatch date) with the vehicles used, and the customers still waiting for goods.
   */
  async dispatchSummary(branchId: string, q: { period?: string }) {
    const period = q.period ?? "30";
    const all = (await this.dispatchDetails(branchId, { period, page: 1, pageSize: 100_000 } as DispatchDetailsQuery)).items;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const byState = DISPATCH_STATES.map((state) => {
      const rows = all.filter((r) => r.state === state);
      return { state, items: rows.length, boxes: r2(rows.reduce((a, r) => a + r.boxes, 0)) };
    });
    const pendingStates: DispatchState[] = ["NOT_DISPATCHED", "READY", "PART_DISPATCHED"];
    const waiting = new Map<string, { customer: string; phone: string | null; orders: Set<string>; boxes: number }>();
    for (const r of all.filter((x) => pendingStates.includes(x.state))) {
      const k = `${r.customer.name}|${r.customer.phone ?? ""}`;
      const w = waiting.get(k) ?? { customer: r.customer.name, phone: r.customer.phone, orders: new Set(), boxes: 0 };
      w.orders.add(r.docId);
      w.boxes += r.boxes - r.dispatchedBoxes;
      waiting.set(k, w);
    }
    // boxes sent per day: from the dispatch records themselves (a challan sent once counts on its dispatch day)
    const days = Number(period);
    const since = new Date(Date.now() - days * 86_400_000);
    const dispatches = await this.prisma.dispatch.findMany({
      where: { deletedAt: null, status: { not: "CANCELLED" }, dispatchedAt: { gte: since }, challan: { branchId, deletedAt: null, status: { not: "CANCELLED" } } },
      include: { vehicle: { select: { number: true } }, challan: { select: { id: true, lines: { where: { deletedAt: null }, select: { qtyPcs: true, product: { select: productUnitSelect } } } } } },
    });
    const perDay = new Map<string, { date: string; dispatches: number; boxes: number; delivered: number; vehicles: Set<string> }>();
    for (const d of dispatches) {
      const date = toDateInput(d.dispatchedAt);
      const row = perDay.get(date) ?? { date, dispatches: 0, boxes: 0, delivered: 0, vehicles: new Set() };
      row.dispatches += 1;
      if (d.deliveredAt) row.delivered += 1;
      row.boxes += (d.challan?.lines ?? []).reduce((a, l) => a + boxesOf(l.qtyPcs, l.product), 0);
      if (d.vehicle?.number) row.vehicles.add(d.vehicle.number);
      perDay.set(date, row);
    }
    return {
      period,
      byState,
      totals: { items: all.length, boxes: r2(all.reduce((a, r) => a + r.boxes, 0)), dispatchedBoxes: r2(all.reduce((a, r) => a + r.dispatchedBoxes, 0)) },
      byDay: [...perDay.values()].sort((a, b) => b.date.localeCompare(a.date)).map((d) => ({ ...d, boxes: r2(d.boxes), vehicles: [...d.vehicles] })),
      waiting: [...waiting.values()]
        .map((w) => ({ customer: w.customer, phone: w.phone, orders: w.orders.size, boxes: r2(w.boxes) }))
        .sort((a, b) => b.boxes - a.boxes),
    };
  }

  async get(id: string, branchId?: string) {
    const c = await this.prisma.deliveryChallan.findFirst({ where: { id, deletedAt: null, ...(branchId ? { branchId } : {}) }, include: challanInclude });
    if (!c) throw new NotFoundException("Challan not found");
    const site = c.siteId ? await this.prisma.site.findUnique({ where: { id: c.siteId } }) : null;
    // truck loading weight from box/unit weights
    const products = await this.prisma.product.findMany({
      where: { id: { in: c.lines.map((l) => l.productId) } },
      select: { id: true, uomType: true, pcsPerBox: true, weightPerBoxKg: true },
    });
    const lineWeights = c.lines.map((l) => {
      const p = products.find((x) => x.id === l.productId);
      return { lineId: l.id, weightKg: p ? Math.round(weightKg(l.qtyPcs, p) * 10) / 10 : 0 };
    });
    const totalWeightKg = Math.round(lineWeights.reduce((a, w) => a + w.weightKg, 0) * 10) / 10;
    // a site should keep getting the shade it already has
    const warnings: string[] = [];
    if (c.siteId && !c.invoiceId && c.status === "POSTED") {
      for (const l of c.lines) {
        if (!l.batch || l.product.uomType !== "PIECE_BOX_AREA") continue;
        const earlier = await otherShadesAtSite(this.prisma, c.siteId, l.productId, l.batch.shadeCode, c.id);
        if (earlier.length) warnings.push(`${l.product.sku}: this site earlier received shade ${earlier.join(", ")}; this delivery has shade ${l.batch.shadeCode}`);
      }
    }
    return { ...c, site, lineWeights, totalWeightKg, warnings };
  }

  /** Older invoices that still have goods to deliver, for making their delivery. No amounts. */
  async invoicesToDeliver(branchId: string, q: string | undefined, id?: string) {
    const like = q ? { contains: q, mode: "insensitive" as const } : null;
    const rows = await this.prisma.invoice.findMany({
      where: { ...(id ? { id } : {}), branchId, deletedAt: null, status: "POSTED", ...(like ? { OR: [{ number: like }, { party: { name: like } }, { party: { phone: like } }] } : {}) },
      select: {
        id: true,
        number: true,
        date: true,
        party: { select: { id: true, name: true, phone: true } },
        lines: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" }, select: { id: true, productId: true, batchId: true, qtyPcs: true, product: { select: productUnitSelect }, batch: { select: { batchNo: true, shadeCode: true } } } },
        deliveryChallans: { where: { deletedAt: null, status: { not: "CANCELLED" } }, select: { lines: { where: { deletedAt: null }, select: { productId: true, batchId: true, qtyPcs: true } } } },
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
    });
    return rows
      .map(({ deliveryChallans, lines, ...inv }) => ({
        ...inv,
        lines: lines
          .map((l) => {
            const sent = deliveryChallans.flatMap((c) => c.lines).filter((c) => c.productId === l.productId && c.batchId === l.batchId).reduce((a, c) => a + c.qtyPcs, 0);
            return { id: l.id, product: l.product, batch: l.batch, qtyPcs: l.qtyPcs, leftPcs: Math.max(0, l.qtyPcs - sent) };
          })
          .filter((l) => l.leftPcs > 0),
      }))
      .filter((inv) => inv.lines.length > 0)
      .slice(0, 50);
  }

  /** A delivery for an older invoice. Orders make theirs with OrderService.sendToDispatch. */
  async create(branchId: string, input: z.infer<typeof salesChallanSchema>) {
    return this.prisma.tx(async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id: input.invoiceId, branchId, deletedAt: null }, include: { lines: { where: { deletedAt: null } } } });
      if (!inv) throw new NotFoundException("Invoice not found");
      if (inv.status !== "POSTED") throw new BadRequestException("Challans can only be made for posted invoices");
      const earlier = await tx.challanLine.findMany({ where: { deletedAt: null, challan: { invoiceId: inv.id, deletedAt: null, status: { not: "CANCELLED" } } } });
      const sent = (productId: string, batchId: string | null) =>
        earlier.filter((e) => e.productId === productId && e.batchId === batchId).reduce((a, e) => a + e.qtyPcs, 0);
      const wanted = input.lines?.length
        ? input.lines.map((l) => {
            const il = inv.lines.find((x) => x.id === l.invoiceLineId);
            if (!il) throw new BadRequestException("Line is not on this invoice");
            return { il, qty: l.qtyPcs };
          })
        : inv.lines.map((il) => ({ il, qty: il.qtyPcs - sent(il.productId, il.batchId) })).filter((x) => x.qty > 0);
      if (!wanted.length) throw new BadRequestException("Everything on this invoice is already on a challan");
      for (const w of wanted) {
        if (w.qty > w.il.qtyPcs - sent(w.il.productId, w.il.batchId)) throw new BadRequestException("Challan quantity is more than what is left to deliver");
      }
      const date = input.date ?? new Date();
      const number = await this.numbering.next(tx, branchId, "CHALLAN", date);
      const c = await tx.deliveryChallan.create({
        data: {
          branchId,
          number,
          date,
          invoiceId: inv.id,
          salesOrderId: inv.salesOrderId,
          partyId: inv.partyId,
          siteId: inv.siteId,
          notes: input.notes ?? null,
          status: "POSTED",
          ...stampCreate(),
          lines: { create: wanted.map((w) => ({ productId: w.il.productId, batchId: w.il.batchId, godownId: w.il.godownId, qtyPcs: w.qty, ...stampCreate() })) },
        },
        include: challanInclude,
      });
      await this.audit.log({ entity: "delivery_challan", entityId: c.id, action: "create", after: c }, tx);
      return c;
    });
  }

  /** The delivery, locked together with its order so nothing else can send, cancel or return it meanwhile. */
  private async lock(tx: Tx, id: string, branchId: string) {
    const found = await tx.deliveryChallan.findFirst({ where: { id, branchId, deletedAt: null }, select: { salesOrderId: true } });
    if (!found) throw new NotFoundException("Delivery not found");
    if (found.salesOrderId) await lockOrder(tx, found.salesOrderId);
    await lockChallan(tx, id);
    return tx.deliveryChallan.findUniqueOrThrow({ where: { id }, include: { lines: { where: { deletedAt: null } }, dispatches: { where: activeDispatch } } });
  }

  /** The goods leave on a vehicle. For a delivery made from an order, this is when the stock goes down. */
  async dispatch(challanId: string, branchId: string, input: z.infer<typeof salesDispatchSchema>) {
    return this.prisma.tx(async (tx) => {
      const c = await this.lock(tx, challanId, branchId);
      if (c.status === "CANCELLED") throw new BadRequestException("This delivery is cancelled");
      const fromOrder = !c.invoiceId && c.salesOrderId;
      if (fromOrder && c.dispatches.length) throw new BadRequestException("This delivery is already sent");
      let vehicleId = input.vehicleId ?? null;
      if (!vehicleId && input.vehicleNo) {
        const no = input.vehicleNo.toUpperCase().replace(/\s+/g, "");
        const v = await tx.vehicle.upsert({
          where: { number: no },
          create: { number: no, driverName: input.driverName ?? null, driverPhone: input.driverPhone ?? null, ...stampCreate() },
          update: {},
        });
        vehicleId = v.id;
      }
      const d = await tx.dispatch.create({
        data: {
          branchId,
          challanId,
          invoiceId: c.invoiceId,
          vehicleId,
          driverName: input.driverName ?? null,
          driverPhone: input.driverPhone ?? null,
          notes: input.notes ?? null,
          ...stampCreate(),
        },
        include: { vehicle: true },
      });
      if (fromOrder) {
        for (const l of c.lines) {
          const base = { branchId, productId: l.productId, batchId: l.batchId!, godownId: l.godownId!, qtyPcs: -l.qtyPcs, refType: "CHALLAN", refId: c.id, refLineId: l.id, note: c.number, postedAt: d.dispatchedAt };
          await this.ledger.post(tx, [
            { ...base, stockType: "RESERVED" },
            { ...base, stockType: "SALEABLE" },
          ]);
          await tx.salesOrderLine.update({ where: { id: l.orderLineId! }, data: { outPcs: { increment: l.qtyPcs } } });
        }
        await this.orders.refreshStatus(tx, c.salesOrderId!);
      }
      await this.audit.log({ entity: "dispatch", entityId: d.id, action: "create", after: d }, tx);
      return d;
    });
  }

  async deliver(dispatchId: string, branchId: string, input: z.infer<typeof salesDeliverSchema>) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.dispatch.findFirst({ where: { id: dispatchId, branchId, deletedAt: null } });
      if (!before) throw new NotFoundException("Dispatch not found");
      if (before.challanId) await this.lock(tx, before.challanId, branchId);
      const now = await tx.dispatch.findUniqueOrThrow({ where: { id: dispatchId } });
      if (now.status === "CANCELLED") throw new BadRequestException("This delivery is cancelled");
      const after = await tx.dispatch.update({
        where: { id: dispatchId },
        data: { deliveredAt: input.deliveredAt ?? new Date(), podPhoto: input.podPhoto ?? before.podPhoto, status: "COMPLETED", ...stampUpdate() },
      });
      if (before.challanId) await tx.deliveryChallan.update({ where: { id: before.challanId }, data: { status: "COMPLETED", ...stampUpdate() } });
      await this.audit.log({ entity: "dispatch", entityId: dispatchId, action: "deliver", before, after }, tx);
      return after;
    });
  }

  /**
   * Take a delivery off the list. Goods not sent yet simply stay reserved on the order; if the vehicle was already
   * recorded, the stock comes back to the racks it left from and is reserved again.
   */
  async cancel(id: string, branchId: string) {
    return this.prisma.tx(async (tx) => {
      const before = await this.lock(tx, id, branchId);
      if (before.status === "COMPLETED") throw new BadRequestException("This is already delivered. Record a return instead.");
      if (before.status === "CANCELLED") throw new BadRequestException("This delivery is already cancelled");
      if (!before.invoiceId && before.salesOrderId && before.dispatches.length) {
        if (await tx.salesReturn.count({ where: { challanId: id, deletedAt: null, status: { not: "CANCELLED" } } })) throw new BadRequestException("Goods from this delivery were already returned, so it can't be cancelled");
        const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: before.salesOrderId } });
        // an order cancelled in the meantime no longer holds stock, so its goods come back free to sell
        const left = await tx.stockLedger.findMany({ where: { refType: "CHALLAN", refId: id, ...(order.status === "CANCELLED" ? { stockType: "SALEABLE" } : {}) } });
        await this.ledger.post(
          tx,
          left.map((r) => ({ branchId, productId: r.productId, batchId: r.batchId, godownId: r.godownId, rackId: r.rackId, qtyPcs: -r.qtyPcs, stockType: r.stockType, refType: "CHALLAN_CANCEL", refId: id, refLineId: r.refLineId, note: before.number })),
        );
        for (const l of before.lines) await tx.salesOrderLine.update({ where: { id: l.orderLineId! }, data: { outPcs: { decrement: l.qtyPcs } } });
        await tx.dispatch.updateMany({ where: { challanId: id, ...activeDispatch }, data: { status: "CANCELLED", ...stampUpdate() } });
        await this.orders.refreshStatus(tx, order.id);
      }
      const after = await tx.deliveryChallan.update({ where: { id }, data: { status: "CANCELLED", ...stampUpdate() } });
      await this.audit.log({ entity: "delivery_challan", entityId: id, action: "cancel", before, after }, tx);
      return after;
    });
  }
}
