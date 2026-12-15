"use client";

import { useState } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ZodType } from "zod";
import { toast } from "sonner";
import { INFLUENCER_TYPES, labelOf, orgGodownSchema, orgRackSchema, partiesInfluencerSchema, partiesSiteSchema } from "@gc/shared";
import type { QuickAdd } from "@/components/common/entity-input";
import { FormGrid } from "@/components/common/form-fields";
import { MasterFields, type MasterField } from "@/components/common/master-page";
import { api, ApiError, newIdempotencyKey } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useFormKeys } from "@/hooks/use-form-keys";
import { QuickDialog, QuickFooter, splitTyped } from "./quick-dialog";

type Done = (row: { id: string } | null) => void;

/** A short "+ New …" form: the fields, POSTed to the endpoint, and the saved row handed back. */
function SimpleQuickForm({
  title,
  description,
  endpoint,
  schema,
  fields,
  defaults,
  done,
}: {
  title: string;
  description?: string;
  endpoint: string;
  schema: ZodType<unknown>;
  fields: MasterField[];
  defaults: Record<string, unknown>;
  done: Done;
}) {
  const [key] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const form = useForm<Record<string, unknown>>({ resolver: zodResolver(schema as never) as Resolver<Record<string, unknown>>, defaultValues: defaults });
  const values = useWatch({ control: form.control });
  const submit = form.handleSubmit(async (body) => {
    if (busy) return;
    setBusy(true);
    try {
      const row = await api<{ id: string }>(endpoint, { method: "POST", body, idempotencyKey: key });
      toast.success(`${title.replace(/^New /, "").replace(/^./, (c) => c.toUpperCase())} added`);
      done(row);
    } catch (e) {
      if (e instanceof ApiError) e.issues?.forEach((i) => form.setError(i.path as never, { message: i.message }));
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  });
  const ref = useFormKeys<HTMLFormElement>(() => void submit());
  return (
    <QuickDialog title={title} description={description} onClose={() => done(null)}>
      <form ref={ref} onSubmit={submit} className="space-y-4">
        <FormGrid>
          <MasterFields fields={fields} control={form.control} values={values} />
        </FormGrid>
        <QuickFooter onCancel={() => done(null)} busy={busy} />
      </form>
    </QuickDialog>
  );
}

// ---------------------------------------------------------------- influencer (sales documents)

export const influencerQuickAdd: QuickAdd = {
  noun: "influencer",
  perm: "party.write",
  form: ({ typed, done }) => {
    const t = splitTyped(typed);
    return (
      <SimpleQuickForm
        title="New influencer"
        description="Architect, interior designer, plumber or mason who brings the customer. Commission can be set later in CRM → Influencers."
        endpoint="/influencers"
        schema={partiesInfluencerSchema}
        fields={[
          { name: "type", label: "Type", type: "select", options: INFLUENCER_TYPES.map((x) => ({ value: x, label: labelOf(x) })), allowEmpty: false, required: true },
          { name: "name", label: "Name", type: "text", required: true },
          { name: "phone", label: "Phone", type: "tel" },
          { name: "firm", label: "Firm", type: "text" },
        ]}
        defaults={{ type: "ARCHITECT", name: t.name, phone: t.phone, firm: "", commissionPct: 0, isActive: true }}
        done={done}
      />
    );
  },
};

// ---------------------------------------------------------------- site (a customer's building site)

export function SiteQuickForm({ partyId, typed, done }: { partyId: string; typed: string; done: Done }) {
  return (
    <SimpleQuickForm
      title="New site"
      description="A building site of this customer, for site-wise orders and deliveries."
      endpoint={`/parties/${partyId}/sites`}
      schema={partiesSiteSchema}
      fields={[
        { name: "name", label: "Site name", type: "text", required: true },
        { name: "contactName", label: "Contact at site", type: "text" },
        { name: "contactPhone", label: "Contact phone", type: "tel" },
        { name: "address", label: "Address", type: "textarea" },
      ]}
      defaults={{ name: typed, address: "", contactName: "", contactPhone: "" }}
      done={done}
    />
  );
}

// ---------------------------------------------------------------- godown and rack (Super Admin)

export function GodownQuickForm({ typed, done }: { typed: string; done: Done }) {
  const { branchId, branch } = useSession();
  return (
    <SimpleQuickForm
      title="New godown"
      description={`A godown or showroom of ${branch?.name ?? "this branch"}. Racks can be added from the rack box.`}
      endpoint="/godowns"
      schema={orgGodownSchema}
      fields={[
        { name: "code", label: "Code", type: "text", required: true, placeholder: "e.g. GD2" },
        { name: "name", label: "Name", type: "text", required: true },
        { name: "isDisplay", label: "Showroom (display) godown", type: "switch" },
      ]}
      defaults={{ branchId, code: "", name: typed, isDisplay: false, isActive: true }}
      done={done}
    />
  );
}

export function RackQuickForm({ godownId, typed, done }: { godownId: string; typed: string; done: Done }) {
  return (
    <SimpleQuickForm
      title="New rack"
      endpoint="/racks"
      schema={orgRackSchema}
      fields={[
        { name: "code", label: "Rack code", type: "text", required: true, placeholder: "e.g. A1" },
        { name: "name", label: "Description", type: "text" },
      ]}
      defaults={{ godownId, code: typed.toUpperCase(), name: "", isActive: true }}
      done={done}
    />
  );
}
