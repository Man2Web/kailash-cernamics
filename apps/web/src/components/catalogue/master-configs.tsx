"use client";

import { formatFeet, seriesSchema, sideIn, SIZE_UNIT_LABELS, SIZE_UNIT_SUFFIX, SIZE_UNITS, sizeSchema, type SizeUnit } from "@gc/shared";
import type { MasterConfig } from "@/components/common/master-page";
import { StatusBadge } from "@/components/common/status-badge";

export type MasterRow = { id: string; name: string; isActive: boolean; [k: string]: any };

export const activeColumn = { id: "isActive", header: "Status", cell: ({ row }: any) => <StatusBadge status={row.original.isActive ? "POSTED" : "CANCELLED"} label={row.original.isActive ? "Active" : "Inactive"} />, meta: { exportValue: (r: MasterRow) => (r.isActive ? "Active" : "Inactive") } };
export const nameColumn = { accessorKey: "name", header: "Name", meta: { sortKey: "name" }, cell: ({ row }: any) => <span className="font-medium">{row.original.name}</span> };
export const activeFilter = { key: "isActive", label: "Status", options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }] };

const name = nameColumn;
const active = activeColumn;

/** Series master (Catalogue → Series master / Add series). */
export const seriesConfig: MasterConfig<MasterRow> = {
  title: "Series", singular: "Series", endpoint: "/series", writePerm: "catalogue.write", schema: seriesSchema,
  defaults: { name: "", brandId: null, isActive: true },
  columns: [name, { id: "brand", header: "Brand", cell: ({ row }) => row.original.brand?.name ?? "—", meta: { exportValue: (r) => r.brand?.name } }, active],
  fields: [
    { name: "name", label: "Name", type: "text", required: true },
    { name: "brandId", label: "Brand", type: "entity", endpoint: "/brands", getLabel: (b) => b.name },
    { name: "isActive", label: "Active", type: "switch" },
  ],
};

/** One side of a size row in the size's own unit: "2 ft", "2.6 ft" or "800 mm". */
const sideOf = (mm: number, unit: SizeUnit = "FT") => `${unit === "FT" ? formatFeet(sideIn(mm, "FT")) : mm} ${SIZE_UNIT_SUFFIX[unit]}`;
const unitOptions = SIZE_UNITS.map((u) => ({ value: u, label: SIZE_UNIT_LABELS[u] }));

/**
 * Size master (Catalogue → Size master / Add size). Each size is typed and shown in feet or mm (the unit picked);
 * it's stored in mm either way. Thickness is always mm.
 */
export const sizesConfig: MasterConfig<MasterRow> = {
  title: "Sizes", singular: "Size", endpoint: "/sizes", writePerm: "catalogue.write", schema: sizeSchema,
  defaults: { unit: "FT", length: 2, width: 2, thicknessMm: 9, name: "", isActive: true },
  columns: [
    name,
    { id: "length", header: "Length", cell: ({ row }) => sideOf(row.original.lengthMm, row.original.unit), meta: { align: "right", exportValue: (r) => sideIn(r.lengthMm, r.unit) } },
    { id: "width", header: "Width", cell: ({ row }) => sideOf(row.original.widthMm, row.original.unit), meta: { align: "right", exportValue: (r) => sideIn(r.widthMm, r.unit) } },
    { id: "unit", header: "Unit", cell: ({ row }) => SIZE_UNIT_LABELS[row.original.unit as SizeUnit] ?? "Feet", meta: { exportValue: (r) => SIZE_UNIT_LABELS[r.unit as SizeUnit] } },
    { accessorKey: "thicknessMm", header: "Thickness (mm)", meta: { align: "right" } },
    active,
  ],
  filters: [{ key: "unit", label: "Unit", options: unitOptions }, activeFilter],
  fields: [
    { name: "unit", label: "Measured in", type: "select", options: unitOptions, required: true, allowEmpty: false },
    { name: "length", label: "Length", type: "number", suffix: (v) => SIZE_UNIT_SUFFIX[(v.unit as SizeUnit) ?? "FT"], required: true },
    { name: "width", label: "Width", type: "number", suffix: (v) => SIZE_UNIT_SUFFIX[(v.unit as SizeUnit) ?? "FT"], required: true },
    { name: "thicknessMm", label: "Thickness", type: "number", suffix: "mm" },
    { name: "name", label: "Name (leave blank to name it from the size)", type: "text" },
    { name: "isActive", label: "Active", type: "switch" },
  ],
  toForm: (r) => ({ unit: r.unit ?? "FT", length: sideIn(r.lengthMm, r.unit ?? "FT"), width: sideIn(r.widthMm, r.unit ?? "FT"), thicknessMm: r.thicknessMm, name: r.name, isActive: r.isActive }),
};
