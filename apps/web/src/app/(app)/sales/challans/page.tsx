"use client";

import Link from "next/link";
import { useState } from "react";
import { formatDate, formatIndian, type DispatchState } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { NativeSelect } from "@/components/common/form-fields";
import { EmptyState, ErrorState, LoadingRows } from "@/components/common/states";
import { useApi } from "@/lib/api";
import { DataTable, type DataColumn } from "@/components/common/data-table";
import { StatusBadge } from "@/components/common/status-badge";
import { DocTable, NewButton, dateCol, numberCol, partyCol, statusCol, statusFilter, type DocRow } from "@/components/sales/doc-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// ---------------------------------------------------------------- sold items (default view)

interface SoldItem {
  id: string;
  invoiceId: string;
  invoiceNo: string | null;
  date: string;
  customer: { name: string; phone: string | null };
  site: string | null;
  product: { id: string; sku: string; name: string };
  batch: { batchNo: string; shadeCode: string } | null;
  qtyText: string;
  dispatchedText: string | null;
  challans: { id: string; number: string }[];
  vehicle: string | null;
  driver: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  state: DispatchState;
}

/** Label and badge colour for each dispatch state. */
const STATE: Record<DispatchState, { label: string; badge: string }> = {
  NOT_DISPATCHED: { label: "Not dispatched", badge: "PENDING" },
  READY: { label: "Challan ready", badge: "SENT" },
  PART_DISPATCHED: { label: "Part dispatched", badge: "PARTIAL" },
  DISPATCHED: { label: "Dispatched", badge: "APPROVED" },
  DELIVERED: { label: "Delivered", badge: "COMPLETED" },
};

const soldColumns: DataColumn<SoldItem>[] = [
  { accessorKey: "date", header: "Date", meta: { className: "whitespace-nowrap", exportValue: (r) => formatDate(r.date) }, cell: ({ row }) => formatDate(row.original.date) },
  {
    id: "invoice",
    header: "Invoice",
    meta: { className: "whitespace-nowrap", exportValue: (r) => r.invoiceNo },
    cell: ({ row }) => (
      <Link className="text-tint hover:underline" href={`/sales/invoices/${row.original.invoiceId}`} onClick={(e) => e.stopPropagation()}>
        {row.original.invoiceNo}
      </Link>
    ),
  },
  {
    id: "customer",
    header: "Customer",
    meta: { exportValue: (r) => [r.customer.name, r.customer.phone, r.site].filter(Boolean).join(" · ") },
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.customer.name}</div>
        <div className="text-[12px] text-muted-foreground">{[row.original.customer.phone, row.original.site].filter(Boolean).join(" · ")}</div>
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
    meta: { exportValue: (r) => (r.batch && r.batch.batchNo !== "DEFAULT" ? `${r.batch.batchNo} / ${r.batch.shadeCode}` : "") },
    cell: ({ row }) => (row.original.batch && row.original.batch.batchNo !== "DEFAULT" ? `${row.original.batch.batchNo} · ${row.original.batch.shadeCode}` : "—"),
  },
  { id: "qty", header: "Qty sold", meta: { align: "right", className: "whitespace-nowrap", exportValue: (r) => r.qtyText }, cell: ({ row }) => <span className="tabular">{row.original.qtyText}</span> },
  {
    id: "sent",
    header: "Dispatched",
    meta: { align: "right", className: "whitespace-nowrap", exportValue: (r) => r.dispatchedText ?? "" },
    cell: ({ row }) => (row.original.dispatchedText ? <span className="tabular">{row.original.dispatchedText}</span> : "—"),
  },
  {
    id: "challan",
    header: "Challan",
    meta: { className: "whitespace-nowrap", exportValue: (r) => r.challans.map((c) => c.number).join(", ") },
    cell: ({ row }) =>
      row.original.challans.length ? (
        <div className="space-y-0.5">
          {row.original.challans.map((c) => (
            <Link key={c.id} className="block text-tint hover:underline" href={`/sales/challans/${c.id}`} onClick={(e) => e.stopPropagation()}>
              {c.number}
            </Link>
          ))}
        </div>
      ) : (
        "—"
      ),
  },
  { id: "vehicle", header: "Vehicle", meta: { className: "whitespace-nowrap", exportValue: (r) => r.vehicle }, cell: ({ row }) => row.original.vehicle ?? "—" },
  { id: "driver", header: "Driver", meta: { exportValue: (r) => r.driver }, cell: ({ row }) => row.original.driver ?? "—" },
  {
    id: "when",
    header: "Sent / delivered",
    meta: { className: "whitespace-nowrap", exportValue: (r) => [formatDate(r.dispatchedAt), formatDate(r.deliveredAt)].filter(Boolean).join(" / ") },
    cell: ({ row }) =>
      row.original.dispatchedAt ? (
        <div className="text-[12.5px]">
          <div>Sent {formatDate(row.original.dispatchedAt)}</div>
          {row.original.deliveredAt && <div className="text-muted-foreground">Delivered {formatDate(row.original.deliveredAt)}</div>}
        </div>
      ) : (
        "—"
      ),
  },
  {
    id: "state",
    header: "Status",
    meta: { className: "whitespace-nowrap", exportValue: (r) => STATE[r.state].label },
    cell: ({ row }) => <StatusBadge status={STATE[row.original.state].badge} label={STATE[row.original.state].label} />,
  },
];

