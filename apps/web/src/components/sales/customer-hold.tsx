"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatDate, salesOrderHoldSchema } from "@gc/shared";
import { Section } from "@/components/common/page-header";
import { FieldShell } from "@/components/common/form-fields";
import { validate } from "@/components/inventory/line-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
const istDay = (d: Date) => Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS);

/** Days left on a customer hold counted from the order date (negative = overdue); null when no days were set. */
export function holdDaysLeft(orderDate: string | Date, days: number | null | undefined): number | null {
  if (!days) return null;
  return istDay(new Date(orderDate)) + days - istDay(new Date());
}

export function holdUntil(orderDate: string | Date, days: number): Date {
  return new Date((istDay(new Date(orderDate)) + days) * DAY_MS - IST_OFFSET_MS);
}

/** "5 days left", "Last day today", "3 days over" — red once the hold has run out. */
export function HoldLeft({ daysLeft, className }: { daysLeft: number | null; className?: string }) {
  if (daysLeft === null) return <span className={cn("text-muted-foreground", className)}>No hold days</span>;
  const text = daysLeft > 1 ? `${daysLeft} days left` : daysLeft === 1 ? "1 day left" : daysLeft === 0 ? "Last day today" : `${-daysLeft} ${daysLeft === -1 ? "day" : "days"} over`;
  return <span className={cn("font-medium tabular", daysLeft < 0 ? "text-ios-red" : daysLeft <= 2 ? "text-ios-orange" : "text-ios-green", className)}>{text}</span>;
}

/** Edit what the customer asked (e.g. "Customer asked to hold, site not ready") and for how many days. */
export function CustomerHoldDialog({
  open,
  onClose,
  orderId,
  orderNo,
  note,
  days,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  orderId: string;
  orderNo: string;
  note: string | null;
  days: number | null;
  onSaved: () => void;
}) {
  const [n, setN] = useState(note ?? "");
  const [d, setD] = useState(days ? String(days) : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setN(note ?? "");
    setD(days ? String(days) : "");
  }, [open, note, days]);

  const save = async () => {
    const body = validate(salesOrderHoldSchema, { customerHoldNote: n.trim() || null, customerHoldDays: d ? Number(d) : null });
    if (!body) return;
    setBusy(true);
    try {
      await api(`/sales-orders/${orderId}/hold`, { method: "PATCH", body });
      toast.success(`Hold saved for ${orderNo}`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the hold");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Customer hold · {orderNo}</DialogTitle>
          <DialogDescription>What the customer asked and how many days to keep the reserved stock, counted from the order date.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FieldShell label="Description">
            <Textarea rows={3} value={n} onChange={(e) => setN(e.target.value)} placeholder="e.g. Customer asked to hold, site not ready" />
          </FieldShell>
          <FieldShell label="Hold for (days)">
            <Input type="number" inputMode="numeric" min={1} max={365} className="tabular" value={d} onChange={(e) => setD(e.target.value.replace(/\D/g, ""))} placeholder="Days" />
          </FieldShell>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save hold"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The order page's view of the customer hold, with an Edit button while the order is open. */
export function CustomerHoldSection({ order, canEdit, onSaved }: { order: { id: string; number: string; date: string; status: string; customerHoldNote: string | null; customerHoldDays: number | null }; canEdit: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const editable = canEdit && !["CANCELLED", "COMPLETED"].includes(order.status);
  const has = !!order.customerHoldNote || !!order.customerHoldDays;
  if (!has && !editable) return null;
  return (
    <Section
      title="Customer hold"
      actions={
        editable && (
          <Button size="sm" variant="secondary" className="h-7" onClick={() => setOpen(true)}>
            {has ? "Edit" : "Add hold"}
          </Button>
        )
      }
    >
      {has ? (
        <div className="space-y-1 text-[13px]">
          {order.customerHoldNote && <p className="whitespace-pre-line">{order.customerHoldNote}</p>}
          {order.customerHoldDays ? (
            <p className="text-muted-foreground">
              Hold {order.customerHoldDays} {order.customerHoldDays === 1 ? "day" : "days"}, until {formatDate(holdUntil(order.date, order.customerHoldDays))} ·{" "}
              <HoldLeft daysLeft={holdDaysLeft(order.date, order.customerHoldDays)} />
            </p>
          ) : (
            <p className="text-muted-foreground">No number of days set</p>
          )}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">No hold. Add one if the customer asked you to keep the goods for some days.</p>
      )}
      <CustomerHoldDialog open={open} onClose={() => setOpen(false)} orderId={order.id} orderNo={order.number} note={order.customerHoldNote} days={order.customerHoldDays} onSaved={onSaved} />
    </Section>
  );
}
