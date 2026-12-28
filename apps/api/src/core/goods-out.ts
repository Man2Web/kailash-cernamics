import type { Prisma } from "@prisma/client";
import type { PrismaService, Tx } from "../prisma/prisma.service";

type Db = Tx | PrismaService;

/** Not cancelled: the vehicle really left. */
export const activeDispatch = { deletedAt: null, status: { not: "CANCELLED" as const } };

/** Deliveries made from a sales order. Deliveries of older invoices carry an invoiceId; their stock left with the invoice. */
export const orderDelivery = { deletedAt: null, invoiceId: null, salesOrderId: { not: null }, status: { not: "CANCELLED" as const } };

/** On the dispatch list, not sent yet: the goods are still in the godown and reserved. */
export const waitingDelivery = { ...orderDelivery, status: "POSTED" as const, dispatches: { none: activeDispatch } };

/** Stock movements of sales, cancellations included, so adding them up gives what customers really got. */
export const SALES_REF_TYPES = ["CHALLAN", "CHALLAN_CANCEL", "INVOICE", "INVOICE_CANCEL"];

/** Boxes for a quantity in pieces; sanitary and other unit items count one unit as one box. */
export function boxesOf(qtyPcs: number, p: { uomType: string; pcsPerBox: number | null }) {
  const per = p.uomType === "PIECE_BOX_AREA" && p.pcsPerBox ? p.pcsPerBox : 1;
  return Math.round((qtyPcs / per) * 100) / 100;
}

export interface GoodsOutFilter {
  branchId?: string;
  from?: Date;
  to?: Date;
  partyId?: string;
  siteId?: string;
  productId?: string;
  brandId?: string;
  godownId?: string;
  salespersonId?: string;
}

const productSelect = {
  id: true,
  sku: true,
  name: true,
  uomType: true,
  pcsPerBox: true,
  sqftPerBox: true,
  brandId: true,
  brand: { select: { name: true } },
  category: { select: { name: true } },
  size: { select: { name: true } },
} satisfies Prisma.ProductSelect;
const batchSelect = { id: true, batchNo: true, shadeCode: true, caliber: true, grade: true } satisfies Prisma.BatchSelect;
const siteSelect = { select: { id: true, name: true } };

export interface GoodsOutLine {
  /** goods sold through an order leave on a delivery; before December 2026 they left with an invoice */
  source: "DELIVERY" | "INVOICE";
  docId: string;
  docNo: string | null;
  date: Date;
  branchId: string;
  qtyPcs: number;
  godownId: string | null;
  salespersonId: string | null;
  influencerId: string | null;
  site: { id: string; name: string } | null;
  product: Prisma.ProductGetPayload<{ select: typeof productSelect }>;
  batch: Prisma.BatchGetPayload<{ select: typeof batchSelect }> | null;
}

/**
 * Goods that left the godown for customers, line by line, newest first: what was sent on deliveries, plus what older
 * invoices billed. Every "sold" figure (reports, dashboard, shade history) comes from here, so they always agree.
 */
export async function goodsOut(db: Db, f: GoodsOutFilter): Promise<GoodsOutLine[]> {
  const range = f.from || f.to ? { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } : undefined;
  const line = {
    deletedAt: null,
    ...(f.productId ? { productId: f.productId } : {}),
    ...(f.godownId ? { godownId: f.godownId } : {}),
    ...(f.brandId ? { product: { brandId: f.brandId } } : {}),
  };
  const doc = { ...(f.branchId ? { branchId: f.branchId } : {}), ...(f.partyId ? { partyId: f.partyId } : {}), ...(f.siteId ? { siteId: f.siteId } : {}) };
  // documents without a salesperson count for the user who made them
  const seller = f.salespersonId ? { OR: [{ salespersonId: f.salespersonId }, { salespersonId: null, createdBy: f.salespersonId }] } : null;

  const [sent, billed] = await Promise.all([
    db.challanLine.findMany({
      where: {
        ...line,
        challan: { ...orderDelivery, ...doc, dispatches: { some: { ...activeDispatch, ...(range ? { dispatchedAt: range } : {}) } }, ...(seller ? { salesOrder: seller } : {}) },
      },
      select: {
        qtyPcs: true,
        godownId: true,
        product: { select: productSelect },
        batch: { select: batchSelect },
        challan: {
          select: {
            id: true,
            branchId: true,
            number: true,
            dispatches: { where: activeDispatch, select: { dispatchedAt: true }, orderBy: { dispatchedAt: "asc" }, take: 1 },
            salesOrder: { select: { salespersonId: true, createdBy: true, influencerId: true, site: siteSelect } },
          },
        },
      },
    }),
    db.invoiceLine.findMany({
      where: { ...line, invoice: { deletedAt: null, status: "POSTED", ...doc, ...(range ? { date: range } : {}), ...(seller ?? {}) } },
      select: {
        qtyPcs: true,
        godownId: true,
        product: { select: productSelect },
        batch: { select: batchSelect },
        invoice: { select: { id: true, branchId: true, number: true, date: true, salespersonId: true, createdBy: true, influencerId: true, site: siteSelect } },
      },
    }),
  ]);

  const out: GoodsOutLine[] = [
    ...sent.map((l) => ({
      source: "DELIVERY" as const,
      docId: l.challan.id,
      docNo: l.challan.number,
      date: l.challan.dispatches[0].dispatchedAt,
      branchId: l.challan.branchId,
      qtyPcs: l.qtyPcs,
      godownId: l.godownId,
      salespersonId: l.challan.salesOrder?.salespersonId ?? l.challan.salesOrder?.createdBy ?? null,
      influencerId: l.challan.salesOrder?.influencerId ?? null,
      site: l.challan.salesOrder?.site ?? null,
      product: l.product,
      batch: l.batch,
    })),
    ...billed.map((l) => ({
      source: "INVOICE" as const,
      docId: l.invoice.id,
      docNo: l.invoice.number,
      date: l.invoice.date,
      branchId: l.invoice.branchId,
      qtyPcs: l.qtyPcs,
      godownId: l.godownId,
      salespersonId: l.invoice.salespersonId ?? l.invoice.createdBy ?? null,
      influencerId: l.invoice.influencerId,
      site: l.invoice.site,
      product: l.product,
      batch: l.batch,
    })),
  ];
  return out.sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Shades of a product this site already received, other than the given one (docId: leave this document out). */
export async function otherShadesAtSite(db: Db, siteId: string, productId: string, shadeCode: string, docId?: string): Promise<string[]> {
  const lines = await goodsOut(db, { siteId, productId });
  return [...new Set(lines.filter((l) => l.batch && l.docId !== docId).map((l) => l.batch!.shadeCode))].filter((s) => s !== shadeCode);
}
