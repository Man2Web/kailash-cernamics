import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, ShipmentStatus } from "@prisma/client";
import { SHIPMENT_OPEN_STATUSES, SHIPMENT_STATUS_LABELS, type ListQuery, type ShipmentCreateInput, type ShipmentStatusInput, type TransportMode } from "@gc/shared";
import { PrismaService, Tx } from "../../../prisma/prisma.service";
import { NumberingService } from "../../../core/numbering.service";
import { AuditService } from "../../../core/audit.service";
import { stampCreate, stampUpdate } from "../../../common/context";
import { paginate, searchWhere } from "../../../common/pagination";

const productSelect = {
  id: true,
  sku: true,
  name: true,
  uomType: true,
  unitName: true,
  pcsPerBox: true,
  sqftPerBox: true,
  images: true,
  brand: { select: { id: true, name: true } },
  size: { select: { id: true, name: true } },
} as const;

/** Boxes for a quantity in pieces; sanitary and other unit items count one unit as one box. */
export function boxesOf(qtyPcs: number, pcsPerBox: number | null | undefined): number {
  const per = pcsPerBox && pcsPerBox > 0 ? pcsPerBox : 1;
  return Math.round((qtyPcs / per) * 100) / 100;
}

/** Order of the stages; a load only moves forward (a wrong click is fixed by moving to the right stage again). */
const STAGE: Record<ShipmentStatus, number> = { DEPARTED: 0, IN_TRANSIT: 1, REACHED_CHENNAI: 2, REACHED_VELLORE: 3, RECEIVED: 4, CANCELLED: 5 };

/**
 * Shipment status: loads the supplier sends from the factory, entered while they are loaded and moved
 * through Departed → In transit → Reached Chennai → Reached Vellore, then received on a GRN. Stock never
 * changes here; the GRN posts stock as usual. Sales see open loads to take orders on goods on the way.
 */
