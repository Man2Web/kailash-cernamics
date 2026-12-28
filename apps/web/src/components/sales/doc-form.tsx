"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Truck, Warehouse } from "lucide-react";
import { formatIndian, type OrderRoute, stateName, toDateInput } from "@gc/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Section } from "@/components/common/page-header";
import { FieldShell, MoneyInput } from "@/components/common/form-fields";
import { useDraft, useFormKeys } from "@/hooks/use-form-keys";
import { cn } from "@/lib/utils";
import { useSession } from "@/lib/session";
import {
  CustomerFields,
  emptyLine,
  isTileProduct,
  LinesEditor,
  linesPayload,
  SalesConflict,
  salesSave,
  SplitDialog,
  TotalsPanel,
  useDocTotals,
  useInterState,
  useParty,
  type EditLine,
  type ShortageInfo,
} from "./sales-kit";

export interface DocFormValues {
  partyId: string | null;
  siteId: string | null;
  influencerId: string | null;
  date: string;
  deliveryDate?: string;
  notes: string;
  /** orders only: what the customer asked us to hold, and for how many days from the order date */
  customerHoldNote?: string;
  customerHoldDays?: string;
  transportPaise: number;
  loadingPaise: number;
  lines: EditLine[];
}

export function emptyDoc(): DocFormValues {
  return { partyId: null, siteId: null, influencerId: null, date: toDateInput(new Date()), notes: "", transportPaise: 0, loadingPaise: 0, lines: [emptyLine()] };
}

/** Boxes, sq ft and units on the order so far. */
function QtyPanel({ lines }: { lines: EditLine[] }) {
  let boxes = 0;
  let sqft = 0;
  let units = 0;
  for (const l of lines) {
    if (!l.product) continue;
    if (isTileProduct(l.product) && l.product.pcsPerBox) {
      boxes += l.qtyPcs / l.product.pcsPerBox;
      sqft += (l.qtyPcs * (l.product.sqftPerBox ?? 0)) / l.product.pcsPerBox;
    } else units += l.qtyPcs;
  }
  const row = (label: string, v: number, digits: number) => (
    <div className="flex justify-between gap-4 py-1">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular">{formatIndian(v, Number.isInteger(v) ? 0 : digits)}</span>
    </div>
  );
  return (
    <div className="rounded-xl bg-card p-4 text-[13.5px] shadow-card">
      {row("Items", lines.filter((l) => l.productId && l.qtyPcs > 0).length, 0)}
      {row("Tiles (boxes)", boxes, 2)}
      {sqft > 0 && row("Sq ft", sqft, 1)}
      {units > 0 && row("Sanitary & others (units)", units, 0)}
    </div>
  );
}

function RouteButton({ icon: Icon, label, hint, disabled, onClick }: { icon: typeof Truck; label: string; hint: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button type="button" className="h-auto justify-start gap-3 px-4 py-2.5 text-left" disabled={disabled} onClick={onClick}>
      <Icon className="size-5" />
      <span>
        <span className="block text-[15px] font-semibold">{label}</span>
        <span className="block text-[12px] font-normal opacity-85">{hint}</span>
      </span>
    </Button>
  );
}

const ORDER_SAVED: Record<OrderRoute, (no?: string) => string> = {
  DRAFT: (no) => `Order ${no} saved as draft`,
  RESERVE: (no) => `Order ${no} saved. Stock reserved for the customer`,
  DISPATCH: (no) => `Order ${no} sent to dispatch`,
};

/**
 * Keyboard-first editor for sales orders and invoices: customer + site, product search, shade picker
 * with free boxes per batch, boxes + loose pcs. An order has no amounts and is either reserved for the
 * customer or sent to dispatch; an invoice has live GST totals. Enter → next field, Ctrl+S saves.
 */
