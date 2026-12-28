"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Truck } from "lucide-react";
import { formatDate, formatDateTime, toDateInput } from "@gc/shared";
import { InfoGrid, PageHeader, Section } from "@/components/common/page-header";
import { StatusBadge } from "@/components/common/status-badge";
import { ErrorState, LoadingPage } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { DocForm } from "@/components/sales/doc-form";
import { OrderLinesTable } from "@/components/sales/doc-view";
import { CustomerHoldSection } from "@/components/sales/customer-hold";
import { challanStage, ORDER_STAGE_LABEL } from "@/components/sales/doc-list";
import { SendToDispatchDialog } from "@/components/sales/send-to-dispatch";
import { SplitDialog, toEditLines, useAvailability } from "@/components/sales/sales-kit";
import { api, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const { can, on } = useSession();
  const q = useApi<any>(`/sales-orders/${id}`);
  const [split, setSplit] = useState<any | null>(null);
  const [sending, setSending] = useState(false);
  const av = useAvailability(split?.productId);

  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const o = q.data;
  const canEdit = can("order.write");
  const reserved = ["APPROVED", "PARTIAL"].includes(o.status) && o.lines.some((l: any) => l.reservedPcs > 0);
  const splittable = o.status === "APPROVED" && canEdit ? o.lines.filter((l: any) => l.product.uomType === "PIECE_BOX_AREA" && !l.outPcs && !l.waitingPcs) : [];

  const run = async (fn: () => Promise<any>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const header = (
    <PageHeader
      back={{ href: "/sales/orders", label: "Sales orders" }}
      title={
        <span className="flex items-center gap-2">
          {o.number} <StatusBadge status={o.stage} label={ORDER_STAGE_LABEL[o.stage]} />
        </span>
      }
      description={`${o.party?.name} · ${formatDate(o.date)}${o.deliveryDate ? ` · deliver by ${formatDate(o.deliveryDate)}` : ""}`}
      actions={
        <>
          {reserved && canEdit && on("sales.challans") && (
            <Button size="sm" onClick={() => setSending(true)}>
              <Truck className="size-4" /> Send to dispatch
            </Button>
          )}
          {!["COMPLETED", "CANCELLED"].includes(o.status) && canEdit && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const reason = prompt(o.status === "PARTIAL" ? "Cancel what is not sent yet? Give a reason:" : "Reason for cancelling this order?");
                if (reason) run(() => api(`/sales-orders/${id}/cancel`, { method: "POST", body: { reason } }), "Order cancelled");
              }}
            >
              Cancel order
            </Button>
          )}
        </>
      }
    />
  );

  if (o.status === "DRAFT" && canEdit) {
    return (
      <>
        {header}
        <DocForm
          key={o.updatedAt}
          kind="order"
          docId={id}
          initial={{
            partyId: o.partyId,
            siteId: o.siteId,
            influencerId: o.influencerId,
            date: toDateInput(o.date),
            deliveryDate: o.deliveryDate ? toDateInput(o.deliveryDate) : "",
            notes: o.notes ?? "",
            customerHoldNote: o.customerHoldNote ?? "",
            customerHoldDays: o.customerHoldDays ? String(o.customerHoldDays) : "",
            transportPaise: 0,
            loadingPaise: 0,
            lines: toEditLines(o.lines),
          }}
        />
      </>
    );
  }

  return (
    <>
      {header}
      {o.status === "CANCELLED" && o.holdReason && <p className="mb-4 rounded-lg bg-fill p-3 text-[13px]">Cancelled: {o.holdReason}</p>}
      <div className="space-y-4">
        <Section>
          <InfoGrid
            items={[
              { label: "Customer", value: o.party?.name },
              { label: "Phone", value: o.party?.phone ?? "—" },
              { label: "Site", value: o.site?.name ?? "—" },
              { label: "Order date", value: formatDate(o.date) },
            ]}
          />
          {o.notes && <p className="mt-3 text-[13px] text-muted-foreground">{o.notes}</p>}
        </Section>
        <Section title="Items">
          <OrderLinesTable lines={o.lines} />
        </Section>
        <CustomerHoldSection order={o} canEdit={canEdit} onSaved={() => qc.invalidateQueries()} />
        {(o.deliveries.length > 0 || o.invoices.length > 0) && (
          <Section title="Dispatch">
            <ul className="divide-y divide-border text-[13px]">
              {o.deliveries.map((c: any) => {
                const stage = challanStage(c);
                const sent = c.dispatches[0];
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <Link className="font-medium text-tint hover:underline" href={`/sales/challans/${c.id}`}>
                        {c.number}
                      </Link>
                      <div className="text-[12px] text-muted-foreground">
                        {sent ? [`Sent ${formatDateTime(sent.dispatchedAt)}`, sent.vehicle?.number, sent.driverName].filter(Boolean).join(" · ") : `On the dispatch list since ${formatDate(c.date)}`}
                      </div>
                    </div>
                    <StatusBadge status={stage} label={ORDER_STAGE_LABEL[stage]} />
                  </li>
                );
              })}
              {/* orders used to be billed before they were sent */}
              {o.invoices.map((inv: any) => (
                <li key={inv.id} className="flex items-center justify-between gap-2 py-2 text-muted-foreground">
                  <span>Billed earlier on invoice {inv.number ?? "(draft)"}</span>
                  <span>{formatDate(inv.date)}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {splittable.length > 0 && (
          <Section title="Reserved batches">
            <ul className="divide-y divide-border text-[13px]">
              {splittable.map((l: any) => (
                <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    {l.product.name}
                    {l.batch ? `, shade ${l.batch.shadeCode} (${l.batch.batchNo})` : ""}
                  </span>
                  <Button size="sm" variant="secondary" className="h-7" onClick={() => setSplit(l)}>
                    Split across batches
                  </Button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
      {sending && <SendToDispatchDialog orderId={id} onClose={() => setSending(false)} onSent={() => qc.invalidateQueries()} />}
      <SplitDialog
        open={!!split}
        onClose={() => setSplit(null)}
        product={split?.product}
        qtyPcs={split?.qtyPcs ?? 0}
        batches={(av.data ?? []).map((b) => (split && b.batchId === split.batchId && b.godownId === split.godownId ? { ...b, available: b.available + split.qtyPcs } : b))}
        onApply={(parts) => {
          const line = split;
          setSplit(null);
          run(() => api(`/sales-orders/${id}/lines/${line.id}/split`, { method: "POST", body: { parts } }), "Line split across batches");
        }}
      />
    </>
  );
}
