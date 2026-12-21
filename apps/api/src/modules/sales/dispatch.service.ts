import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { DISPATCH_STATES, salesChallanSchema, salesDeliverSchema, salesDispatchSchema, toDateInput, weightKg, type DispatchState, type ListQuery, type Paged } from "@gc/shared";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../core/audit.service";
import { NumberingService } from "../../core/numbering.service";
import { stampCreate, stampUpdate } from "../../common/context";
import { productInclude } from "./sales.common";
import { productUnitSelect, qtyText } from "../inventory/stock-helpers";

export interface DispatchDetailsQuery extends ListQuery {
  state?: DispatchState;
  /** invoices of the last N days */
  period?: string;
}

/** Boxes for a quantity in pieces; sanitary/unit items count one unit as one box. */
function boxesOf(qtyPcs: number, p: { uomType: string; pcsPerBox: number | null }) {
  const per = p.uomType === "PIECE_BOX_AREA" && p.pcsPerBox ? p.pcsPerBox : 1;
  return Math.round((qtyPcs / per) * 100) / 100;
}

export const challanInclude = {
  party: true,
  invoice: { select: { id: true, number: true, siteId: true, date: true } },
  lines: { where: { deletedAt: null }, include: { product: { include: productInclude }, batch: true } },
  dispatches: { where: { deletedAt: null }, orderBy: { dispatchedAt: "desc" as const }, include: { vehicle: true } },
};

/**
 * Delivery challans are raised against posted invoices (stock already left through the invoice), so
 * challans and dispatches don't move stock; they record what went on which vehicle and the proof of
 * delivery.
 */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
  ) {}

  /**
   * Dispatch details: every item sold on a posted invoice, with how much of it is on a challan, sent on a
   * vehicle and delivered. Challan lines are matched to the invoice line by product (and batch when both
   * have one). Newest invoices first. No prices.
   */
  async dispatchDetails(branchId: string, q: DispatchDetailsQuery): Promise<Paged<unknown>> {
    const like = q.q ? { contains: q.q, mode: "insensitive" as const } : null;
    const days = Number(q.period);
    const since = days > 0 ? new Date(Date.now() - days * 86_400_000) : null;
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
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    // A state filter is worked out per line, so it needs every matching line; otherwise page in the database.
    const [lines, total] = q.state
      ? [await this.prisma.invoiceLine.findMany(args), 0]
      : await Promise.all([this.prisma.invoiceLine.findMany({ ...args, skip: (page - 1) * pageSize, take: pageSize }), this.prisma.invoiceLine.count({ where })]);

    const challans = await this.prisma.deliveryChallan.findMany({
      where: { invoiceId: { in: [...new Set(lines.map((l) => l.invoiceId))] }, deletedAt: null, status: { not: "CANCELLED" } },
      include: {
        lines: { where: { deletedAt: null } },
        dispatches: { where: { deletedAt: null, status: { not: "CANCELLED" } }, include: { vehicle: { select: { number: true } } }, orderBy: { dispatchedAt: "desc" } },
      },
      orderBy: { date: "asc" },
    });

    const rows = lines.map((l) => {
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
        invoiceId: l.invoice.id,
        invoiceNo: l.invoice.number,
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
    if (!q.state) return { items: rows, total, page, pageSize };
    const filtered = rows.filter((r) => r.state === q.state);
    return { items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize };
  }

  /**
   * Dispatch summary for a period: how many items and boxes are in each dispatch state, boxes sent per day
   * (by dispatch date) with the vehicles used, and the customers still waiting for goods.
   */
  async dispatchSummary(branchId: string, q: { period?: string }) {
    const period = q.period ?? "30";
    const all = (await this.dispatchDetails(branchId, { period: period as DispatchDetailsQuery["period"], page: 1, pageSize: 100_000 } as DispatchDetailsQuery)).items as {
      state: DispatchState;
      boxes: number;
      dispatchedBoxes: number;
      customer: { name: string; phone: string | null };
      invoiceId: string;
      dispatchedAt: Date | null;
      vehicle: string | null;
    }[];
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const byState = DISPATCH_STATES.map((state) => {
      const rows = all.filter((r) => r.state === state);
      return { state, items: rows.length, boxes: r2(rows.reduce((a, r) => a + r.boxes, 0)) };
    });
    const pendingStates: DispatchState[] = ["NOT_DISPATCHED", "READY", "PART_DISPATCHED"];
    const waiting = new Map<string, { customer: string; phone: string | null; invoices: Set<string>; boxes: number }>();
    for (const r of all.filter((x) => pendingStates.includes(x.state))) {
      const k = `${r.customer.name}|${r.customer.phone ?? ""}`;
      const w = waiting.get(k) ?? { customer: r.customer.name, phone: r.customer.phone, invoices: new Set(), boxes: 0 };
      w.invoices.add(r.invoiceId);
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
        .map((w) => ({ customer: w.customer, phone: w.phone, invoices: w.invoices.size, boxes: r2(w.boxes) }))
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
    return { ...c, site, lineWeights, totalWeightKg };
  }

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

  async dispatch(challanId: string, branchId: string, input: z.infer<typeof salesDispatchSchema>) {
    return this.prisma.tx(async (tx) => {
      const c = await tx.deliveryChallan.findFirst({ where: { id: challanId, branchId, deletedAt: null } });
      if (!c) throw new NotFoundException("Challan not found");
      if (c.status === "CANCELLED") throw new BadRequestException("Challan is cancelled");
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
          loadingPaise: BigInt(input.loadingPaise),
          unloadingPaise: BigInt(input.unloadingPaise),
          notes: input.notes ?? null,
          ...stampCreate(),
        },
        include: { vehicle: true },
      });
      await this.audit.log({ entity: "dispatch", entityId: d.id, action: "create", after: d }, tx);
      return d;
    });
  }

  async deliver(dispatchId: string, branchId: string, input: z.infer<typeof salesDeliverSchema>) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.dispatch.findFirst({ where: { id: dispatchId, branchId, deletedAt: null } });
      if (!before) throw new NotFoundException("Dispatch not found");
      const after = await tx.dispatch.update({
        where: { id: dispatchId },
        data: { deliveredAt: input.deliveredAt ?? new Date(), podPhoto: input.podPhoto ?? before.podPhoto, status: "COMPLETED", ...stampUpdate() },
      });
      if (before.challanId) await tx.deliveryChallan.update({ where: { id: before.challanId }, data: { status: "COMPLETED", ...stampUpdate() } });
      await this.audit.log({ entity: "dispatch", entityId: dispatchId, action: "deliver", before, after }, tx);
      return after;
    });
  }

  async cancel(id: string, branchId: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.deliveryChallan.findFirst({ where: { id, branchId, deletedAt: null } });
      if (!before) throw new NotFoundException("Challan not found");
      if (before.status === "COMPLETED") throw new BadRequestException("Delivered challans can't be cancelled");
      const after = await tx.deliveryChallan.update({ where: { id }, data: { status: "CANCELLED", ...stampUpdate() } });
      await this.audit.log({ entity: "delivery_challan", entityId: id, action: "cancel", before, after }, tx);
      return after;
    });
  }
}
