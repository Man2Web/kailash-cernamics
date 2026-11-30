"use client";

import { useState } from "react";
import { formatQty, type StockFilter, type StockOrder } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { DataTable } from "@/components/common/data-table";
import { EntitySelect } from "@/components/common/entity-select";
import { FieldShell, NativeSelect } from "@/components/common/form-fields";
import { StatusBadge } from "@/components/common/status-badge";
import { GodownSelect } from "@/components/inventory/pickers";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi } from "@/lib/api";

interface Row {
  id: string;
  sku: string;
  name: string;
  uomType: string;
  unitName: string | null;
  pcsPerBox: number | null;
  sqftPerBox: number | null;
  brand: { name: string };
  category: { name: string };
  size: { name: string } | null;
  saleable: number;
  reserved: number;
  available: number;
  display: number;
  damaged: number;
  inTransit: number;
  sample: number;
  availableText: string;
  belowReorder: boolean;
}

interface BrandRow {
  id: string;
  name: string;
  products: number;
  inStock: number;
  lowStock: number;
  boxes: number;
  sqft: number;
  units: number;
  reservedBoxes: number;
  reservedUnits: number;
  damagedBoxes: number;
  damagedUnits: number;
}

interface Totals {
  products: number;
  inStock: number;
  outOfStock: number;
  lowStock: number;
  boxes: number;
  sqft: number;
  units: number;
  damagedBoxes: number;
  damagedUnits: number;
}

const STOCK_LABEL: Record<StockFilter, string> = {
  IN_STOCK: "In stock",
  OUT_OF_STOCK: "Out of stock",
  LOW: "Low stock (below reorder level)",
  DAMAGED: "Has damaged stock",
  RESERVED: "Has reserved stock",
};

const ORDER_LABEL: Record<StockOrder, string> = {
  NAME_ASC: "Product A → Z",
  NAME_DESC: "Product Z → A",
  STOCK_DESC: "Most stock first",
  STOCK_ASC: "Least stock first",
  BRAND_ASC: "Brand A → Z",
};

const nf = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const q = (n: number, r: Row) => (n ? formatQty(n, r) : <span className="text-muted-foreground">—</span>);
/** "120 box · 14 nos" — boxes for tiles, units for sanitary and others. */
const boxesUnits = (boxes: number, units: number) => [boxes ? `${nf(boxes)} box` : "", units ? `${nf(units)} nos` : ""].filter(Boolean).join(" · ") || "—";

