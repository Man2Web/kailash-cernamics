"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { formatDate, SHIPMENT_STATUS_LABELS, SHIPMENT_STATUSES, TRANSPORT_MODE_LABELS, TRANSPORT_MODES, type ShipmentStatus, type TransportMode } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { DataTable } from "@/components/common/data-table";
import { EmptyState, ErrorState, LoadingRows } from "@/components/common/states";
import { ShipmentBadge } from "@/components/purchase/shipment-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi } from "@/lib/api";
import { Can } from "@/lib/session";

interface Row {
  id: string;
  number: string;
  loadedAt: string;
  expectedAt: string | null;
  status: ShipmentStatus;
  statusAt: string;
  mode: TransportMode;
  vehicleNo: string | null;
  supplier: { name: string };
  totalBoxes: number;
  itemCount: number;
}

interface ItemRow {
  product: { id: string; sku: string; name: string; brand: { name: string } | null; size: { name: string } | null; unitName: string | null; uomType: string };
  totalPcs: number;
  totalBoxes: number;
  loads: { shipment: { id: string; number: string; status: ShipmentStatus; mode: TransportMode; loadedAt: string; expectedAt: string | null; supplier: { name: string } }; boxes: number; shadeCode: string | null }[];
}

const boxes = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** Product-wise view of everything still on the way: what a salesperson checks before taking an order. */
function ItemsOnTheWay() {
  const [q, setQ] = useState("");
  const res = useApi<ItemRow[]>("/shipments/items", { q: q.trim() || undefined });
  return (
    <Section>
      <div className="relative mb-3 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search design, code, brand or shade…" aria-label="Search items on the way" />
      </div>
      {res.isLoading ? (
        <LoadingRows />
      ) : res.isError ? (
        <ErrorState error={res.error} retry={() => res.refetch()} />
      ) : !res.data?.length ? (
        <EmptyState title="Nothing on the way" description={q ? "No load on the way has this item." : "Loads entered under Shipment status appear here until they are received."} />
      ) : (
        <div className="divide-y divide-border/60">
          {res.data.map((r) => (
            <div key={r.product.id} className="py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <div className="font-medium">{r.product.name}</div>
                  <div className="text-[12px] text-muted-foreground">
                    {[r.product.sku, r.product.brand?.name, r.product.size?.name].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="text-right font-semibold tabular">{boxes(r.totalBoxes)} {r.product.uomType === "PIECE_BOX_AREA" ? "boxes" : (r.product.unitName ?? "units")} on the way</div>
              </div>
              <ul className="mt-2 space-y-1 text-[13px]">
                {r.loads.map((l, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/purchase/shipments/${l.shipment.id}`} className="font-medium text-primary hover:underline">{l.shipment.number}</Link>
                    <span className="tabular">{boxes(l.boxes)} box{l.boxes === 1 ? "" : "es"}{l.shadeCode ? ` · shade ${l.shadeCode}` : ""}</span>
                    <span className="text-muted-foreground">{l.shipment.supplier.name} · {TRANSPORT_MODE_LABELS[l.shipment.mode].toLowerCase()}</span>
                    <ShipmentBadge status={l.shipment.status} />
                    {l.shipment.expectedAt && <span className="text-muted-foreground">expected {formatDate(l.shipment.expectedAt)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export default function ShipmentsPage() {
  const [tab, setTab] = useState("loads");
  return (
    <>
      <PageHeader
        title="Shipment status"
        description="Loads on the way from the factory. Sales can take orders against items still on the way."
        actions={
          <Can perm="shipment.write">
            <Button asChild size="sm">
              <Link href="/purchase/shipments/new">
                <Plus className="size-4" /> New load
              </Link>
            </Button>
          </Can>
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="loads">Loads</TabsTrigger>
          <TabsTrigger value="items">Items on the way</TabsTrigger>
        </TabsList>
        <TabsContent value="loads">
          <DataTable<Row>
            endpoint="/shipments"
            exportName="shipments"
            storageKey="shipments"
            rowHref={(r) => `/purchase/shipments/${r.id}`}
            searchPlaceholder="Search load no., supplier, wagon/truck or LR no.…"
            filters={[
              { key: "status", label: "Status", options: [{ value: "OPEN", label: "On the way" }, ...SHIPMENT_STATUSES.map((s) => ({ value: s, label: SHIPMENT_STATUS_LABELS[s] }))] },
              { key: "mode", label: "Mode", options: TRANSPORT_MODES.map((m) => ({ value: m, label: TRANSPORT_MODE_LABELS[m] })) },
            ]}
            defaultSort={{ sort: "loadedAt", dir: "desc" }}
            columns={[
              { accessorKey: "number", header: "Load no.", meta: { className: "whitespace-nowrap", mobileTitle: true }, cell: ({ row }) => <span className="font-medium">{row.original.number}</span> },
              { accessorKey: "loadedAt", header: "Loaded", meta: { sortKey: "loadedAt", className: "whitespace-nowrap", exportValue: (r) => formatDate(r.loadedAt) }, cell: ({ row }) => formatDate(row.original.loadedAt) },
              { id: "supplier", header: "Supplier", meta: { exportValue: (r) => r.supplier.name }, cell: ({ row }) => row.original.supplier.name },
              { accessorKey: "mode", header: "Mode", meta: { exportValue: (r) => TRANSPORT_MODE_LABELS[r.mode] }, cell: ({ row }) => TRANSPORT_MODE_LABELS[row.original.mode] },
              { accessorKey: "vehicleNo", header: "Wagon / truck", meta: { exportValue: (r) => r.vehicleNo ?? "" }, cell: ({ row }) => row.original.vehicleNo || "—" },
              { accessorKey: "totalBoxes", header: "Total boxes", meta: { align: "right", exportValue: (r) => r.totalBoxes }, cell: ({ row }) => <span className="font-medium tabular">{boxes(row.original.totalBoxes)}</span> },
              { accessorKey: "itemCount", header: "Items", meta: { align: "right", exportValue: (r) => r.itemCount }, cell: ({ row }) => <span className="tabular">{row.original.itemCount}</span> },
              { accessorKey: "expectedAt", header: "Expected", meta: { sortKey: "expectedAt", exportValue: (r) => formatDate(r.expectedAt) }, cell: ({ row }) => formatDate(row.original.expectedAt) || "—" },
              { accessorKey: "status", header: "Status", meta: { sortKey: "status", exportValue: (r) => SHIPMENT_STATUS_LABELS[r.status] }, cell: ({ row }) => <ShipmentBadge status={row.original.status} /> },
            ]}
          />
        </TabsContent>
        <TabsContent value="items">
          <ItemsOnTheWay />
        </TabsContent>
      </Tabs>
    </>
  );
}
