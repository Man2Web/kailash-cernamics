"use client";

import { use } from "react";
import Link from "next/link";
import { formatDate } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { StatusBadge } from "@/components/common/status-badge";
import { ErrorState, LoadingPage } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { fmtQty } from "@/components/sales/sales-kit";
import { useApi } from "@/lib/api";

export default function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<any>(`/sales-returns/${id}`);
  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const r = q.data;
  return (
    <>
      <PageHeader
        back={{ href: "/sales/returns", label: "Returns" }}
        title={r.number}
        description={`${r.party?.name} · ${formatDate(r.date)}${r.invoice ? ` · billed on invoice ${r.invoice.number}` : ""}`}
        actions={
          r.challan && (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/sales/challans/${r.challan.id}`}>Delivery {r.challan.number}</Link>
            </Button>
          )
        }
      />
      <Section title="Returned items">
        <ul className="divide-y divide-border text-[13px]">
          {r.lines.map((l: any) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2">
              <div>
                <div className="font-medium">{l.product.name}</div>
                <div className="text-[12px] text-muted-foreground">
                  {l.product.sku}
                  {l.batch && l.batch.batchNo !== "DEFAULT" ? ` · shade ${l.batch.shadeCode}` : ""}
                </div>
              </div>
              <span className="flex items-center gap-3">
                <StatusBadge status={l.toStockType} />
                <span className="tabular">{fmtQty(l.qtyPcs, l.product)}</span>
              </span>
            </li>
          ))}
        </ul>
        {r.reason && <p className="mt-3 text-[13px] text-muted-foreground">Reason: {r.reason}</p>}
      </Section>
    </>
  );
}
