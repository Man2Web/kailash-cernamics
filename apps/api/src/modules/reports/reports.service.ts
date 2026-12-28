import { BadRequestException, Injectable } from "@nestjs/common";
import { daysBetween } from "@gc/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { activeDispatch, boxesOf, goodsOut, type GoodsOutFilter, type GoodsOutLine, SALES_REF_TYPES, waitingDelivery } from "../../core/goods-out";
import { stageWhere } from "../sales/order.service";

const IST = 330 * 60_000;

export function istStartOfDay(d = new Date()) {
  const ist = new Date(d.getTime() + IST);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST);
}
export function istStartOfMonth(d = new Date()) {
  const ist = new Date(d.getTime() + IST);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST);
}

export interface ReportQuery {
  from?: Date;
  to?: Date;
  branchId?: string;
  /** narrow the box reports to one employee, warehouse or brand */
  salespersonId?: string;
  godownId?: string;
  brandId?: string;
}

export type ColType = "text" | "number" | "date";
export interface ReportResult {
  title: string;
  columns: { key: string; label: string; type: ColType }[];
  rows: Record<string, unknown>[];
  totals?: Record<string, number>;
  /** choices for the report's own filters (box reports: employees, warehouses, brands) */
  options?: Record<string, { value: string; label: string }[]>;
}

