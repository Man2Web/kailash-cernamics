"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { formatDate, formatIndian, toDateInput } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell } from "@/components/common/form-fields";
import { EmptyState, ErrorState, LoadingRows } from "@/components/common/states";
import { SupplierPicker } from "@/components/inventory/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi } from "@/lib/api";
import { exportToExcel } from "@/lib/export";

interface DayRow {
  date: string;
  grnCount: number;
  grnNumbers: string[];
  suppliers: string[];
  designCount: number;
  boxes: number;
  pcs: number;
  damagedPcs: number;
  designs: { productId: string; name: string; sku: string; boxes: number; pcs: number }[];
}
interface DesignRow {
  productId: string;
  sku: string;
  name: string;
  brand: string | null;
  size: string | null;
  boxes: number;
  pcs: number;
  damagedPcs: number;
  grnCount: number;
  dayCount: number;
}
interface Report {
  byDate: DayRow[];
  byDesign: DesignRow[];
  totals: { boxes: number; pcs: number; damagedPcs: number; grnCount: number; designCount: number };
}

const num = (n: number) => formatIndian(n, Number.isInteger(n) ? 0 : 2);
const th = "h-9 px-2 text-left text-[12px] font-medium whitespace-nowrap text-muted-foreground";
const thR = `${th} text-right`;

