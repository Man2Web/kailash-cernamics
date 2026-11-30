"use client";

import Link from "next/link";
import { use } from "react";
import { formatDate, formatINR, labelOf, splitBoxes } from "@gc/shared";
import { InfoGrid, PageHeader, Section } from "@/components/common/page-header";
import { ErrorState, LoadingPage } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { DocActionButton, LinesTable } from "@/components/inventory/doc-actions";
import { useApi } from "@/lib/api";
import { useSession } from "@/lib/session";

interface Grn {
  id: string;
  number: string;
  date: string;
  status: string;
  truckNo: string | null;
  containerNo: string | null;
  supplierInvoiceNo: string | null;
  lrNo: string | null;
  invoiceQtyBoxes: number | null;
  freightPaise: number;
  unloadingPaise: number;
  otherChargesPaise: number;
  allocationBasis: string;
  totalValuePaise: number;
  supplier: { name: string; gstin: string | null };
  godown: { name: string };
  po: { id: string; number: string } | null;
  lines: {
    id: string;
    batchNo: string;
    shadeCode: string;
    caliber: string;
    grade: string;
    qtyPcs: number;
    damagedPcs: number;
    ratePaise: number;
    landedRatePaise?: number;
    amountPaise: number;
    text: string;
    rack: { code: string } | null;
    godown: { name: string };
    product: { sku: string; name: string; uomType: string; pcsPerBox: number | null };
  }[];
}

/** Boxes for the box column: tiles by pieces per box, other items one unit per box. */
const boxesOf = (l: Grn["lines"][number]) => (l.product.uomType === "PIECE_BOX_AREA" && l.product.pcsPerBox ? l.qtyPcs / l.product.pcsPerBox : l.qtyPcs);
const formatBoxCount = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export default function GrnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const q = useApi<Grn>(`/grns/${id}`);
  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const g = q.data;
  const write = can("purchase.write");
  // The GRN shows no prices (client's choice); freight and charges are still listed.
  const totalBoxes = g.lines.reduce((a, l) => a + boxesOf(l), 0);
  const totalPcs = g.lines.reduce((a, l) => a + l.qtyPcs, 0);
  return (
    <>
      <PageHeader
        title={g.number}
        description={g.supplier.name}
        back={{ href: "/purchase/grn", label: "GRN" }}
        actions={
          <>
            <StatusBadge status={g.status} />
            {write && g.status === "DRAFT" && <DocActionButton path={`/grns/${id}/post`} label="Post stock" confirmText="Post this GRN? Stock and batch landed cost will update." invalidate={["/grns", "/stock", "/purchase-orders"]} />}
            {write && g.status === "POSTED" && (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/purchase/invoices/new?grnId=${id}`}>Enter purchase invoice</Link>
              </Button>
            )}
            {write && g.status !== "CANCELLED" && <DocActionButton path={`/grns/${id}/cancel`} label="Cancel GRN" variant="secondary" confirmText="Cancel this GRN? Posted stock will be reversed." invalidate={["/grns", "/stock", "/purchase-orders"]} />}
          </>
        }
      />
      <Section className="mb-4">
        <InfoGrid
          items={[
            { label: "Date", value: formatDate(g.date) },
            { label: "Default warehouse", value: g.godown.name },
            { label: "Purchase order", value: g.po ? <Link className="text-tint hover:underline" href={`/purchase/orders/${g.po.id}`}>{g.po.number}</Link> : "Direct" },
            { label: "Invoice no.", value: g.supplierInvoiceNo },
            { label: "LR no.", value: g.lrNo },
            { label: "Truck", value: g.truckNo },
            { label: "Container", value: g.containerNo },
            {
              label: "Total qty in invoice",
              value:
                g.invoiceQtyBoxes == null ? null : (
                  <span className={Math.abs(totalBoxes - g.invoiceQtyBoxes) < 0.005 ? undefined : "text-ios-orange"}>
                    {g.invoiceQtyBoxes} boxes{Math.abs(totalBoxes - g.invoiceQtyBoxes) < 0.005 ? "" : ` (received ${formatBoxCount(totalBoxes)})`}
                  </span>
                ),
            },
            { label: "Freight", value: g.freightPaise ? formatINR(g.freightPaise) : null },
            { label: "Unloading", value: g.unloadingPaise ? formatINR(g.unloadingPaise) : null },
            { label: "Other charges", value: g.otherChargesPaise ? formatINR(g.otherChargesPaise) : null },
            { label: "Charges spread by", value: labelOf(g.allocationBasis) },
            { label: "Supplier GSTIN", value: g.supplier.gstin },
          ]}
        />
      </Section>
      <Section title="Items">
        <LinesTable head={["S.no", "Product name", "Product code", "Batch", "Rack", "Qty in box", "Qty in pcs", "Warehouse", "Damaged pcs"]}>
          {g.lines.map((l, i) => {
            const tile = l.product.uomType === "PIECE_BOX_AREA";
            const loose = tile && l.product.pcsPerBox ? splitBoxes(l.qtyPcs, l.product.pcsPerBox).loose : 0;
            return (
              <tr key={l.id} className="border-b border-border/60">
                <td className="p-2 text-center tabular text-muted-foreground">{i + 1}</td>
                <td className="p-2 font-medium">{l.product.name}</td>
                <td className="p-2 font-mono text-[12.5px]">{l.product.sku}</td>
                <td className="p-2">{tile ? <span>{l.batchNo || "?"} · Shade <b>{l.shadeCode || "?"}</b> · Cal {l.caliber || "?"} · {labelOf(l.grade)}</span> : "—"}</td>
                <td className="p-2">{l.rack?.code ?? "—"}</td>
                <td className="p-2 tabular">{Math.floor(boxesOf(l))}{loose ? <span className="text-muted-foreground"> + {loose} pcs</span> : null}</td>
                <td className="p-2 tabular">{l.qtyPcs.toLocaleString("en-IN")}</td>
                <td className="p-2">{l.godown.name}</td>
                <td className="p-2 tabular">{l.damagedPcs ? <span className="text-ios-red">{l.damagedPcs} pcs</span> : "—"}</td>
              </tr>
            );
          })}
          <tr className="bg-fill/60 font-semibold">
            <td colSpan={5} className="p-2 text-right text-[12.5px] text-muted-foreground">Total</td>
            <td className="p-2 tabular">{formatBoxCount(totalBoxes)}</td>
            <td className="p-2 tabular">{totalPcs.toLocaleString("en-IN")}</td>
            <td colSpan={2} />
          </tr>
        </LinesTable>
      </Section>
    </>
  );
}