/** Sales in boxes, grouped eight ways; tiles in boxes from pcs per box, sanitary in units. */
export const BOX_GROUPS = {
  "boxes-by-salesperson": "Employee",
  "boxes-by-day": "Day",
  "boxes-by-month": "Month",
  "boxes-by-year": "Year (Apr–Mar)",
  "boxes-by-warehouse": "Warehouse",
  "boxes-by-brand": "Brand",
  "boxes-by-category": "Category",
  "boxes-by-branch": "Branch",
} as const;
type BoxReport = keyof typeof BOX_GROUPS;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Goods only: this app keeps no invoices, receipts or costs, so no report shows an amount. */
export const REPORTS: { key: string; title: string }[] = [
  { key: "boxes-by-salesperson", title: "Sales in boxes · by employee" },
  { key: "boxes-by-day", title: "Sales in boxes · by day" },
  { key: "boxes-by-month", title: "Sales in boxes · by month" },
  { key: "boxes-by-year", title: "Sales in boxes · year-wise" },
  { key: "boxes-by-warehouse", title: "Sales in boxes · by warehouse" },
  { key: "boxes-by-brand", title: "Sales in boxes · by brand" },
  { key: "boxes-by-category", title: "Sales in boxes · by category" },
  { key: "boxes-by-branch", title: "Sales in boxes · by branch" },
  { key: "movers-by-shade", title: "Fast & slow movers by shade" },
  { key: "movers-by-size", title: "Fast & slow movers by size" },
  { key: "breakage", title: "Breakage summary" },
  { key: "influencer-performance", title: "Influencer performance" },
];

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Adds up lines: tiles in boxes (part boxes to 2 decimals) and sq ft, everything else in units. */
function tally(lines: GoodsOutLine[]) {
  let boxes = 0;
  let units = 0;
  let sqft = 0;
  for (const l of lines) {
    const p = l.product;
    if (p.uomType === "PIECE_BOX_AREA" && p.pcsPerBox) {
      boxes += l.qtyPcs / p.pcsPerBox;
      if (p.sqftPerBox) sqft += (l.qtyPcs * p.sqftPerBox) / p.pcsPerBox;
    } else units += l.qtyPcs;
  }
  return { boxes: r2(boxes), units, sqft: Math.round(sqft * 10) / 10 };
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------ dashboard

  async dashboard(branchId: string) {
    const today = istStartOfDay();
    const month = istStartOfMonth();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const order = { branchId, deletedAt: null };

    const [ordersToday, ordersMonth, reservedOrders, toDispatch, onTheWay, sentThisMonth, pendingApprovals, products, balances, followups] = await Promise.all([
      this.prisma.salesOrder.count({ where: { ...order, status: { not: "CANCELLED" }, date: { gte: today, lt: tomorrow } } }),
      this.prisma.salesOrder.count({ where: { ...order, status: { not: "CANCELLED" }, date: { gte: month, lt: tomorrow } } }),
      this.prisma.salesOrder.count({ where: { ...order, ...stageWhere("RESERVED") } }),
      this.prisma.deliveryChallan.count({ where: { ...waitingDelivery, branchId } }),
      this.prisma.deliveryChallan.count({ where: { branchId, deletedAt: null, status: "POSTED", dispatches: { some: activeDispatch } } }),
      goodsOut(this.prisma, { branchId, from: month }),
      this.prisma.approvalRequest.count({ where: { status: "PENDING", deletedAt: null } }),
      this.prisma.product.findMany({ where: { deletedAt: null, isActive: true, reorderLevelPcs: { gt: 0 } }, select: { id: true, sku: true, name: true, reorderLevelPcs: true, pcsPerBox: true } }),
      this.prisma.stockBalance.groupBy({ by: ["productId", "stockType"], where: { branchId, stockType: { in: ["SALEABLE", "RESERVED"] } }, _sum: { qtyPcs: true } }),
      this.prisma.followup.findMany({
        where: { deletedAt: null, doneAt: null, dueAt: { lt: tomorrow }, lead: { branchId, deletedAt: null } },
        include: { lead: { select: { id: true, name: true, phone: true, status: true } } },
        orderBy: { dueAt: "asc" },
        take: 8,
      }),
    ]);

    const brandMap = new Map<string, number>();
    for (const l of sentThisMonth) brandMap.set(l.product.brand.name, (brandMap.get(l.product.brand.name) ?? 0) + boxesOf(l.qtyPcs, l.product));
    const topBrands = [...brandMap.entries()].map(([name, boxes]) => ({ name, boxes: r2(boxes) })).sort((a, b) => b.boxes - a.boxes).slice(0, 6);

    const avail = new Map<string, number>();
    for (const b of balances) avail.set(b.productId, (avail.get(b.productId) ?? 0) + (b.stockType === "SALEABLE" ? 1 : -1) * (b._sum.qtyPcs ?? 0));
    const lowStock = products
      .map((p) => ({ ...p, availablePcs: avail.get(p.id) ?? 0 }))
      .filter((p) => p.availablePcs <= p.reorderLevelPcs)
      .sort((a, b) => a.availablePcs / (a.reorderLevelPcs || 1) - b.availablePcs / (b.reorderLevelPcs || 1));

    return {
      ordersToday,
      ordersMonth,
      /** goods that left the godown: tiles in boxes, sanitary and others in units */
      sentToday: tally(sentThisMonth.filter((l) => l.date >= today)),
      sentMonth: tally(sentThisMonth),
      reservedOrders,
      toDispatch,
      onTheWay,
      pendingApprovals,
      topBrands,
      lowStockCount: lowStock.length,
      lowStock: lowStock.slice(0, 8),
      followups,
    };
  }

  // ------------------------------------------------------------------ reports

  async run(name: string, q: ReportQuery): Promise<ReportResult> {
    const def = REPORTS.find((r) => r.key === name);
    if (!def) throw new BadRequestException("Unknown report");
    const from = q.from ?? istStartOfMonth();
    const to = q.to ? new Date(q.to.getTime() + 86_400_000 - 1) : new Date();
    const range: GoodsOutFilter = { from, to, branchId: q.branchId };

    if (name in BOX_GROUPS) return this.salesInBoxes(name as BoxReport, range, q);

    switch (name) {
      case "movers-by-shade":
      case "movers-by-size": {
        const byShade = name === "movers-by-shade";
        const sold = await this.prisma.stockLedger.findMany({
          where: { refType: { in: SALES_REF_TYPES }, stockType: "SALEABLE", postedAt: { gte: from, lte: to } },
          select: { productId: true, batchId: true, qtyPcs: true },
        });
        const bal = await this.prisma.stockBalance.groupBy({ by: ["productId", "batchId"], where: { stockType: "SALEABLE", ...(q.branchId ? { branchId: q.branchId } : {}) }, _sum: { qtyPcs: true } });
        const productIds = [...new Set([...sold.map((s) => s.productId), ...bal.map((b) => b.productId)])];
        const batchIds = [...new Set([...sold.map((s) => s.batchId), ...bal.map((b) => b.batchId)])];
        const [prods, batches] = await Promise.all([
          this.prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true, name: true, pcsPerBox: true, uomType: true, size: { select: { name: true } } } }),
          this.prisma.batch.findMany({ where: { id: { in: batchIds } }, select: { id: true, batchNo: true, shadeCode: true, createdAt: true } }),
        ]);
        const pm = new Map(prods.map((p) => [p.id, p]));
        const bm = new Map(batches.map((b) => [b.id, b]));
        const map = new Map<string, { name: string; detail: string; soldPcs: number; stockPcs: number; ageDays: number }>();
        const keyOf = (productId: string, batchId: string) => {
          const p = pm.get(productId);
          const b = bm.get(batchId);
          if (byShade) return { k: `${productId}|${b?.shadeCode}`, name: `${p?.name ?? ""} (${p?.sku ?? ""})`, detail: `Shade ${b?.shadeCode ?? "-"}` };
          return { k: p?.size?.name ?? (p?.uomType === "UNIT" ? "Unit items" : "No size"), name: p?.size?.name ?? (p?.uomType === "UNIT" ? "Unit items" : "No size"), detail: "" };
        };
        for (const s of sold) {
          const { k, name: nm, detail } = keyOf(s.productId, s.batchId);
          const m = map.get(k) ?? { name: nm, detail, soldPcs: 0, stockPcs: 0, ageDays: 0 };
          m.soldPcs += -s.qtyPcs;
          map.set(k, m);
        }
        for (const b of bal) {
          const { k, name: nm, detail } = keyOf(b.productId, b.batchId);
          const m = map.get(k) ?? { name: nm, detail, soldPcs: 0, stockPcs: 0, ageDays: 0 };
          m.stockPcs += b._sum.qtyPcs ?? 0;
          const batch = bm.get(b.batchId);
          if (batch && (b._sum.qtyPcs ?? 0) > 0) m.ageDays = Math.max(m.ageDays, daysBetween(batch.createdAt));
          map.set(k, m);
        }
        const rows = [...map.values()]
          .map((m) => ({ ...m, turnover: m.stockPcs > 0 ? Math.round((m.soldPcs / m.stockPcs) * 100) / 100 : m.soldPcs > 0 ? 99 : 0, movement: m.soldPcs === 0 ? "Dead / no sale" : m.stockPcs === 0 || m.soldPcs / Math.max(1, m.stockPcs) >= 1 ? "Fast" : m.soldPcs / Math.max(1, m.stockPcs) >= 0.25 ? "Normal" : "Slow" }))
          .sort((a, b) => b.soldPcs - a.soldPcs);
        return {
          title: byShade ? "Fast & slow movers by shade" : "Fast & slow movers by size",
          columns: [
            { key: "name", label: byShade ? "Product" : "Size", type: "text" },
            ...(byShade ? [{ key: "detail", label: "Shade", type: "text" as ColType }] : []),
            { key: "soldPcs", label: "Sold (pcs)", type: "number" },
            { key: "stockPcs", label: "In stock (pcs)", type: "number" },
            { key: "turnover", label: "Sold / stock", type: "number" },
            { key: "ageDays", label: "Oldest lot (days)", type: "number" },
            { key: "movement", label: "Movement", type: "text" },
          ],
          rows,
        };
      }
      case "breakage": {
        const rows0 = await this.prisma.breakageEntry.findMany({
          where: { deletedAt: null, status: { not: "CANCELLED" }, date: { gte: from, lte: to }, ...(q.branchId ? { branchId: q.branchId } : {}) },
          select: { stage: true, qtyPcs: true, reason: true, product: { select: { name: true, sku: true, brand: { select: { name: true } } } } },
        });
        const map = new Map<string, { brand: string; stage: string; entries: number; qtyPcs: number }>();
        for (const r of rows0) {
          const k = `${r.product.brand.name}|${r.stage}`;
          const m = map.get(k) ?? { brand: r.product.brand.name, stage: r.stage, entries: 0, qtyPcs: 0 };
          m.entries++;
          m.qtyPcs += r.qtyPcs;
          map.set(k, m);
        }
        const rows = [...map.values()].sort((a, b) => b.qtyPcs - a.qtyPcs);
        const cols: ReportResult["columns"] = [
          { key: "brand", label: "Brand", type: "text" },
          { key: "stage", label: "Stage", type: "text" },
          { key: "entries", label: "Entries", type: "number" },
          { key: "qtyPcs", label: "Broken (pcs)", type: "number" },
        ];
        return { title: "Breakage summary", columns: cols, rows, totals: sumCols(rows, ["entries", "qtyPcs"]) };
      }
      case "influencer-performance": {
        const [infs, lines, orders] = await Promise.all([
          this.prisma.influencer.findMany({ where: { deletedAt: null } }),
          goodsOut(this.prisma, range),
          this.prisma.salesOrder.groupBy({
            by: ["influencerId"],
            where: { deletedAt: null, status: { not: "CANCELLED" }, influencerId: { not: null }, date: { gte: from, lte: to }, ...(q.branchId ? { branchId: q.branchId } : {}) },
            _count: true,
          }),
        ]);
        const rows = infs
          .map((i) => ({ name: i.name, type: i.type, orders: orders.find((o) => o.influencerId === i.id)?._count ?? 0, ...tally(lines.filter((l) => l.influencerId === i.id)) }))
          .sort((a, b) => b.boxes - a.boxes || b.units - a.units || b.orders - a.orders);
        return {
          title: "Influencer performance",
          columns: [
            { key: "name", label: "Influencer", type: "text" },
            { key: "type", label: "Type", type: "text" },
            { key: "orders", label: "Orders", type: "number" },
            { key: "boxes", label: "Tiles sent (boxes)", type: "number" },
            { key: "units", label: "Sanitary & others sent (units)", type: "number" },
            { key: "sqft", label: "Sq ft", type: "number" },
          ],
          rows,
          totals: sumCols(rows, ["orders", "boxes", "units", "sqft"]),
        };
      }
    }
    throw new BadRequestException("Unknown report");
  }

  /**
   * Sales in boxes: goods that left the godown, by the day they left, grouped by employee, day, month, financial year,
   * warehouse, brand, category or branch. Tiles count in boxes (pcs ÷ pcs per box, part boxes kept to 2 decimals);
   * sanitary and other unit items in units.
   */
  private async salesInBoxes(name: BoxReport, range: GoodsOutFilter, q: ReportQuery): Promise<ReportResult> {
    const [lines, users, godowns, brands, branches] = await Promise.all([
      goodsOut(this.prisma, { ...range, salespersonId: q.salespersonId, godownId: q.godownId, brandId: q.brandId }),
      this.prisma.user.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      this.prisma.godown.findMany({ where: { deletedAt: null, ...(q.branchId ? { branchId: q.branchId } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      this.prisma.brand.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      this.prisma.branch.findMany({ select: { id: true, code: true, name: true } }),
    ]);
    const nameOf = (list: { id: string; name: string }[], id: string | null, none: string) => (id ? list.find((x) => x.id === id)?.name ?? none : none);

    const group = (l: GoodsOutLine): { key: string; label: string } => {
      const d = new Date(l.date.getTime() + IST);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      switch (name) {
        case "boxes-by-salesperson":
          return { key: l.salespersonId ?? "-", label: nameOf(users, l.salespersonId, "Not set") };
        case "boxes-by-warehouse":
          return { key: l.godownId ?? "-", label: nameOf(godowns, l.godownId, "Not set") };
        case "boxes-by-brand":
          return { key: l.product.brandId, label: l.product.brand.name };
        case "boxes-by-category":
          return { key: l.product.category.name, label: l.product.category.name };
        case "boxes-by-branch": {
          const b = branches.find((x) => x.id === l.branchId);
          return { key: l.branchId, label: b ? `${b.code} · ${b.name}` : "Not set" };
        }
        case "boxes-by-day": {
          const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
          return { key, label: key };
        }
        case "boxes-by-month":
          return { key: `${y}-${String(m + 1).padStart(2, "0")}`, label: `${MONTHS[m]} ${y}` };
        case "boxes-by-year": {
          const fy = m >= 3 ? y : y - 1;
          return { key: String(fy), label: `FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")}` };
        }
      }
    };

    const map = new Map<string, { label: string; lines: GoodsOutLine[] }>();
    for (const l of lines) {
      const g = group(l);
      const m = map.get(g.key) ?? { label: g.label, lines: [] };
      m.lines.push(l);
      map.set(g.key, m);
    }
    const byTime = name === "boxes-by-day" || name === "boxes-by-month" || name === "boxes-by-year";
    const rows = [...map.entries()]
      .map(([key, m]) => ({ key, name: m.label, deliveries: new Set(m.lines.map((l) => l.docId)).size, ...tally(m.lines) }))
      .sort((a, b) => (byTime ? b.key.localeCompare(a.key) : b.boxes - a.boxes || b.units - a.units))
      .map(({ key: _key, ...row }) => row);
    return {
      title: REPORTS.find((r) => r.key === name)!.title,
      columns: [
        { key: "name", label: BOX_GROUPS[name], type: name === "boxes-by-day" ? "date" : "text" },
        { key: "deliveries", label: "Deliveries", type: "number" },
        { key: "boxes", label: "Tiles (boxes)", type: "number" },
        { key: "units", label: "Sanitary & others (units)", type: "number" },
        { key: "sqft", label: "Sq ft", type: "number" },
      ],
      rows,
      // deliveries are not summed: one delivery can fall in several rows (brands, warehouses)
      totals: tally(lines),
      options: {
        salespersonId: users.map((u) => ({ value: u.id, label: u.name })),
        godownId: godowns.map((g) => ({ value: g.id, label: g.name })),
        brandId: brands.map((b) => ({ value: b.id, label: b.name })),
      },
    };
  }
}

function sumCols(rows: Record<string, unknown>[], keys: string[]) {
  const out: Record<string, number> = {};
  for (const k of keys) {
    if (!rows.some((r) => typeof r[k] === "number")) continue;
    out[k] = rows.reduce((a, r) => a + (typeof r[k] === "number" ? (r[k] as number) : 0), 0);
  }
  return out;
}