/** Goods received per day in boxes, and the total by design, for a period (posted GRNs only). */
export default function GrnDateWisePage() {
  const monthStart = toDateInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12));
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(toDateInput());
  const [supplierId, setSupplier] = useState<string | null>(null);
  const [tab, setTab] = useState("date");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const q = useApi<Report>("/grns/date-wise", { from: `${from}T00:00:00+05:30`, to: `${to}T00:00:00+05:30`, supplierId: supplierId ?? undefined });
  const r = q.data;

  const toggle = (d: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(d)) n.delete(d);
    else n.add(d);
    return n;
  });

  const doExport = () => {
    if (!r) return;
    if (tab === "date") {
      exportToExcel(
        `grn-date-wise-${from}-to-${to}`,
        [
          { header: "Date", key: "date" },
          { header: "GRNs", key: "grns", width: 30 },
          { header: "Suppliers", key: "suppliers", width: 30 },
          { header: "Designs", key: "designCount" },
          { header: "Total boxes", key: "boxes" },
          { header: "Damaged pcs", key: "damagedPcs" },
        ],
        r.byDate.map((d) => ({ date: formatDate(d.date), grns: d.grnNumbers.join(", "), suppliers: d.suppliers.join(", "), designCount: d.designCount, boxes: d.boxes, damagedPcs: d.damagedPcs })),
      );
    } else {
      exportToExcel(
        `grn-by-design-${from}-to-${to}`,
        [
          { header: "Design", key: "name", width: 30 },
          { header: "Code", key: "sku", width: 18 },
          { header: "Brand", key: "brand" },
          { header: "Size", key: "size" },
          { header: "Total boxes", key: "boxes" },
          { header: "Pieces", key: "pcs" },
          { header: "GRNs", key: "grnCount" },
          { header: "Days", key: "dayCount" },
        ],
        r.byDesign.map((d) => ({ ...d })),
      );
    }
  };

  return (
    <>
      <PageHeader title="GRN date-wise report" description="Goods received (posted GRNs) per day in boxes, and the total by design. Damaged-on-receipt pieces are not counted in boxes." />
      <Section className="mb-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <FieldShell label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></FieldShell>
          <FieldShell label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></FieldShell>
          <FieldShell label="Supplier" className="md:w-72"><SupplierPicker value={supplierId} onChange={(id) => setSupplier(id)} /></FieldShell>
          <Button variant="secondary" onClick={doExport} disabled={!r || (tab === "date" ? !r.byDate.length : !r.byDesign.length)}>
            <Download className="size-4" /> Excel
          </Button>
        </div>
        {r && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Total boxes", num(r.totals.boxes)],
              ["GRNs", num(r.totals.grnCount)],
              ["Designs", num(r.totals.designCount)],
              ["Damaged pcs", num(r.totals.damagedPcs)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-fill/60 p-3">
                <div className="text-[12px] text-muted-foreground">{label}</div>
                <div className="text-[18px] font-semibold tabular">{value}</div>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="date">By date (total boxes)</TabsTrigger>
          <TabsTrigger value="design">Total by design</TabsTrigger>
        </TabsList>
        <Section>
          {q.isLoading ? (
            <LoadingRows />
          ) : q.isError ? (
            <ErrorState error={q.error} retry={() => q.refetch()} />
          ) : !r?.byDate.length ? (
            <EmptyState title="No goods received in this period" description="Only posted GRNs are counted." />
          ) : (
            <>
              <TabsContent value="date">
                <div className="overflow-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="border-b border-border">
                        <th className={th}>Date</th>
                        <th className={th}>GRNs</th>
                        <th className={th}>Suppliers</th>
                        <th className={thR}>Designs</th>
                        <th className={thR}>Total boxes</th>
                        <th className={thR}>Damaged pcs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.byDate.map((d) => (
                        <Fragment key={d.date}>
                          <tr className="cursor-pointer border-b border-border/60 hover:bg-fill/50" onClick={() => toggle(d.date)}>
                            <td className="h-9 px-2 font-medium whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                {open.has(d.date) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                                {formatDate(d.date)}
                              </span>
                            </td>
                            <td className="px-2">{d.grnNumbers.join(", ")}</td>
                            <td className="px-2">{d.suppliers.join(", ")}</td>
                            <td className="px-2 text-right tabular">{d.designCount}</td>
                            <td className="px-2 text-right font-semibold tabular">{num(d.boxes)}</td>
                            <td className="px-2 text-right tabular">{d.damagedPcs ? num(d.damagedPcs) : "—"}</td>
                          </tr>
                          {open.has(d.date) &&
                            d.designs.map((x) => (
                              <tr key={x.productId} className="border-b border-border/40 bg-fill/30 text-[12.5px]">
                                <td />
                                <td colSpan={3} className="px-2 py-1.5">{x.name} <span className="text-muted-foreground">· {x.sku}</span></td>
                                <td className="px-2 text-right tabular">{num(x.boxes)}</td>
                                <td />
                              </tr>
                            ))}
                        </Fragment>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="h-9 px-2" colSpan={4}>Total</td>
                        <td className="px-2 text-right tabular">{num(r.totals.boxes)}</td>
                        <td className="px-2 text-right tabular">{r.totals.damagedPcs ? num(r.totals.damagedPcs) : "—"}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </TabsContent>
              <TabsContent value="design">
                <div className="overflow-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="border-b border-border">
                        <th className={th}>Design</th>
                        <th className={th}>Brand / size</th>
                        <th className={thR}>Total boxes</th>
                        <th className={thR}>Pieces</th>
                        <th className={thR}>GRNs</th>
                        <th className={thR}>Days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.byDesign.map((d) => (
                        <tr key={d.productId} className="border-b border-border/60">
                          <td className="h-9 px-2"><span className="font-medium">{d.name}</span> <span className="text-muted-foreground">· {d.sku}</span></td>
                          <td className="px-2">{[d.brand, d.size].filter(Boolean).join(" · ") || "—"}</td>
                          <td className="px-2 text-right font-semibold tabular">{num(d.boxes)}</td>
                          <td className="px-2 text-right tabular">{num(d.pcs)}</td>
                          <td className="px-2 text-right tabular">{d.grnCount}</td>
                          <td className="px-2 text-right tabular">{d.dayCount}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="h-9 px-2" colSpan={2}>Total</td>
                        <td className="px-2 text-right tabular">{num(r.totals.boxes)}</td>
                        <td colSpan={3} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </TabsContent>
            </>
          )}
        </Section>
      </Tabs>
    </>
  );
}
