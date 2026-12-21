"use client";

import Link from "next/link";
import { use, useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatDateTime, SHIPMENT_MANUAL_STATUSES, SHIPMENT_STATUS_LABELS, TRANSPORT_MODE_LABELS, type ShipmentStatus, type TransportMode } from "@gc/shared";
import { InfoGrid, PageHeader, Section } from "@/components/common/page-header";
import { ErrorState, LoadingPage } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { LinesTable } from "@/components/inventory/doc-actions";
import { ShipmentBadge } from "@/components/purchase/shipment-badge";
import { api, useApi, useApiMutation } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

interface Shipment {
  id: string;
  number: string;
  loadedAt: string;
  expectedAt: string | null;
  status: ShipmentStatus;
  statusAt: string;
  mode: TransportMode;
  vehicleNo: string | null;
  lrNo: string | null;
  supplierInvoiceNo: string | null;
  notes: string | null;
  supplier: { id: string; name: string; phone: string | null };
  po: { id: string; number: string } | null;
  totalBoxes: number;
  totalPcs: number;
  lines: { id: string; qtyPcs: number; boxes: number; shadeCode: string | null; product: { sku: string; name: string; uomType: string; unitName: string | null; pcsPerBox: number | null; brand: { name: string } | null; size: { name: string } | null } }[];
  events: { id: string; status: ShipmentStatus; at: string; note: string | null }[];
  grns: { id: string; number: string; status: string; date: string }[];
}

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const STEPS: ShipmentStatus[] = [...SHIPMENT_MANUAL_STATUSES, "RECEIVED"];

