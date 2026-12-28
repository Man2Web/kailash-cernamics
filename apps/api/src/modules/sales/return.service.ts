import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { SalesReturnInput } from "@gc/shared";
import type { Prisma } from "@prisma/client";
import { PrismaService, Tx } from "../../prisma/prisma.service";
import { AuditService } from "../../core/audit.service";
import { NumberingService } from "../../core/numbering.service";
import { LedgerEntry, LedgerService } from "../../core/ledger.service";
import { activeDispatch, orderDelivery } from "../../core/goods-out";
import { stampCreate } from "../../common/context";
import { type Db, lockChallan, productInclude } from "./sales.common";

export const returnInclude = {
  party: true,
  invoice: { select: { id: true, number: true, date: true } },
  challan: { select: { id: true, number: true, date: true, salesOrder: { select: { id: true, number: true } } } },
  lines: { where: { deletedAt: null }, include: { product: { include: productInclude }, batch: true } },
};

/** What the goods left on: a delivery, or an invoice from before orders went straight to dispatch. */
export interface ReturnSource {
  challanId?: string | null;
  invoiceId?: string | null;
}

const sentDelivery = { ...orderDelivery, dispatches: { some: activeDispatch } };

/**
 * Sales returns put stock back as SALEABLE or DAMAGED (per line, into the batch and godown it left from). They carry no
 * amounts and raise no credit note.
 */
