import { BadRequestException, Injectable } from "@nestjs/common";
import { toDateInput } from "@gc/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { boxesOf } from "./shipments/shipments.service";

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * GRN date-wise report: goods received (posted GRNs) per day with total boxes, and total by design for
 * the same period. Good pieces only (damaged on receipt is shown apart), boxes from each product's
 * pcs_per_box; sanitary/unit items count one unit as one box.
 */
@Injectable()
export class GrnReportService {
  constructor(private readonly prisma: PrismaService) {}

  async dateWise(branchId: string, q: { from?: Date; to?: Date; supplierId?: string; productId?: string }) {
    const from = q.from ?? new Date(Date.now() - 30 * 86_400_000);
    // "to" is a calendar day: include all of it
    const to = q.to ? new Date(q.to.getTime() + 86_400_000 - 1) : new Date();
    if (to < from) throw new BadRequestException("From date is after the To date");
    if (to.getTime() - from.getTime() > 400 * 86_400_000) throw new BadRequestException("Pick a period of at most a year");

    const lines = await this.prisma.grnLine.findMany({
      where: {
        deletedAt: null,
        ...(q.productId ? { productId: q.productId } : {}),
        grn: { branchId, deletedAt: null, status: "POSTED", date: { gte: from, lte: to }, ...(q.supplierId ? { supplierId: q.supplierId } : {}) },
      },
      select: {
        qtyPcs: true,
        damagedPcs: true,
        grn: { select: { id: true, number: true, date: true, supplier: { select: { id: true, name: true } } } },
        product: { select: { id: true, sku: true, name: true, uomType: true, unitName: true, pcsPerBox: true, brand: { select: { name: true } }, size: { select: { name: true } } } },
      },
    });

    type Day = { date: string; grns: Set<string>; suppliers: Set<string>; designs: Map<string, { productId: string; name: string; sku: string; boxes: number; pcs: number }>; boxes: number; pcs: number; damagedPcs: number };
    const days = new Map<string, Day>();
    const designs = new Map<string, { productId: string; sku: string; name: string; brand: string | null; size: string | null; boxes: number; pcs: number; damagedPcs: number; grns: Set<string>; days: Set<string> }>();

    for (const l of lines) {
      const day = toDateInput(l.grn.date);
      const good = l.qtyPcs - l.damagedPcs;
      const boxes = boxesOf(good, l.product.uomType === "PIECE_BOX_AREA" ? l.product.pcsPerBox : 1);
      const d = days.get(day) ?? { date: day, grns: new Set(), suppliers: new Set(), designs: new Map(), boxes: 0, pcs: 0, damagedPcs: 0 };
      d.grns.add(l.grn.number);
      d.suppliers.add(l.grn.supplier.name);
      d.boxes += boxes;
      d.pcs += good;
      d.damagedPcs += l.damagedPcs;
      const dd = d.designs.get(l.product.id) ?? { productId: l.product.id, name: l.product.name, sku: l.product.sku, boxes: 0, pcs: 0 };
      dd.boxes += boxes;
      dd.pcs += good;
      d.designs.set(l.product.id, dd);
      days.set(day, d);

      const g = designs.get(l.product.id) ?? { productId: l.product.id, sku: l.product.sku, name: l.product.name, brand: l.product.brand?.name ?? null, size: l.product.size?.name ?? null, boxes: 0, pcs: 0, damagedPcs: 0, grns: new Set(), days: new Set() };
      g.boxes += boxes;
      g.pcs += good;
      g.damagedPcs += l.damagedPcs;
      g.grns.add(l.grn.number);
      g.days.add(day);
      designs.set(l.product.id, g);
    }

    const byDate = [...days.values()]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((d) => ({
        date: d.date,
        grnCount: d.grns.size,
        grnNumbers: [...d.grns],
        suppliers: [...d.suppliers],
        designCount: d.designs.size,
        boxes: round2(d.boxes),
        pcs: d.pcs,
        damagedPcs: d.damagedPcs,
        designs: [...d.designs.values()].map((x) => ({ ...x, boxes: round2(x.boxes) })).sort((a, b) => b.boxes - a.boxes),
      }));
    const byDesign = [...designs.values()]
      .map((g) => ({ productId: g.productId, sku: g.sku, name: g.name, brand: g.brand, size: g.size, boxes: round2(g.boxes), pcs: g.pcs, damagedPcs: g.damagedPcs, grnCount: g.grns.size, dayCount: g.days.size }))
      .sort((a, b) => b.boxes - a.boxes || a.name.localeCompare(b.name));

    return {
      from: toDateInput(from),
      to: toDateInput(to),
      byDate,
      byDesign,
      totals: {
        boxes: round2(byDate.reduce((a, d) => a + d.boxes, 0)),
        pcs: byDate.reduce((a, d) => a + d.pcs, 0),
        damagedPcs: byDate.reduce((a, d) => a + d.damagedPcs, 0),
        grnCount: new Set(lines.map((l) => l.grn.id)).size,
        designCount: byDesign.length,
      },
    };
  }
}