@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly audit: AuditService,
  ) {}

  private include = {
    supplier: { select: { id: true, name: true, phone: true } },
    po: { select: { id: true, number: true } },
    lines: { where: { deletedAt: null }, include: { product: { select: productSelect } }, orderBy: { createdAt: "asc" } },
    events: { orderBy: { at: "asc" } },
    grns: { where: { deletedAt: null }, select: { id: true, number: true, status: true, date: true } },
  } satisfies Prisma.ShipmentInclude;

  /** Adds box totals so every screen shows the same numbers. */
  private withTotals<T extends { lines: { qtyPcs: number; product: { pcsPerBox: number | null } }[] }>(s: T) {
    const lines = s.lines.map((l) => ({ ...l, boxes: boxesOf(l.qtyPcs, l.product.pcsPerBox) }));
    return {
      ...s,
      lines,
      totalPcs: lines.reduce((a, l) => a + l.qtyPcs, 0),
      totalBoxes: Math.round(lines.reduce((a, l) => a + l.boxes, 0) * 100) / 100,
      itemCount: lines.length,
    };
  }

  async list(branchId: string, q: ListQuery & { status?: ShipmentStatus | "OPEN"; mode?: TransportMode; supplierId?: string }) {
    const where: Prisma.ShipmentWhereInput = {
      branchId,
      deletedAt: null,
      ...(q.status === "OPEN" ? { status: { in: [...SHIPMENT_OPEN_STATUSES] } } : q.status ? { status: q.status } : {}),
      ...(q.mode ? { mode: q.mode } : {}),
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...searchWhere(q.q, ["number", "vehicleNo", "lrNo", "supplierInvoiceNo", "supplier.name"]),
    };
    const page = await paginate(this.prisma.shipment, q, {
      where,
      include: this.include,
      orderBy: { loadedAt: "desc" },
      allowedSort: ["loadedAt", "number", "status", "statusAt", "expectedAt"],
    });
    return { ...page, items: page.items.map((s: any) => this.withTotals(s)) };
  }

  async get(id: string, branchId: string, db: Tx | PrismaService = this.prisma) {
    const s = await db.shipment.findFirst({ where: { id, branchId, deletedAt: null }, include: this.include });
    if (!s) throw new NotFoundException("Shipment not found");
    return this.withTotals(s);
  }

  /**
   * Every item on loads still on the way, one row per product with where each load is. This is the
   * salesperson's view: "how many boxes of this design are coming, and when".
   */
  async itemsOnTheWay(branchId: string, q: { q?: string; productId?: string }) {
    const lines = await this.prisma.shipmentLine.findMany({
      where: {
        deletedAt: null,
        ...(q.productId ? { productId: q.productId } : {}),
        shipment: { branchId, deletedAt: null, status: { in: [...SHIPMENT_OPEN_STATUSES] } },
        ...(q.q
          ? {
              OR: [
                { product: { name: { contains: q.q, mode: "insensitive" } } },
                { product: { sku: { contains: q.q, mode: "insensitive" } } },
                { product: { brand: { name: { contains: q.q, mode: "insensitive" } } } },
                { shadeCode: { contains: q.q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        product: { select: productSelect },
        shipment: { select: { id: true, number: true, status: true, mode: true, loadedAt: true, expectedAt: true, supplier: { select: { id: true, name: true } } } },
      },
      orderBy: [{ product: { name: "asc" } }, { shipment: { loadedAt: "asc" } }],
    });
    const byProduct = new Map<string, { product: (typeof lines)[number]["product"]; totalPcs: number; totalBoxes: number; loads: any[] }>();
    for (const l of lines) {
      const row = byProduct.get(l.productId) ?? { product: l.product, totalPcs: 0, totalBoxes: 0, loads: [] };
      const boxes = boxesOf(l.qtyPcs, l.product.pcsPerBox);
      row.totalPcs += l.qtyPcs;
      row.totalBoxes = Math.round((row.totalBoxes + boxes) * 100) / 100;
      row.loads.push({ shipment: l.shipment, qtyPcs: l.qtyPcs, boxes, shadeCode: l.shadeCode, batchNo: l.batchNo });
      byProduct.set(l.productId, row);
    }
    return [...byProduct.values()];
  }

  private async validate(tx: Tx, input: ShipmentCreateInput) {
    const supplier = await tx.party.findFirst({ where: { id: input.supplierId, deletedAt: null } });
    if (!supplier || supplier.type === "CUSTOMER") throw new BadRequestException("Pick a supplier");
    if (input.poId) {
      const po = await tx.purchaseOrder.findFirst({ where: { id: input.poId, deletedAt: null } });
      if (!po) throw new BadRequestException("Purchase order not found");
      if (po.supplierId !== input.supplierId) throw new BadRequestException("That purchase order is for another supplier");
    }
    const ids = [...new Set(input.lines.map((l) => l.productId))];
    const found = await tx.product.count({ where: { id: { in: ids }, deletedAt: null } });
    if (found !== ids.length) throw new BadRequestException("One of the products was not found");
  }

  async create(branchId: string, input: ShipmentCreateInput) {
    return this.prisma.tx(async (tx) => {
      await this.validate(tx, input);
      const loadedAt = input.loadedAt ?? new Date();
      const status = input.status ?? "DEPARTED";
      const number = await this.numbering.next(tx, branchId, "SHIPMENT", loadedAt);
      const s = await tx.shipment.create({
        data: {
          branchId,
          number,
          loadedAt,
          supplierId: input.supplierId,
          poId: input.poId ?? null,
          mode: input.mode,
          vehicleNo: input.vehicleNo || null,
          lrNo: input.lrNo || null,
          supplierInvoiceNo: input.supplierInvoiceNo || null,
          expectedAt: input.expectedAt ?? null,
          status,
          statusAt: loadedAt,
          notes: input.notes || null,
          ...stampCreate(),
          lines: {
            create: input.lines.map((l) => ({ productId: l.productId, qtyPcs: l.qtyPcs, shadeCode: l.shadeCode || null, batchNo: l.batchNo || null, ...stampCreate() })),
          },
          events: { create: { status, at: loadedAt, note: "Loaded at factory", createdBy: stampCreate().createdBy } },
        },
      });
      await this.audit.log({ entity: "shipment", entityId: s.id, action: "create", after: { ...s, lines: input.lines } }, tx);
      return this.withTotals(await tx.shipment.findUniqueOrThrow({ where: { id: s.id }, include: this.include }));
    });
  }

  /** Correct the load details or items while it is still on the way. */
  async update(id: string, branchId: string, input: ShipmentCreateInput) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.shipment.findFirst({ where: { id, branchId, deletedAt: null }, include: { lines: { where: { deletedAt: null } } } });
      if (!before) throw new NotFoundException("Shipment not found");
      if (before.status === "RECEIVED" || before.status === "CANCELLED") throw new BadRequestException(`This load is ${SHIPMENT_STATUS_LABELS[before.status].toLowerCase()} and can no longer be changed`);
      await this.validate(tx, input);
      await tx.shipmentLine.updateMany({ where: { shipmentId: id, deletedAt: null }, data: { deletedAt: new Date(), ...stampUpdate() } });
      await tx.shipment.update({
        where: { id },
        data: {
          loadedAt: input.loadedAt ?? before.loadedAt,
          supplierId: input.supplierId,
          poId: input.poId ?? null,
          mode: input.mode,
          vehicleNo: input.vehicleNo || null,
          lrNo: input.lrNo || null,
          supplierInvoiceNo: input.supplierInvoiceNo || null,
          expectedAt: input.expectedAt ?? null,
          notes: input.notes || null,
          ...stampUpdate(),
          lines: {
            create: input.lines.map((l) => ({ productId: l.productId, qtyPcs: l.qtyPcs, shadeCode: l.shadeCode || null, batchNo: l.batchNo || null, ...stampCreate() })),
          },
        },
      });
      const after = await tx.shipment.findUniqueOrThrow({ where: { id }, include: this.include });
      await this.audit.log({ entity: "shipment", entityId: id, action: "update", before, after }, tx);
      return this.withTotals(after);
    });
  }

  async setStatus(id: string, branchId: string, input: ShipmentStatusInput) {
    return this.prisma.tx(async (tx) => {
      const s = await tx.shipment.findFirst({ where: { id, branchId, deletedAt: null } });
      if (!s) throw new NotFoundException("Shipment not found");
      if (s.status === "RECEIVED" || s.status === "CANCELLED") throw new BadRequestException(`This load is already ${SHIPMENT_STATUS_LABELS[s.status].toLowerCase()}`);
      if (s.status === input.status) throw new BadRequestException(`This load is already marked ${SHIPMENT_STATUS_LABELS[s.status].toLowerCase()}`);
      const at = input.at ?? new Date();
      if (at < s.loadedAt) throw new BadRequestException("The date is before the load left the factory");
      const updated = await tx.shipment.update({ where: { id }, data: { status: input.status, statusAt: at, ...stampUpdate() } });
      await tx.shipmentEvent.create({ data: { shipmentId: id, status: input.status, at, note: input.note || null, createdBy: stampCreate().createdBy } });
      await this.audit.log({ entity: "shipment", entityId: id, action: STAGE[input.status] < STAGE[s.status] ? "status-back" : "status", before: { status: s.status }, after: { status: updated.status, at } }, tx);
      return this.get(id, branchId, tx);
    });
  }

  async cancel(id: string, branchId: string, reason: string) {
    return this.prisma.tx(async (tx) => {
      const s = await tx.shipment.findFirst({ where: { id, branchId, deletedAt: null } });
      if (!s) throw new NotFoundException("Shipment not found");
      if (s.status === "RECEIVED") throw new BadRequestException("This load is received on a GRN; cancel the GRN first");
      if (s.status === "CANCELLED") throw new BadRequestException("Already cancelled");
      const at = new Date();
      await tx.shipment.update({ where: { id }, data: { status: "CANCELLED", statusAt: at, ...stampUpdate() } });
      await tx.shipmentEvent.create({ data: { shipmentId: id, status: "CANCELLED", at, note: reason, createdBy: stampCreate().createdBy } });
      await this.audit.log({ entity: "shipment", entityId: id, action: "cancel", before: { status: s.status }, after: { status: "CANCELLED", reason } }, tx);
      return this.get(id, branchId, tx);
    });
  }

  // ---- called by the GRN flow -------------------------------------------------------------

  /** A GRN may only receive an open load of the same supplier. */
  async assertReceivable(tx: Tx, branchId: string, shipmentId: string, supplierId: string) {
    const s = await tx.shipment.findFirst({ where: { id: shipmentId, branchId, deletedAt: null } });
    if (!s) throw new BadRequestException("Shipment not found");
    if (s.supplierId !== supplierId) throw new BadRequestException("That shipment is from another supplier");
    if (s.status === "RECEIVED" || s.status === "CANCELLED") throw new BadRequestException(`That shipment is already ${SHIPMENT_STATUS_LABELS[s.status].toLowerCase()}`);
  }

  /** Posting the GRN marks its load received. */
  async markReceived(tx: Tx, shipmentId: string, grnNumber: string, at: Date) {
    const s = await tx.shipment.findFirst({ where: { id: shipmentId, deletedAt: null } });
    if (!s || s.status === "RECEIVED" || s.status === "CANCELLED") return;
    await tx.shipment.update({ where: { id: shipmentId }, data: { status: "RECEIVED", statusAt: at, ...stampUpdate() } });
    await tx.shipmentEvent.create({ data: { shipmentId, status: "RECEIVED", at, note: `Received on ${grnNumber}`, createdBy: stampCreate().createdBy } });
    await this.audit.log({ entity: "shipment", entityId: shipmentId, action: "received", before: { status: s.status }, after: { status: "RECEIVED", grn: grnNumber } }, tx);
  }

  /** Cancelling the GRN puts the load back to "Reached Vellore" so it can be received again. */
  async reopenAfterGrnCancel(tx: Tx, shipmentId: string, grnNumber: string) {
    const s = await tx.shipment.findFirst({ where: { id: shipmentId, deletedAt: null } });
    if (!s || s.status !== "RECEIVED") return;
    const stillPosted = await tx.grn.count({ where: { shipmentId, status: "POSTED", deletedAt: null, number: { not: grnNumber } } });
    if (stillPosted) return;
    const at = new Date();
    await tx.shipment.update({ where: { id: shipmentId }, data: { status: "REACHED_VELLORE", statusAt: at, ...stampUpdate() } });
    await tx.shipmentEvent.create({ data: { shipmentId, status: "REACHED_VELLORE", at, note: `${grnNumber} cancelled`, createdBy: stampCreate().createdBy } });
    await this.audit.log({ entity: "shipment", entityId: shipmentId, action: "reopened", before: { status: "RECEIVED" }, after: { status: "REACHED_VELLORE", grn: grnNumber } }, tx);
  }
}