const PERIODS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

// ---------------------------------------------------------------- dispatch summary

interface Summary {
  byState: { state: DispatchState; items: number; boxes: number }[];
  totals: { items: number; boxes: number; dispatchedBoxes: number };
  byDay: { date: string; dispatches: number; boxes: number; delivered: number; vehicles: string[] }[];
  waiting: { customer: string; phone: string | null; invoices: number; boxes: number }[];
}
const boxes = (n: number) => formatIndian(n, Number.isInteger(n) ? 0 : 2);

/** Items and boxes per dispatch state, boxes sent per day with vehicles, and customers still waiting for goods. */
function DispatchSummary({ onState }: { onState: (s: DispatchState) => void }) {
  const [period, setPeriod] = useState("30");
  const q = useApi<Summary>("/challans/dispatch-summary", { period });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <NativeSelect aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)} wrapperClassName="w-48">
          {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </NativeSelect>
        <span className="text-[12.5px] text-muted-foreground">by invoice date; boxes sent per day by dispatch date</span>
      </div>
      {q.isLoading ? (
        <LoadingRows />
      ) : q.isError || !q.data ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {q.data.byState.map((s) => (
              <button key={s.state} type="button" onClick={() => onState(s.state)} className="rounded-xl border border-border bg-card p-3 text-left hover:border-primary" title="Show these items">
                <StatusBadge status={STATE[s.state].badge} label={STATE[s.state].label} />
                <div className="mt-2 text-[20px] font-semibold tabular">{boxes(s.boxes)} <span className="text-[12px] font-normal text-muted-foreground">boxes</span></div>
                <div className="text-[12px] text-muted-foreground">{s.items} item{s.items === 1 ? "" : "s"}</div>
              </button>
            ))}
          </div>
          <p className="text-[13px] text-muted-foreground tabular">
            Sold {boxes(q.data.totals.boxes)} boxes in {q.data.totals.items} items; {boxes(q.data.totals.dispatchedBoxes)} boxes sent.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Boxes sent per day">
              {!q.data.byDay.length ? (
                <EmptyState title="Nothing dispatched in this period" />
              ) : (
                <table className="w-full text-[13px]">
                  <thead><tr className="border-b border-border text-[12px] text-muted-foreground"><th className="h-8 px-2 text-left font-medium">Date</th><th className="px-2 text-right font-medium">Trips</th><th className="px-2 text-right font-medium">Boxes</th><th className="px-2 text-right font-medium">Delivered</th><th className="px-2 text-left font-medium">Vehicles</th></tr></thead>
                  <tbody>
                    {q.data.byDay.map((d) => (
                      <tr key={d.date} className="border-b border-border/60">
                        <td className="h-9 px-2 font-medium whitespace-nowrap">{formatDate(d.date)}</td>
                        <td className="px-2 text-right tabular">{d.dispatches}</td>
                        <td className="px-2 text-right font-semibold tabular">{boxes(d.boxes)}</td>
                        <td className="px-2 text-right tabular">{d.delivered}</td>
                        <td className="px-2 text-[12.5px]">{d.vehicles.join(", ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
            <Section title="Customers waiting for goods">
              {!q.data.waiting.length ? (
                <EmptyState title="Everything sold has been sent" />
              ) : (
                <table className="w-full text-[13px]">
                  <thead><tr className="border-b border-border text-[12px] text-muted-foreground"><th className="h-8 px-2 text-left font-medium">Customer</th><th className="px-2 text-right font-medium">Invoices</th><th className="px-2 text-right font-medium">Boxes to send</th></tr></thead>
                  <tbody>
                    {q.data.waiting.map((w) => (
                      <tr key={`${w.customer}|${w.phone}`} className="border-b border-border/60">
                        <td className="h-9 px-2"><div className="font-medium">{w.customer}</div>{w.phone && <div className="text-[12px] text-muted-foreground">{w.phone}</div>}</td>
                        <td className="px-2 text-right tabular">{w.invoices}</td>
                        <td className="px-2 text-right font-semibold tabular">{boxes(w.boxes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- challans (second view)

const LABELS = { POSTED: "Ready", COMPLETED: "Delivered" };
const invCol: DataColumn<DocRow> = { id: "invoice", header: "Invoice", meta: { exportValue: (r) => r.invoice?.number }, cell: ({ row }) => row.original.invoice?.number ?? "—" };
const vehicleCol: DataColumn<DocRow> = {
  id: "vehicle",
  header: "Vehicle",
  meta: { exportValue: (r) => r.dispatches?.[0]?.vehicle?.number },
  cell: ({ row }) => row.original.dispatches?.[0]?.vehicle?.number ?? (row.original.dispatches?.length ? "Dispatched" : "—"),
};

/** Dispatch details: what was sold, item by item, and where each item is on its way; challans as a second view. */
export default function DispatchDetailsPage() {
  const [view, setView] = useState("summary");
  // a state card in the summary opens the item list filtered to that state
  const [stateParam, setStateParam] = useState<DispatchState | undefined>(undefined);
  return (
    <>
      <PageHeader
        title="Dispatch details"
        description="Everything sold, item by item, with its challan, vehicle, driver and whether it has been dispatched and delivered."
        actions={<NewButton href="/sales/challans/new" label="New challan" perm="dispatch.write" />}
      />
      <Tabs value={view} onValueChange={setView}>
        <TabsList className="mb-3">
          <TabsTrigger value="summary">Dispatch summary</TabsTrigger>
          <TabsTrigger value="items">Dispatch status</TabsTrigger>
          <TabsTrigger value="challans">Challans</TabsTrigger>
        </TabsList>
        <TabsContent value="summary">
          <DispatchSummary onState={(s) => { setStateParam(s); setView("items"); }} />
        </TabsContent>
        <TabsContent value="items">
          {stateParam && (
            <div className="mb-2 flex items-center gap-2 text-[13px]">
              Showing <StatusBadge status={STATE[stateParam].badge} label={STATE[stateParam].label} /> only
              <button type="button" className="text-primary hover:underline" onClick={() => setStateParam(undefined)}>Show all</button>
            </div>
          )}
          <DataTable<SoldItem>
            key={stateParam ?? "all"}
            endpoint="/challans/dispatch-details"
            params={stateParam ? { state: stateParam } : undefined}
            columns={soldColumns}
            searchPlaceholder="Search customer, phone, invoice, product, challan or vehicle…"
            filters={[
              { key: "state", label: "Status", options: (Object.keys(STATE) as DispatchState[]).map((s) => ({ value: s, label: STATE[s].label })) },
              { key: "period", label: "Period", options: PERIODS },
            ]}
            rowHref={(r) => (r.challans.length ? `/sales/challans/${r.challans[r.challans.length - 1].id}` : `/sales/invoices/${r.invoiceId}`)}
            exportName="dispatch-details"
            emptyTitle="Nothing sold yet"
            storageKey="dispatch-details"
          />
        </TabsContent>
        <TabsContent value="challans">
          <DocTable
            endpoint="/challans"
            href="/sales/challans"
            exportName="challans"
            columns={[numberCol(), dateCol, partyCol, invCol, vehicleCol, statusCol(LABELS)]}
            filters={[statusFilter(["POSTED", "COMPLETED", "CANCELLED"], LABELS)]}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