/** Departed factory → In transit → Reached Chennai → Reached Vellore → Received, with the current stage lit. */
function Stepper({ s, canMove, onMove, busy }: { s: Shipment; canMove: boolean; onMove: (st: ShipmentStatus) => void; busy: boolean }) {
  const current = STEPS.indexOf(s.status);
  const when = (st: ShipmentStatus) => [...s.events].reverse().find((e) => e.status === st)?.at;
  return (
    <ol className="grid gap-2 sm:grid-cols-5">
      {STEPS.map((st, i) => {
        const done = s.status !== "CANCELLED" && i <= current;
        const manual = st !== "RECEIVED";
        const clickable = canMove && manual && st !== s.status && s.status !== "RECEIVED" && s.status !== "CANCELLED";
        const at = done ? when(st) : undefined;
        return (
          <li key={st}>
            <button
              type="button"
              disabled={!clickable || busy}
              onClick={() => onMove(st)}
              title={clickable ? `Mark as ${SHIPMENT_STATUS_LABELS[st].toLowerCase()}` : undefined}
              className={cn(
                "flex w-full items-start gap-2 rounded-lg border p-2.5 text-left transition-colors",
                done ? "border-primary/40 bg-primary/8" : "border-border",
                clickable && "hover:border-primary hover:bg-primary/5",
                !clickable && "cursor-default",
              )}
            >
              <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px]", done ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground")}>
                {done ? <Check className="size-3" /> : i + 1}
              </span>
              <span>
                <span className="block text-[13px] font-medium">{SHIPMENT_STATUS_LABELS[st]}</span>
                <span className="block text-[11.5px] text-muted-foreground">{at ? formatDate(at) : clickable ? "Tap to mark" : "\u00a0"}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export default function ShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const q = useApi<Shipment>(`/shipments/${id}`);
  const [note, setNote] = useState("");
  const move = useApiMutation((status: ShipmentStatus) => api(`/shipments/${id}/status`, { method: "POST", body: { status, note: note || null } }), ["/shipments"]);
  const cancel = useApiMutation((reason: string) => api(`/shipments/${id}/cancel`, { method: "POST", body: { reason } }), ["/shipments"]);
  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const s = q.data;
  const write = can("shipment.write");
  const open = s.status !== "RECEIVED" && s.status !== "CANCELLED";

  const onMove = (status: ShipmentStatus) =>
    move.mutate(status, {
      onSuccess: () => {
        toast.success(`${s.number}: ${SHIPMENT_STATUS_LABELS[status]}`);
        setNote("");
        q.refetch();
      },
      onError: (e) => toast.error(e.message),
    });

  return (
    <>
      <PageHeader
        title={s.number}
        description={`${s.supplier.name} · ${fmt(s.totalBoxes)} boxes`}
        back={{ href: "/purchase/shipments", label: "Shipment status" }}
        actions={
          <>
            <ShipmentBadge status={s.status} />
            {open && can("purchase.write") && (
              <Button asChild size="sm">
                <Link href={`/purchase/grn/new?shipmentId=${id}`}>Receive goods (GRN)</Link>
              </Button>
            )}
            {open && write && (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/purchase/shipments/new?id=${id}`}>Edit</Link>
              </Button>
            )}
            {open && write && (
              <Button
                size="sm"
                variant="secondary"
                disabled={cancel.isPending}
                onClick={() => {
                  const reason = prompt("Why is this load cancelled?");
                  if (!reason?.trim()) return;
                  cancel.mutate(reason.trim(), { onSuccess: () => { toast.success("Load cancelled"); q.refetch(); }, onError: (e) => toast.error(e.message) });
                }}
              >
                Cancel load
              </Button>
            )}
          </>
        }
      />

      <Section title="Where it is" className="mb-4">
        <Stepper s={s} canMove={write} onMove={onMove} busy={move.isPending} />
        {write && open && (
          <div className="mt-3 max-w-md">
            <input
              className="h-9 w-full rounded-lg border border-border bg-background px-3 text-[13.5px]"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note for the next update (optional), e.g. wagon no. changed"
              aria-label="Note for the next status update"
            />
          </div>
        )}
      </Section>

      <Section className="mb-4">
        <InfoGrid
          items={[
            { label: "Loaded on", value: formatDate(s.loadedAt) },
            { label: "Sent by", value: TRANSPORT_MODE_LABELS[s.mode] },
            { label: s.mode === "TRAIN" ? "Wagon no." : s.mode === "SHIP" ? "Container no." : "Truck no.", value: s.vehicleNo || "—" },
            { label: s.mode === "TRAIN" ? "RR no." : s.mode === "SHIP" ? "Bill of lading" : "LR no.", value: s.lrNo || "—" },
            { label: "Supplier invoice", value: s.supplierInvoiceNo || "—" },
            { label: "Expected at Vellore", value: formatDate(s.expectedAt) || "—" },
            { label: "Purchase order", value: s.po ? <Link className="text-primary hover:underline" href={`/purchase/orders/${s.po.id}`}>{s.po.number}</Link> : "—" },
            {
              label: "GRN",
              value: s.grns.length
                ? s.grns.map((g) => (
                    <Link key={g.id} className="mr-2 text-primary hover:underline" href={`/purchase/grn/${g.id}`}>
                      {g.number} <StatusBadge status={g.status} />
                    </Link>
                  ))
                : "—",
            },
          ]}
        />
        {s.notes && <p className="mt-3 text-[13px] text-muted-foreground">{s.notes}</p>}
      </Section>

      <Section title="Items dispatched" className="mb-4">
        <LinesTable head={["Product", "Brand / size", "Shade", "Boxes", "Pieces"]}>
          {s.lines.map((l) => (
            <tr key={l.id} className="border-b border-border/60">
              <td className="p-2"><div className="font-medium">{l.product.name}</div><div className="text-[12px] text-muted-foreground">{l.product.sku}</div></td>
              <td className="p-2 text-[13px]">{[l.product.brand?.name, l.product.size?.name].filter(Boolean).join(" · ") || "—"}</td>
              <td className="p-2">{l.shadeCode || "—"}</td>
              <td className="p-2 font-medium tabular">{fmt(l.boxes)}</td>
              <td className="p-2 tabular">{l.product.uomType === "PIECE_BOX_AREA" ? l.qtyPcs.toLocaleString("en-IN") : `${l.qtyPcs} ${l.product.unitName ?? ""}`}</td>
            </tr>
          ))}
          <tr className="bg-fill/60 font-semibold">
            <td colSpan={3} className="p-2 text-right text-[12.5px] text-muted-foreground">Total</td>
            <td className="p-2 tabular">{fmt(s.totalBoxes)}</td>
            <td />
          </tr>
        </LinesTable>
      </Section>

      <Section title="History">
        <ul className="space-y-2 text-[13px]">
          {[...s.events].reverse().map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2">
              <ShipmentBadge status={e.status} />
              <span className="tabular text-muted-foreground">{formatDateTime(e.at)}</span>
              {e.note && <span>{e.note}</span>}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
