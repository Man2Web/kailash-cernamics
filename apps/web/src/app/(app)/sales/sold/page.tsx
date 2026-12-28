"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatDate } from "@gc/shared";
import { PageHeader } from "@/components/common/page-header";
import { DataTable, type DataColumn } from "@/components/common/data-table";
import { CustomerHoldDialog, HoldLeft } from "@/components/sales/customer-hold";
import { SendToDispatchDialog } from "@/components/sales/send-to-dispatch";
import { AnySearch, type AnySearchValue } from "@/components/sales/any-search";
import { useApi } from "@/lib/api";
import { useSession } from "@/lib/session";

interface SoldRow {
  id: string;
  orderId: string;
  orderNo: string;
  date: string;
  customer: { id: string; name: string; phone: string | null };
  product: { id: string; sku: string; name: string; brand: string | null };
  batch: { batchNo: string; shadeCode: string } | null;
  godown: string | null;
  reservedPcs: number;
  reservedText: string;
  holdNote: string | null;
  holdDays: number | null;
  holdUntil: string | null;
  daysLeft: number | null;
  holdStatus: "OVERDUE" | "ON_HOLD" | "NO_HOLD";
}

const HOLD_LABEL: Record<SoldRow["holdStatus"], string> = { OVERDUE: "Hold over", ON_HOLD: "On hold", NO_HOLD: "No hold days" };

const columns: DataColumn<SoldRow>[] = [
  { accessorKey: "date", header: "Sold on", meta: { className: "whitespace-nowrap", exportValue: (r) => formatDate(r.date) }, cell: ({ row }) => formatDate(row.original.date) },
  {
    id: "order",
    header: "Order",
    meta: { exportValue: (r) => r.orderNo, className: "whitespace-nowrap" },
    cell: ({ row }) => (
      <Link className="text-tint hover:underline" href={`/sales/orders/${row.original.orderId}`} onClick={(e) => e.stopPropagation()}>
        {row.original.orderNo}
      </Link>
    ),
  },
  {
    id: "customer",
    header: "Customer",
    meta: { exportValue: (r) => [r.customer.name, r.customer.phone].filter(Boolean).join(" · ") },
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.customer.name}</div>
        {row.original.customer.phone && <div className="text-[12px] text-muted-foreground">{row.original.customer.phone}</div>}
      </div>
    ),
  },
  {
    id: "product",
    header: "Product",
    meta: { mobileTitle: true, exportValue: (r) => `${r.product.name} (${r.product.sku})` },
    cell: ({ row }) => (
      <div>
        <div>{row.original.product.name}</div>
        <div className="font-mono text-[12px] text-muted-foreground">{row.original.product.sku}</div>
      </div>
    ),
  },
  {
    id: "batch",
    header: "Batch / shade",
    meta: { exportValue: (r) => (r.batch ? `${r.batch.batchNo} / ${r.batch.shadeCode}` : "") },
    cell: ({ row }) => (row.original.batch && row.original.batch.batchNo !== "DEFAULT" ? `${row.original.batch.batchNo} · ${row.original.batch.shadeCode}` : "—"),
  },
  { id: "qty", header: "Qty held", meta: { align: "right", className: "whitespace-nowrap", exportValue: (r) => r.reservedText }, cell: ({ row }) => <span className="tabular">{row.original.reservedText}</span> },
  { id: "godown", header: "Warehouse", meta: { exportValue: (r) => r.godown }, cell: ({ row }) => row.original.godown ?? "—" },
  {
    id: "holdNote",
    header: "Description",
    meta: { exportValue: (r) => r.holdNote },
    cell: ({ row }) => (row.original.holdNote ? <span className="line-clamp-2 max-w-64">{row.original.holdNote}</span> : <span className="text-muted-foreground">—</span>),
  },
  { id: "holdDays", header: "Hold days", meta: { align: "right", exportValue: (r) => r.holdDays }, cell: ({ row }) => (row.original.holdDays ? <span className="tabular">{row.original.holdDays}</span> : "—") },
  { id: "holdUntil", header: "Hold until", meta: { className: "whitespace-nowrap", exportValue: (r) => formatDate(r.holdUntil) }, cell: ({ row }) => formatDate(row.original.holdUntil) || "—" },
  {
    id: "status",
    header: "Status",
    meta: { className: "whitespace-nowrap", exportValue: (r) => HOLD_LABEL[r.holdStatus] + (r.daysLeft !== null ? ` (${r.daysLeft} days left)` : "") },
    cell: ({ row }) => <HoldLeft daysLeft={row.original.daysLeft} />,
  },
];

/** Goods reserved for customers with what the customer asked and how many days are left; from here they go to dispatch. No prices. */
export default function SoldDetailsPage() {
  const qc = useQueryClient();
  const { can, on } = useSession();
  const brands = useApi<{ items: { id: string; name: string }[] }>("/brands", { pageSize: 200, sort: "name" });
  const [editing, setEditing] = useState<SoldRow | null>(null);
  const [sending, setSending] = useState<SoldRow | null>(null);
  const [anyQ, setAnyQ] = useState<AnySearchValue>({});

  return (
    <>
      <PageHeader title="Sold details" description="Stock reserved for customers and not sent to dispatch yet, with what the customer asked and how many hold days are left. Overdue holds come first." />
      <AnySearch onChange={setAnyQ} />
      <DataTable<SoldRow>
        endpoint="/sales-orders/sold"
        columns={columns}
        params={anyQ}
        searchPlaceholder="Search anything: customer, mobile, location, order, item or note…"
        filters={[
          { key: "hold", label: "Hold", options: (["OVERDUE", "ON_HOLD", "NO_HOLD"] as const).map((v) => ({ value: v, label: HOLD_LABEL[v] })) },
          { key: "brandId", label: "Brand", options: (brands.data?.items ?? []).map((b) => ({ value: b.id, label: b.name })) },
        ]}
        rowHref={(r) => `/sales/orders/${r.orderId}`}
        rowActions={
          can("order.write")
            ? [...(on("sales.challans") ? [{ label: "Send to dispatch", onSelect: (r: SoldRow) => setSending(r) }] : []), { label: "Edit hold", onSelect: (r: SoldRow) => setEditing(r) }]
            : undefined
        }
        exportName="sold-details"
        emptyTitle="Nothing is held for customers right now"
        storageKey="sold-details"
      />
      {sending && <SendToDispatchDialog orderId={sending.orderId} lineId={sending.id} onClose={() => setSending(null)} onSent={() => qc.invalidateQueries()} />}
      {editing && (
        <CustomerHoldDialog
          open
          onClose={() => setEditing(null)}
          orderId={editing.orderId}
          orderNo={editing.orderNo}
          note={editing.holdNote}
          days={editing.holdDays}
          onSaved={() => qc.invalidateQueries()}
        />
      )}
    </>
  );
}