/** Stock details: every product's stock with brand / category / size / warehouse / stock filters, sorting, a brand-wise view and totals. */
export default function StockPage() {
  const [view, setView] = useState("products");
  const [brandId, setBrandId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [sizeId, setSizeId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [stock, setStock] = useState("");
  const [order, setOrder] = useState<StockOrder>("NAME_ASC");

  const categories = useApi<{ items: { id: string; name: string }[] }>("/categories", { pageSize: 200, sort: "name" });
  const sizes = useApi<{ items: { id: string; name: string }[] }>("/sizes", { pageSize: 200, sort: "name" });
  const filters = { brandId: brandId ?? undefined, categoryId: categoryId || undefined, sizeId: sizeId || undefined, godownId: godownId || undefined, stock: stock || undefined };
  const totals = useApi<Totals>("/stock/summary/totals", filters);
  const t = totals.data;

  return (
    <>
      <PageHeader title="Stock details" description="Every product's stock. Available = saleable − reserved. Click a product to see its shades, batches and racks." />

      <Section className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <FieldShell label="Brand">
            <EntitySelect<{ id: string; name: string }> endpoint="/brands" value={brandId} onChange={(id) => setBrandId(id)} getLabel={(b) => b.name} clearable placeholder="All brands" />
          </FieldShell>
          <FieldShell label="Category">
            <NativeSelect value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {(categories.data?.items ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </FieldShell>
          <FieldShell label="Size">
            <NativeSelect value={sizeId} onChange={(e) => setSizeId(e.target.value)}>
              <option value="">All sizes</option>
              {(sizes.data?.items ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </FieldShell>
          <FieldShell label="Warehouse">
            <GodownSelect value={godownId} onChange={setGodownId} placeholder="All warehouses" />
          </FieldShell>
          <FieldShell label="Stock">
            <NativeSelect value={stock} onChange={(e) => setStock(e.target.value)}>
              <option value="">All products</option>
              {(Object.keys(STOCK_LABEL) as StockFilter[]).map((k) => (
                <option key={k} value={k}>
                  {STOCK_LABEL[k]}
                </option>
              ))}
            </NativeSelect>
          </FieldShell>
          <FieldShell label="Sort by">
            <NativeSelect value={order} onChange={(e) => setOrder((e.target.value || "NAME_ASC") as StockOrder)}>
              {(Object.keys(ORDER_LABEL) as StockOrder[]).map((k) => (
                <option key={k} value={k}>
                  {ORDER_LABEL[k]}
                </option>
              ))}
            </NativeSelect>
          </FieldShell>
        </div>
      </Section>

      <dl className="mb-4 grid grid-cols-2 gap-3 text-[13px] md:grid-cols-3 xl:grid-cols-6">
        {[
          ["Products", t ? `${nf(t.products)} (${nf(t.inStock)} in stock)` : "…"],
          ["Tiles available", t ? `${nf(t.boxes)} box` : "…"],
          ["Tiles area", t ? `${nf(t.sqft)} sq ft` : "…"],
          ["Sanitary & others", t ? `${nf(t.units)} nos` : "…"],
          ["Low stock", t ? `${nf(t.lowStock)} products` : "…"],
          ["Damaged", t ? boxesUnits(t.damagedBoxes, t.damagedUnits) : "…"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-background p-3">
            <dt className="text-[12px] text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-semibold tabular">{value}</dd>
          </div>
        ))}
      </dl>

      <Tabs value={view} onValueChange={setView}>
        <TabsList className="mb-3">
          <TabsTrigger value="products">Products</TabsTrigger>
          <TabsTrigger value="brands">Brand-wise</TabsTrigger>
        </TabsList>
        <TabsContent value="products">
          <DataTable<Row>
            endpoint="/stock/summary"
            params={{ ...filters, order }}
            searchPlaceholder="Search product, SKU, brand or size…"
            rowHref={(r) => `/inventory/stock/${r.id}`}
            exportName="stock-details"
            storageKey="stock-details"
            columns={[
              {
                accessorKey: "name",
                header: "Product",
                meta: { exportValue: (r) => `${r.name} (${r.sku})` },
                cell: ({ row }) => (
                  <div className="min-w-0">
                    <div className="truncate font-medium">{row.original.name}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {row.original.sku} · {row.original.brand?.name}
                      {row.original.size ? ` · ${row.original.size.name}` : ""}
                    </div>
                  </div>
                ),
              },
              { id: "brand", header: "Brand", meta: { exportValue: (r) => r.brand?.name }, cell: ({ row }) => row.original.brand?.name ?? "—" },
              { id: "category", header: "Category", meta: { exportValue: (r) => r.category?.name }, cell: ({ row }) => row.original.category?.name ?? "—" },
              { accessorKey: "available", header: "Available", meta: { exportValue: (r) => r.availableText }, cell: ({ row }) => <span className="font-medium">{q(row.original.available, row.original)}</span> },
              { accessorKey: "saleable", header: "Saleable", meta: { exportValue: (r) => r.saleable }, cell: ({ row }) => q(row.original.saleable, row.original) },
              { accessorKey: "reserved", header: "Reserved", meta: { exportValue: (r) => r.reserved }, cell: ({ row }) => q(row.original.reserved, row.original) },
              { accessorKey: "display", header: "Display", meta: { exportValue: (r) => r.display }, cell: ({ row }) => q(row.original.display, row.original) },
              { accessorKey: "damaged", header: "Damaged", meta: { exportValue: (r) => r.damaged }, cell: ({ row }) => q(row.original.damaged, row.original) },
              { accessorKey: "inTransit", header: "In transit", meta: { exportValue: (r) => r.inTransit }, cell: ({ row }) => (row.original.inTransit ? q(row.original.inTransit, row.original) : "—") },
              { accessorKey: "sample", header: "Samples out", meta: { exportValue: (r) => r.sample }, cell: ({ row }) => (row.original.sample ? q(row.original.sample, row.original) : "—") },
              {
                id: "alert",
                header: "Alert",
                meta: { exportValue: (r) => (r.belowReorder ? "Low stock" : "") },
                cell: ({ row }) => (row.original.belowReorder ? <StatusBadge status="OVERDUE" label="Low stock" /> : null),
              },
            ]}
          />
        </TabsContent>
        <TabsContent value="brands">
          <DataTable<BrandRow>
            endpoint="/stock/summary/brands"
            params={{ ...filters, brandId: undefined }}
            searchPlaceholder="Search brand…"
            onRowClick={(b) => {
              if (b.id === "none") return;
              setBrandId(b.id);
              setView("products");
            }}
            exportName="stock-by-brand"
            storageKey="stock-by-brand"
            columns={[
              { accessorKey: "name", header: "Brand", meta: { exportValue: (b) => b.name }, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
              {
                id: "products",
                header: "Products",
                meta: { align: "right", exportValue: (b) => b.products },
                cell: ({ row }) => (
                  <span className="tabular">
                    {row.original.products} <span className="text-muted-foreground">({row.original.inStock} in stock)</span>
                  </span>
                ),
              },
              { id: "available", header: "Available", meta: { align: "right", exportValue: (b) => boxesUnits(b.boxes, b.units) }, cell: ({ row }) => <span className="font-medium tabular">{boxesUnits(row.original.boxes, row.original.units)}</span> },
              { id: "sqft", header: "Tiles area", meta: { align: "right", exportValue: (b) => b.sqft }, cell: ({ row }) => <span className="tabular">{row.original.sqft ? `${nf(row.original.sqft)} sq ft` : "—"}</span> },
              { id: "reserved", header: "Reserved", meta: { align: "right", exportValue: (b) => boxesUnits(b.reservedBoxes, b.reservedUnits) }, cell: ({ row }) => <span className="tabular">{boxesUnits(row.original.reservedBoxes, row.original.reservedUnits)}</span> },
              { id: "damaged", header: "Damaged", meta: { align: "right", exportValue: (b) => boxesUnits(b.damagedBoxes, b.damagedUnits) }, cell: ({ row }) => <span className="tabular">{boxesUnits(row.original.damagedBoxes, row.original.damagedUnits)}</span> },
              {
                id: "low",
                header: "Low stock",
                meta: { align: "right", exportValue: (b) => b.lowStock },
                cell: ({ row }) => (row.original.lowStock ? <StatusBadge status="OVERDUE" label={`${row.original.lowStock} low`} /> : "—"),
              },
            ]}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
