"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorState, LoadingRows } from "@/components/common/states";
import { FieldShell } from "@/components/common/form-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { fmtQty, type ProductLite, QtyInput } from "@/components/sales/sales-kit";
import { api, useApi } from "@/lib/api";

interface OrderLite {
  id: string;
  number: string;
  party: { name: string };
  lines: { id: string; product: ProductLite; batch: { batchNo: string; shadeCode: string } | null; reservedPcs: number }[];
}

/**
 * Puts reserved goods of an order on the godown's dispatch list, in full or in part. Opened for one item (lineId),
 * only that item is filled in; the others start at 0.
 */
export function SendToDispatchDialog({ orderId, lineId, onClose, onSent }: { orderId: string; lineId?: string; onClose: () => void; onSent: () => void }) {
  const q = useApi<OrderLite>(`/sales-orders/${orderId}`);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = (q.data?.lines ?? []).filter((l) => l.reservedPcs > 0);
  useEffect(() => {
    if (q.data) setQty(Object.fromEntries(q.data.lines.map((l) => [l.id, !lineId || l.id === lineId ? l.reservedPcs : 0])));
  }, [q.data, lineId]);

  const send = async () => {
    const body = { notes: notes.trim() || null, lines: lines.filter((l) => qty[l.id] > 0).map((l) => ({ orderLineId: l.id, qtyPcs: qty[l.id] })) };
    if (!body.lines.length) return toast.error("Enter the quantity to send on at least one item");
    setBusy(true);
    try {
      await api(`/sales-orders/${orderId}/dispatch`, { method: "POST", body });
      toast.success(`${q.data?.number}: sent to the dispatch list`);
      onSent();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send to dispatch");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Send to dispatch{q.data ? ` · ${q.data.number}` : ""}</DialogTitle>
          <DialogDescription>{q.data ? `${q.data.party.name}. ` : ""}Whatever you leave out stays reserved for the customer.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <LoadingRows />
        ) : q.isError ? (
          <ErrorState error={q.error} retry={() => q.refetch()} />
        ) : !lines.length ? (
          <p className="text-[13px] text-muted-foreground">Everything on this order is already sent to dispatch.</p>
        ) : (
          <div className="space-y-4">
            <ul className="divide-y divide-border text-[13px]">
              {lines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">{l.product.name}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {l.product.sku}
                      {l.batch && l.batch.batchNo !== "DEFAULT" ? ` · shade ${l.batch.shadeCode}` : ""} · {fmtQty(l.reservedPcs, l.product)} reserved
                    </div>
                  </div>
                  <QtyInput product={l.product} qtyPcs={qty[l.id] ?? 0} onChange={(n) => setQty((s) => ({ ...s, [l.id]: Math.min(n, l.reservedPcs) }))} />
                </li>
              ))}
            </ul>
            <FieldShell label="Note for the godown">
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
            </FieldShell>
          </div>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={send} disabled={busy || !lines.length}>
            {busy ? "Sending…" : "Send to dispatch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