export function DocForm({ kind, initial, docId }: { kind: "order" | "invoice"; initial: DocFormValues; docId?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { can, on } = useSession();
  const [v, setV] = useState<DocFormValues>(initial);
  const [saving, setSaving] = useState(false);
  const [shortage, setShortage] = useState<ShortageInfo | null>(null);
  const party = useParty(v.partyId);
  const { interState, placeOfSupply } = useInterState(party.data);
  const totals = useDocTotals(v.lines, interState, v.transportPaise + v.loadingPaise);
  const draft = useDraft(docId ? null : `sales-${kind}`, v);
  const setLines = (fn: (l: EditLine[]) => EditLine[]) => setV((s) => ({ ...s, lines: fn(s.lines) }));
  const base = kind === "order" ? "/sales-orders" : "/invoices";
  const page = kind === "order" ? "/sales/orders" : "/sales/invoices";

  const order = kind === "order";

  /** where it goes: an order's route, or for an invoice DRAFT or POST */
  const save = async (to: OrderRoute | "POST") => {
    if (!v.partyId) return toast.error("Pick a customer");
    const lines = linesPayload(v.lines);
    if (!lines.length) return toast.error("Add at least one line with quantity");
    setSaving(true);
    try {
      const body = {
        partyId: v.partyId,
        siteId: v.siteId,
        influencerId: v.influencerId,
        date: v.date ? new Date(`${v.date}T12:00:00+05:30`) : undefined,
        deliveryDate: v.deliveryDate ? new Date(`${v.deliveryDate}T12:00:00+05:30`) : undefined,
        notes: v.notes || null,
        ...(order
          ? {
              route: to,
              customerHoldNote: v.customerHoldNote?.trim() || null,
              customerHoldDays: v.customerHoldDays ? Number(v.customerHoldDays) : null,
              lines: lines.map(({ productId, batchId, godownId, qtyPcs }) => ({ productId, batchId, godownId, qtyPcs })),
            }
          : { post: to === "POST", transportPaise: v.transportPaise, loadingPaise: v.loadingPaise, lines }),
      };
      const saved = await salesSave<{ id: string; status: string; number?: string }>(docId ? `${base}/${docId}` : base, docId ? "PATCH" : "POST", body);
      draft.clear();
      qc.invalidateQueries();
      toast.success(order ? ORDER_SAVED[to as OrderRoute](saved.number) : to === "POST" ? `Invoice ${saved.number} posted` : "Invoice saved as draft");
      router.push(`${page}/${saved.id}`);
    } catch (e) {
      if (e instanceof SalesConflict) {
        setShortage(e.body);
        toast.warning(e.message);
      } else toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const ref = useFormKeys<HTMLFormElement>(() => save("DRAFT"));
  const shortLine = shortage ? v.lines.find((l) => l.productId === shortage.productId && !l.batchId) ?? v.lines.find((l) => l.productId === shortage.productId) : null;
  const restored = !docId ? draft.load() : null;

  return (
    <form ref={ref} onSubmit={(e) => (e.preventDefault(), save("DRAFT"))} className={cn("grid gap-4", order ? "lg:grid-cols-[1fr_260px] xl:grid-cols-[1fr_320px]" : "lg:grid-cols-[1fr_320px]")}>
      <div className="min-w-0 space-y-4">
        {restored && JSON.stringify(restored) !== JSON.stringify(v) && v.lines.every((l) => !l.productId) && (
          <div className="flex items-center justify-between rounded-lg bg-ios-blue/10 px-3 py-2 text-[13px]">
            <span>You have an unsaved {kind} draft.</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => setV(restored)}>
              Restore
            </Button>
          </div>
        )}
        <Section>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <CustomerFields
              partyId={v.partyId}
              siteId={v.siteId}
              influencerId={v.influencerId}
              onChange={(c) => setV((s) => ({ ...s, ...c }))}
            />
            <FieldShell label={order ? "Order date" : "Invoice date"} hint={!order && party.data ? `Place of supply: ${stateName(placeOfSupply)} (${interState ? "IGST" : "CGST + SGST"})` : undefined}>
              <Input type="date" value={v.date} onChange={(e) => setV((s) => ({ ...s, date: e.target.value }))} />
            </FieldShell>
            {order && (
              <FieldShell label="Delivery date">
                <Input type="date" value={v.deliveryDate ?? ""} onChange={(e) => setV((s) => ({ ...s, deliveryDate: e.target.value }))} />
              </FieldShell>
            )}
            {order && (
              <>
                <FieldShell label="Customer hold" hint="If the customer asked you to keep the goods, e.g. site not ready">
                  <Input value={v.customerHoldNote ?? ""} onChange={(e) => setV((s) => ({ ...s, customerHoldNote: e.target.value }))} placeholder="e.g. Customer asked to hold" />
                </FieldShell>
                <FieldShell label="Hold for (days)" hint="Counted from the order date">
                  <Input type="number" inputMode="numeric" min={1} max={365} className="tabular" value={v.customerHoldDays ?? ""} onChange={(e) => setV((s) => ({ ...s, customerHoldDays: e.target.value.replace(/\D/g, "") }))} placeholder="Days" />
                </FieldShell>
              </>
            )}
          </div>
        </Section>
        <Section title="Items">
          <LinesEditor lines={v.lines} setLines={setLines} partyId={v.partyId} interState={interState} showPrice={!order} />
        </Section>
        <Section>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {!order && (
              <>
                <FieldShell label="Transport">
                  <MoneyInput value={v.transportPaise} onChange={(p) => setV((s) => ({ ...s, transportPaise: p }))} />
                </FieldShell>
                <FieldShell label="Loading / unloading">
                  <MoneyInput value={v.loadingPaise} onChange={(p) => setV((s) => ({ ...s, loadingPaise: p }))} />
                </FieldShell>
              </>
            )}
            <FieldShell label="Notes" className="md:col-span-3">
              <Textarea rows={2} value={v.notes} onChange={(e) => setV((s) => ({ ...s, notes: e.target.value }))} />
            </FieldShell>
          </div>
        </Section>
      </div>
      <div className="space-y-3 lg:sticky lg:top-20 lg:self-start">
        {order ? <QtyPanel lines={v.lines} /> : <TotalsPanel t={{ ...totals, chargesPaise: v.transportPaise + v.loadingPaise }} interState={interState} />}
        <div className="flex flex-col gap-2">
          {order ? (
            <>
              <RouteButton icon={Warehouse} label="Reserve" hint="Hold the stock for this customer" disabled={saving || !can("order.write")} onClick={() => save("RESERVE")} />
              {on("sales.challans") && <RouteButton icon={Truck} label="Dispatch" hint="Send it to the godown's dispatch list" disabled={saving || !can("order.write")} onClick={() => save("DISPATCH")} />}
            </>
          ) : (
            <Button type="button" disabled={saving || !can("invoice.write")} onClick={() => save("POST")}>
              Save & post invoice
            </Button>
          )}
          <Button type="submit" variant="secondary" disabled={saving}>
            {saving ? "Saving…" : "Save draft (Ctrl+S)"}
          </Button>
        </div>
      </div>
      <SplitDialog
        open={!!shortage}
        onClose={() => setShortage(null)}
        product={shortLine?.product}
        qtyPcs={shortage?.qtyPcs ?? 0}
        batches={shortage?.batches ?? []}
        onApply={(parts) => {
          if (shortLine) {
            setLines((ls) =>
              ls.flatMap((l) => (l.key === shortLine.key ? parts.map((p) => ({ ...l, key: Math.random().toString(36).slice(2), batchId: p.batchId, godownId: p.godownId, qtyPcs: p.qtyPcs })) : [l])),
            );
            toast.info("Line split across batches. Save again.");
          }
          setShortage(null);
        }}
      />
    </form>
  );
}
