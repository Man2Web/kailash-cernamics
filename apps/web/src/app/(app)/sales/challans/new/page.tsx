"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { formatDate } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell } from "@/components/common/form-fields";
import { EntitySelect } from "@/components/common/entity-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";

/** Only for goods billed before orders went straight to dispatch; an order gets its challan from "Dispatch". */
function OldInvoiceChallan() {
  const router = useRouter();
  const [invoiceId, setInvoiceId] = useState<string | null>(useSearchParams().get("invoiceId"));
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!invoiceId) return toast.error("Pick an invoice");
    setSaving(true);
    try {
      const c = await api<{ id: string; number: string }>("/challans", { method: "POST", body: { invoiceId, notes: notes || null } });
      toast.success(`Challan ${c.number} created`);
      router.push(`/sales/challans/${c.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader title="Challan for an old invoice" back={{ href: "/sales/challans", label: "Dispatch details" }} description="For goods billed earlier and not delivered yet. Everything still to be delivered on the invoice goes on the challan." />
      <Section className="max-w-xl space-y-4">
        <FieldShell label="Invoice" required>
          <EntitySelect<any>
            endpoint="/challans/invoices"
            value={invoiceId}
            onChange={(id) => setInvoiceId(id)}
            getLabel={(i) => `${i.number} · ${i.party?.name ?? ""}`}
            getDescription={(i) => [formatDate(i.date), i.party?.phone].filter(Boolean).join(" · ")}
            placeholder="Search invoice number or customer…"
          />
        </FieldShell>
        <FieldShell label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FieldShell>
        <Button onClick={save} disabled={saving}>
          {saving ? "Creating…" : "Create challan"}
        </Button>
      </Section>
    </>
  );
}

export default function NewChallanPage() {
  return (
    <Suspense>
      <OldInvoiceChallan />
    </Suspense>
  );
}