@Injectable()
export class ReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
  ) {}

  async get(id: string, branchId?: string) {
    const r = await this.prisma.salesReturn.findFirst({ where: { id, deletedAt: null, ...(branchId ? { branchId } : {}) }, include: returnInclude });
    if (!r) throw new NotFoundException("Sales return not found");
    return r;
  }

  /** Deliveries that were sent, and older invoices, to pick what the goods came back from. Newest first. */
  async sources(branchId: string, q: string | undefined) {
    const like = q ? { contains: q, mode: "insensitive" as const } : null;
    const party = { select: { id: true, name: true, phone: true } };
    const who = like ? [{ number: like }, { party: { name: like } }, { party: { phone: like } }] : [];
    const [sent, billed] = await Promise.all([
      this.prisma.deliveryChallan.findMany({
        where: { ...sentDelivery, branchId, ...(like ? { OR: [...who, { salesOrder: { number: like } }] } : {}) },
        select: { id: true, number: true, date: true, party, salesOrder: { select: { number: true } } },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 25,
      }),
      this.prisma.invoice.findMany({
        where: { branchId, deletedAt: null, status: "POSTED", ...(like ? { OR: who } : {}) },
        select: { id: true, number: true, date: true, party },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 25,
      }),
    ]);
    return [
      ...sent.map(({ salesOrder, ...c }) => ({ ...c, id: `delivery-${c.id}`, orderNo: salesOrder?.number ?? null })),
      ...billed.map((i) => ({ ...i, id: `invoice-${i.id}`, orderNo: null })),
    ]
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, 25);
  }

  /** One of them ("delivery-…" or "invoice-…") with how much of each line can still come back. */
  async source(branchId: string, key: string) {
    const [, kind, id] = /^(delivery|invoice)-(.+)$/.exec(key) ?? [];
    const ref: ReturnSource = kind === "delivery" ? { challanId: id } : { invoiceId: id };
    const s = await this.load(this.prisma, branchId, ref);
    const already = await this.returnedByLine(this.prisma, ref);
    return { ...s, ...ref, id: key, lines: s.lines.map((l) => ({ ...l, leftPcs: l.qtyPcs - (already.get(l.id) ?? 0) })) };
  }

  private async load(db: Db, branchId: string, ref: ReturnSource) {
    const include = { party: { select: { id: true, name: true, phone: true } }, lines: { where: { deletedAt: null }, include: { product: { include: productInclude }, batch: true } } };
    if (ref.challanId) {
      const c = await db.deliveryChallan.findFirst({ where: { id: ref.challanId, branchId, deletedAt: null }, include: { ...include, dispatches: { where: activeDispatch, select: { id: true } } } });
      if (!c) throw new NotFoundException("Delivery not found");
      if (c.invoiceId) throw new BadRequestException("These goods were billed on an invoice; pick that invoice instead");
      if (c.status === "CANCELLED" || !c.dispatches.length) throw new BadRequestException("This delivery was not sent, so nothing can come back from it");
      return { kind: "DELIVERY" as const, id: c.id, number: c.number, date: c.date, partyId: c.partyId, party: c.party, lines: c.lines };
    }
    const i = await db.invoice.findFirst({ where: { id: ref.invoiceId ?? "", branchId, deletedAt: null }, include });
    if (!i) throw new NotFoundException("Invoice not found");
    if (i.status !== "POSTED") throw new BadRequestException("Returns can only be made against posted invoices");
    return { kind: "INVOICE" as const, id: i.id, number: i.number, date: i.date, partyId: i.partyId, party: i.party, lines: i.lines };
  }

  /** Already returned quantity per line of the delivery or invoice. */
  private async returnedByLine(db: Db, ref: ReturnSource) {
    const rows = await db.salesReturnLine.findMany({
      where: { deletedAt: null, salesReturn: { ...(ref.challanId ? { challanId: ref.challanId } : { invoiceId: ref.invoiceId }), status: "POSTED", deletedAt: null } },
      select: { invoiceLineId: true, challanLineId: true, qtyPcs: true },
    });
    const map = new Map<string, number>();
    for (const r of rows) {
      const line = r.challanLineId ?? r.invoiceLineId;
      if (line) map.set(line, (map.get(line) ?? 0) + r.qtyPcs);
    }
    return map;
  }

  /**
   * Racks a line took its stock from, with how many pieces each can take back: drawn minus what earlier saleable
   * returns on the same line already put back there. In the order they were drawn.
   */
  private async racksToRefill(tx: Tx, refType: "CHALLAN" | "INVOICE", lineId: string, sameLine: Prisma.SalesReturnLineWhereInput, currentReturnId: string) {
    const drawn = await tx.stockLedger.findMany({
      where: { refType, refLineId: lineId, stockType: "SALEABLE", qtyPcs: { lt: 0 }, rackId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { rackId: true, qtyPcs: true },
    });
    if (!drawn.length) return [];
    const earlierLines = await tx.salesReturnLine.findMany({ where: { ...sameLine, deletedAt: null, returnId: { not: currentReturnId } }, select: { id: true } });
    const back = earlierLines.length
      ? await tx.stockLedger.findMany({ where: { refType: "SALES_RETURN", refLineId: { in: earlierLines.map((l) => l.id) }, stockType: "SALEABLE", rackId: { not: null } }, select: { rackId: true, qtyPcs: true } })
      : [];
    const room = new Map<string, number>();
    for (const d of drawn) room.set(d.rackId!, (room.get(d.rackId!) ?? 0) - d.qtyPcs);
    for (const b of back) room.set(b.rackId!, (room.get(b.rackId!) ?? 0) - b.qtyPcs);
    return [...room.entries()].filter(([, n]) => n > 0).map(([rackId, n]) => ({ rackId, room: n }));
  }

  async create(branchId: string, input: SalesReturnInput) {
    const id = await this.prisma.tx(async (tx) => {
      // two returns, or a return and a cancel, on one delivery wait for each other
      if (input.challanId) await lockChallan(tx, input.challanId);
      const from = await this.load(tx, branchId, input);
      const already = await this.returnedByLine(tx, input);
      const ofDelivery = from.kind === "DELIVERY";
      if (new Set(input.lines.map((l) => `${l.lineId}|${l.toStockType}`)).size !== input.lines.length) throw new BadRequestException("A line is listed twice");
      const lines = input.lines.map((l) => {
        const src = from.lines.find((x) => x.id === l.lineId);
        if (!src) throw new BadRequestException(`Line is not on this ${ofDelivery ? "delivery" : "invoice"}`);
        if (!src.batchId || !src.godownId) throw new BadRequestException("This line has no batch");
        const left = src.qtyPcs - (already.get(src.id) ?? 0);
        const asked = input.lines.filter((x) => x.lineId === src.id).reduce((a, x) => a + x.qtyPcs, 0);
        if (asked > left) throw new BadRequestException(`Only ${left} pcs can still be returned on one of the lines`);
        return { l, src };
      });
      const date = input.date ?? new Date();
      const number = await this.numbering.next(tx, branchId, "SALES_RETURN", date);
      const ret = await tx.salesReturn.create({
        data: {
          branchId,
          number,
          date,
          ...(ofDelivery ? { challanId: from.id } : { invoiceId: from.id }),
          partyId: from.partyId,
          reason: input.reason ?? null,
          status: "POSTED",
          ...stampCreate(),
          lines: {
            create: lines.map(({ l, src }) => ({
              ...(ofDelivery ? { challanLineId: src.id } : { invoiceLineId: src.id }),
              productId: src.productId,
              batchId: src.batchId!,
              godownId: src.godownId!,
              qtyPcs: l.qtyPcs,
              toStockType: l.toStockType,
              ...stampCreate(),
            })),
          },
        },
        include: { lines: true },
      });
      // Back to the original stock position: same godown and shade lot as the sale, and for good goods the
      // same rack(s) they were taken from (racks already refilled by earlier returns are skipped).
      const entries: LedgerEntry[] = [];
      for (const rl of ret.lines) {
        const base = { branchId, productId: rl.productId, batchId: rl.batchId, godownId: rl.godownId, stockType: rl.toStockType, refType: "SALES_RETURN", refId: ret.id, refLineId: rl.id, note: number, postedAt: date };
        const racks =
          rl.toStockType !== "SALEABLE"
            ? []
            : rl.challanLineId
              ? await this.racksToRefill(tx, "CHALLAN", rl.challanLineId, { challanLineId: rl.challanLineId }, ret.id)
              : await this.racksToRefill(tx, "INVOICE", rl.invoiceLineId!, { invoiceLineId: rl.invoiceLineId }, ret.id);
        let left = rl.qtyPcs;
        for (const r of racks) {
          if (left <= 0) break;
          const put = Math.min(left, r.room);
          entries.push({ ...base, rackId: r.rackId, qtyPcs: put });
          left -= put;
        }
        if (left > 0) entries.push({ ...base, rackId: null, qtyPcs: left });
      }
      await this.ledger.post(tx, entries);
      await this.audit.log({ entity: "sales_return", entityId: ret.id, action: "create", after: ret }, tx);
      return ret.id;
    });
    return this.get(id, branchId);
  }
}
