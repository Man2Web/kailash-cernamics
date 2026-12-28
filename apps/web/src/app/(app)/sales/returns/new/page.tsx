"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { formatDate } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell, NativeSelect } from "@/components/common/form-fields";
import { EntitySelect } from "@/components/common/entity-select";
import { ErrorState, LoadingRows } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fmtQty, type ProductLite, QtyInput } from "@/components/sales/sales-kit";
import { useFormKeys } from "@/hooks/use-form-keys";
import { api, useApi } from "@/lib/api";

interface SourceRow {
  id: string;
  number: string;
  date: string;
  orderNo: string | null;
  party: { name: string; phone: string | null } | null;
}

interface Source {
  number: string;
  challanId?: string;
  invoiceId?: string;
  lines: { id: string; product: ProductLite; batch: { batchNo: string; shadeCode: string } | null; qtyPcs: number; leftPcs: number }[];
}

function ReturnForm() {
  const router = useRouter();
  const params = useSearchParams();
  const challanId = params.get("challanId");
  const [from, setFrom] = useState<string | null>(challanId ? `delivery-${challanId}` : null);
  const src = useApi<Source>(from ? `/sales-returns/sources/${from}` : null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [to, setTo] = useState<Record<string, "SALEABLE" | "DAMAGED">>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setQty({});
    setTo({});
  }, [from]);

  const save = async () => {
    const lines = Object.entries(qty)
      .filter(([, q]) => q > 0)
      .map(([lineId, qtyPcs]) => ({ lineId, qtyPcs, toStockType: to[lineId] ?? "SALEABLE" }));
    if (!src.data || !lines.length) return toast.error("Enter the quantity returned on at least one line");
    setSaving(true);
    try {
      const { challanId, invoiceId } = src.data;
      const r = await api<{ id: string; number: string }>("/sales-returns", { method: "POST", body: { challanId, invoiceId, reason: reason || null, lines } });
      toast.success(`Return ${r.number} saved. Stock is updated`);
      router.push(`/sales/returns/${r.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  };
  const ref = useFormKeys<HTMLFormElement>(save);

  return (
    <form ref={ref} onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <Section className="max-w-xl">
        <FieldShell label="Delivery the goods came back from" required hint="Older sales that were billed here are listed by their invoice number">
          <EntitySelect<SourceRow>
            endpoint="/sales-returns/sources"
            value={from}
            onChange={(id) => setFrom(id)}
            getLabel={(s) => `${s.number} · ${s.party?.name ?? ""}`}
            getDescription={(s) => [formatDate(s.date), s.orderNo && `order ${s.orderNo}`, s.party?.phone].filter(Boolean).join(" · ")}
            placeholder="Search customer, phone, challan or order number…"
          />
        </FieldShell>
      </Section>
      {src.isLoading && from ? (
        <LoadingRows />
      ) : src.isError ? (
        <ErrorState error={src.error} retry={() => src.refetch()} />
      ) : (
        src.data && (
          <Section title={`Items on ${src.data.number}`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <th className="py-2">Product</th>
                    <th className="py-2 text-right">Sent</th>
                    <th className="py-2 pr-4 text-right">Can come back</th>
                    <th className="py-2">Returned</th>
                    <th className="py-2">Back to</th>
                  </tr>
                </thead>
                <tbody>
                  {src.data.lines.map((l) => (
                    <tr key={l.id} className="border-b border-border/60">
                      <td className="py-2">
                        <div className="font-medium">{l.product.name}</div>
                        <div className="text-[12px] text-muted-foreground">
                          {l.product.sku}
                          {l.batch && l.batch.batchNo !== "DEFAULT" ? ` · shade ${l.batch.shadeCode}` : ""}
                        </div>
                      </td>
                      <td className="py-2 text-right tabular">{fmtQty(l.qtyPcs, l.product)}</td>
                      <td className="py-2 pr-4 text-right tabular">{fmtQty(l.leftPcs, l.product)}</td>
                      <td className="py-2 pr-2">
                        {/* broken tiles come back as loose pieces whatever the product's sale rule */}
                        <QtyInput product={{ ...l.product, allowLooseSale: true }} qtyPcs={qty[l.id] ?? 0} disabled={l.leftPcs <= 0} onChange={(n) => setQty((s) => ({ ...s, [l.id]: Math.min(l.leftPcs, n) }))} />
                      </td>
                      <td className="py-2">
                        <NativeSelect aria-label="Back to" className="h-8 w-32" value={to[l.id] ?? "SALEABLE"} onChange={(e) => setTo((s) => ({ ...s, [l.id]: e.target.value as "SALEABLE" | "DAMAGED" }))}>
                          <option value="SALEABLE">Saleable</option>
                          <option value="DAMAGED">Damaged</option>
                        </NativeSelect>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <FieldShell label="Reason" className="mt-4">
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. broken in transit, excess quantity" />
            </FieldShell>
            <Button type="submit" className="mt-4" disabled={saving}>
              {saving ? "Saving…" : "Save return (Ctrl+S)"}
            </Button>
          </Section>
        )
      )}
    </form>
  );
}

export default function NewReturnPage() {
  return (
    <>
      <PageHeader title="New return" back={{ href: "/sales/returns", label: "Returns" }} description="Goods a customer sent back. They go into saleable or damaged stock; no amounts are recorded." />
      <Suspense>
        <ReturnForm />
      </Suspense>
    </>
  );
}
