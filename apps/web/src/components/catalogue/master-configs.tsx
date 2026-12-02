"use client";

import { seriesSchema, sizeSchema } from "@gc/shared";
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

/** Size master (Catalogue → Size master / Add size). */
export const sizesConfig: MasterConfig<MasterRow> = {
  title: "Sizes", singular: "Size", endpoint: "/sizes", writePerm: "catalogue.write", schema: sizeSchema,
  defaults: { name: "", lengthMm: 600, widthMm: 600, thicknessMm: 9, isActive: true },
  columns: [name, { accessorKey: "lengthMm", header: "Length (mm)", meta: { align: "right" } }, { accessorKey: "widthMm", header: "Width (mm)", meta: { align: "right" } }, { accessorKey: "thicknessMm", header: "Thickness (mm)", meta: { align: "right" } }, active],
  fields: [
    { name: "name", label: "Name (e.g. 600x1200)", type: "text", required: true },
    { name: "lengthMm", label: "Length", type: "number", integer: true, suffix: "mm", required: true },
    { name: "widthMm", label: "Width", type: "number", integer: true, suffix: "mm", required: true },
    { name: "thicknessMm", label: "Thickness", type: "number", suffix: "mm" },
    { name: "isActive", label: "Active", type: "switch" },
  ],
};
