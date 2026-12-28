"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CUSTOMER_TYPE_LABELS, CUSTOMER_TYPES, labelOf, partiesPartySchema, SEGMENTS, STATES, validateGstin, type PartyInput } from "@gc/shared";
import type { QuickAdd } from "@/components/common/entity-input";
import { FormGrid, SelectField, TextField, TextareaField } from "@/components/common/form-fields";
import { Button } from "@/components/ui/button";
import { api, apiGet, ApiError, newIdempotencyKey } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useFormKeys } from "@/hooks/use-form-keys";
import { QuickDialog, QuickFooter, splitTyped } from "./quick-dialog";

type PartyType = "CUSTOMER" | "SUPPLIER";
interface Saved {
  id: string;
  name: string;
  phone: string | null;
  gstin: string | null;
  city: string | null;
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/**
 * "+ New customer" / "+ New supplier": the details needed to bill them today. Credit limit, credit days, Tally
 * ledger and the rest stay on the customer's own page. Warns when the phone or GSTIN is already saved, so a walk-in
 * who came before isn't added twice.
 */
function PartyQuickForm({ type, typed, done }: { type: PartyType; typed: string; done: (row: { id: string } | null) => void }) {
  const { branch } = useSession();
  const [key] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const start = splitTyped(typed);
  const customer = type === "CUSTOMER";
  const form = useForm<PartyInput>({
    resolver: zodResolver(partiesPartySchema) as Resolver<PartyInput>,
    defaultValues: {
      type,
      segment: customer ? "RETAIL" : "DEALER",
      name: start.name,
      phone: start.phone,
      email: "",
      gstin: "",
      stateCode: branch?.stateCode ?? "33",
      city: "",
      billingAddress: "",
      shippingAddress: "",
      creditLimitPaise: 0,
      creditDays: 0,
      openingBalancePaise: 0,
      tallyLedgerName: "",
      notes: "",
      isActive: true,
    },
  });
  const phone = useWatch({ control: form.control, name: "phone" });
  const gstin = (useWatch({ control: form.control, name: "gstin" }) ?? "").trim().toUpperCase();
  const gstOk = gstin.length === 15 && validateGstin(gstin).valid;

  // a valid GSTIN says the state (place of supply)
  useEffect(() => {
    if (gstOk) form.setValue("stateCode", gstin.slice(0, 2), { shouldValidate: true });
  }, [gstOk, gstin, form]);

  // already saved? search by the last 10 digits of the phone, or by GSTIN
  const ph = digits(phone).slice(-10);
  const q = ph.length === 10 ? ph : gstOk ? gstin : "";
  const lookup = useQuery({
    queryKey: ["/parties", "already", type, q],
    queryFn: () => apiGet<{ items: Saved[] }>("/parties", { type, q, pageSize: 10 }),
    enabled: !!q,
    staleTime: 30_000,
  });
  const already = q ? lookup.data?.items.find((p) => (ph.length === 10 && digits(p.phone).endsWith(ph)) || (gstOk && p.gstin?.toUpperCase() === gstin)) : undefined;

  const submit = form.handleSubmit(async (body) => {
    if (busy) return;
    setBusy(true);
    try {
      const row = await api<Saved>("/parties", { method: "POST", body, idempotencyKey: key });
      toast.success(`${customer ? "Customer" : "Supplier"} ${row.name} added`);
      done(row);
    } catch (e) {
      if (e instanceof ApiError) e.issues?.forEach((i) => form.setError(i.path as never, { message: i.message }));
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  });
  const ref = useFormKeys<HTMLFormElement>(() => void submit());
  const gstHint = gstin ? (gstOk ? `Valid GSTIN · state ${gstin.slice(0, 2)}` : validateGstin(gstin).error) : customer ? "Optional for retail customers" : undefined;

  return (
    <QuickDialog
      title={customer ? "New customer" : "New supplier"}
      description={`Saved to ${customer ? "Customers" : "Suppliers"} and picked here. Other details can be added later on their page.`}
      onClose={() => done(null)}
    >
      <form ref={ref} onSubmit={submit} className="space-y-4">
        {already && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ios-orange/10 px-3 py-2 text-[13px]">
            <span>
              Already saved as <b>{already.name}</b>
              {[already.phone, already.city].filter(Boolean).length > 0 && <span className="text-muted-foreground"> · {[already.phone, already.city].filter(Boolean).join(" · ")}</span>}
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={() => done(already)}>
              Use {already.name}
            </Button>
          </div>
        )}
        <FormGrid>
          <TextField control={form.control} name="name" label="Name" required autoFocus={!start.name} />
          <TextField control={form.control} name="phone" label="Phone" type="tel" autoFocus={!!start.name} />
          {customer && (
            <SelectField control={form.control} name="segment" label="Segment (price list)" allowEmpty={false} options={SEGMENTS.filter((s) => s !== "CLEARANCE").map((s) => ({ value: s, label: labelOf(s) }))} />
          )}
          {customer && <SelectField control={form.control} name="customerType" label="Customer type" allowEmpty="— Not set —" options={CUSTOMER_TYPES.map((t) => ({ value: t, label: CUSTOMER_TYPE_LABELS[t] }))} />}
          <TextField control={form.control} name="city" label="City" />
          <TextField control={form.control} name="gstin" label="GSTIN" hint={gstHint} maxLength={15} />
          <SelectField control={form.control} name="stateCode" label="State (place of supply)" allowEmpty={false} options={STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))} />
          <TextareaField control={form.control} name="billingAddress" label="Address" rows={2} className="md:col-span-2" />
        </FormGrid>
        <QuickFooter onCancel={() => done(null)} busy={busy} label={customer ? "Save customer" : "Save supplier"} />
      </form>
    </QuickDialog>
  );
}

export const customerQuickAdd: QuickAdd = {
  noun: "customer",
  perm: "party.write",
  form: ({ typed, done }) => <PartyQuickForm type="CUSTOMER" typed={typed} done={done} />,
};

export const supplierQuickAdd: QuickAdd = {
  noun: "supplier",
  perm: "party.write",
  form: ({ typed, done }) => <PartyQuickForm type="SUPPLIER" typed={typed} done={done} />,
};

/** The quick add for a party box of either kind. */
export const partyQuickAdd = (type: PartyType) => (type === "CUSTOMER" ? customerQuickAdd : supplierQuickAdd);
