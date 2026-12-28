"use client";

import Link from "next/link";
import { useState } from "react";
import { formatDate, formatQty, labelOf } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell, FormGrid, NativeSelect } from "@/components/common/form-fields";
import { EntitySelect } from "@/components/common/entity-select";
import { EmptyState, ErrorState, LoadingPage } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { useApi } from "@/lib/api";

interface Totals {
  saleable: number;
  reserved: number;
  display: number;
  damaged: number;
  available: number;
}

interface Check {
  product: { id: string; sku: string; name: string; uomType: string; unitName: string | null; pcsPerBox: number | null; sqftPerBox: number | null; brand: { name: string } | null; size: { name: string } | null };
  totals: Totals & { availableText: string; availableArea?: string | null };
  batches: {
    batch: { id: string; batchNo: string; shadeCode: string; caliber: string; grade: string };
    totals: Totals;
    availableText: string;
    availableArea?: string | null;
    locations: { godown: { name: string }; rack: { code: string } | null; stockType: string; qtyPcs: number; text: string }[];
  }[];
  breakages: {
    damagedPcs: number;
    damagedText: string;
    totalPcs: number;
    totalText: string;
    count: number;
    recent: { id: string; number: string; date: string; stage: string; text: string; reason: string; godown: string; batchNo: string; shadeCode: string }[];
  };
}

interface Named {
  id: string;
  name: string;
}

interface ProductOption extends Named {
  sku: string;
  brand?: { name: string } | null;
  series?: { name: string } | null;
  size?: { name: string } | null;
}

/** Brand → size → product, then the product's available stock, batches and breakages. No prices. */
export default function CheckStockPage() {
  const [brandId, setBrandId] = useState<string | null>(null);
  const [sizeId, setSizeId] = useState("");
  const [productId, setProductId] = useState<string | null>(null);
  const sizes = useApi<Named[]>("/stock/check/sizes", { brandId: brandId ?? undefined });

  return (
    <>
      <PageHeader title="Check stock" description="Pick a brand and size, then the product, to see what is in stock." />
      <Section className="mb-4">
        <FormGrid cols={3}>
          <FieldShell label="Brand">
            <EntitySelect<Named>
              endpoint="/brands"
              value={brandId}
              onChange={(id) => {
                setBrandId(id);
                setSizeId("");
                setProductId(null);
              }}
              getLabel={(b) => b.name}
              clearable
              placeholder="All brands"
            />
          </FieldShell>
          <FieldShell label="Size">
            <NativeSelect
              value={sizeId}
              onChange={(e) => {
                setSizeId(e.target.value);
                setProductId(null);
              }}
            >
              <option value="">{sizes.isLoading ? "Loading…" : "All sizes"}</option>
              {(sizes.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </FieldShell>
          <FieldShell label="Product">
            <EntitySelect<ProductOption>
              endpoint="/products"
              params={{ brandId: brandId ?? undefined, sizeId: sizeId || undefined, isActive: "true" }}
              value={productId}
              onChange={(id) => setProductId(id)}
              getLabel={(p) => p.name}
              getDescription={(p) => [p.sku, p.brand?.name, p.series?.name, p.size?.name].filter(Boolean).join(" · ")}
              clearable
              placeholder="Search name or code…"
            />
          </FieldShell>
        </FormGrid>
      </Section>

      {productId ? <Result productId={productId} /> : <EmptyState title="Choose a product" description="Its available stock, batches and breakages show here." />}
    </>
  );
}

function Result({ productId }: { productId: string }) {
  const q = useApi<Check>(`/stock/check/${productId}`);
  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const { product: p, totals, batches, breakages } = q.data;
  const fmt = (n: number) => (n ? formatQty(n, p) : "—");

  return (
    <div className="space-y-4">
      <Section
        title={p.name}
        actions={
          <Button asChild variant="secondary" size="sm">
            <Link href={`/inventory/stock/${p.id}`}>Full stock detail</Link>
          </Button>
        }
      >
        <p className="-mt-2 mb-3 text-[13px] text-muted-foreground">{[p.sku, p.brand?.name, p.size?.name].filter(Boolean).join(" · ")}</p>
        <div className="rounded-lg bg-fill/60 p-4">
          <div className="text-[12px] font-medium text-muted-foreground">Available</div>
          <div className="text-2xl font-semibold tabular">{totals.availableText}</div>
          {totals.availableArea && <div className="text-[13px] text-muted-foreground tabular">{totals.availableArea}</div>}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
          {[
            ["Saleable", totals.saleable],
            ["Reserved", totals.reserved],
            ["Showroom display", totals.display],
            ["Damaged", totals.damaged],
          ].map(([label, n]) => (
            <div key={label as string} className="rounded-md border border-border p-2.5">
              <dt className="text-[12px] text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular">{fmt(n as number)}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Batch">
        {!batches.length ? (
          <EmptyState title="No stock" description="Nothing of this product is in stock in this branch." />
        ) : (
          <ul className="space-y-3">
            {batches.map((b) => {
              const plain = b.batch.batchNo === "DEFAULT";
              return (
                <li key={b.batch.id} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold">{plain ? "Stock" : `Batch ${b.batch.batchNo}`}</div>
                      {!plain && (
                        <div className="text-[12.5px] text-muted-foreground">
                          Shade {b.batch.shadeCode} · Caliber {b.batch.caliber} · {labelOf(b.batch.grade)}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular">{b.availableText}</div>
                      <div className="text-[12px] text-muted-foreground">available</div>
                    </div>
                  </div>
                  <ul className="mt-2 divide-y divide-border/60 text-[13px]">
                    {b.locations.map((l, i) => (
                      <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <span>
                          {l.godown.name}
                          {l.rack ? ` · Rack ${l.rack.code}` : ""}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="tabular">{l.text}</span>
                          <StatusBadge status={l.stockType} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        title="Breakages"
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/inventory/breakage">All breakage entries</Link>
          </Button>
        }
      >
        <dl className="grid grid-cols-2 gap-3 text-[13px]">
          <div className="rounded-md border border-border p-2.5">
            <dt className="text-[12px] text-muted-foreground">Damaged stock now</dt>
            <dd className="font-medium tabular">{breakages.damagedPcs ? breakages.damagedText : "—"}</dd>
          </div>
          <div className="rounded-md border border-border p-2.5">
            <dt className="text-[12px] text-muted-foreground">Broken so far</dt>
            <dd className="font-medium tabular">{breakages.totalPcs ? `${breakages.totalText} · ${breakages.count} ${breakages.count === 1 ? "entry" : "entries"}` : "—"}</dd>
          </div>
        </dl>
        {breakages.recent.length > 0 && (
          <ul className="mt-3 divide-y divide-border/60 text-[13px]">
            {breakages.recent.map((e) => (
              <li key={e.id} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {formatDate(e.date)} · {labelOf(e.stage)}
                  </span>
                  <span className="tabular text-ios-red">{e.text}</span>
                </div>
                <div className="text-[12.5px] text-muted-foreground">
                  {e.number} · {e.godown}
                  {e.batchNo !== "DEFAULT" ? ` · Batch ${e.batchNo} (shade ${e.shadeCode})` : ""}
                  {e.reason ? ` · ${e.reason}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
