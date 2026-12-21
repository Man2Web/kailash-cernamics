"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { GRADES, labelOf, purchaseGrnSchema, splitBoxes, toDateInput } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell, FormGrid, MoneyInput, NativeSelect } from "@/components/common/form-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { GodownSelect, isTileProduct, ProductPicker, RackSelect, SupplierPicker, type ProductLite } from "@/components/inventory/pickers";
import { LinesTable } from "@/components/inventory/doc-actions";
import { AddLineButton, RemoveLineButton, useLines, validate } from "@/components/inventory/line-editor";
import { useFormKeys } from "@/hooks/use-form-keys";
import { api, apiGet, ApiError, newIdempotencyKey } from "@/lib/api";
import { VariantSelect } from "@/components/purchase/variant-select";
import { cn } from "@/lib/utils";

interface Line {
  poLineId: string | null;
  productId: string | null;
  product: ProductLite | null;
  /** sanitary/CP colour variant (stocked as its own lot) */
  variantId: string | null;
  batchNo: string;
  shadeCode: string;
  caliber: string;
  grade: (typeof GRADES)[number];
  /** warehouse this line goes into; null = the default warehouse */
  godownId: string | null;
  rackId: string | null;
  qtyPcs: number;
  damagedPcs: number;
}

// No rates on the GRN screen: the API costs each line from its PO line or the product's last purchase.
const blank = (): Line => ({ poLineId: null, productId: null, product: null, variantId: null, batchNo: "", shadeCode: "", caliber: "", grade: "STANDARD", godownId: null, rackId: null, qtyPcs: 0, damagedPcs: 0 });

/** Pieces per box for the box column; sanitary items count one unit as one box. */
const perBox = (p: ProductLite | null) => (isTileProduct(p) && p?.pcsPerBox ? p.pcsPerBox : 1);
const toInt = (v: string) => Math.max(0, Math.trunc(Number(v) || 0));
const formatBoxCount = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

function GrnForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const shipmentId = sp.get("shipmentId");
  const poId = sp.get("poId");
  const [shipmentNumber, setShipmentNumber] = useState<string | null>(null);
  const [date, setDate] = useState(toDateInput());
  const [supplierId, setSupplier] = useState<string | null>(null);
  const [supplierInvoiceNo, setInv] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [truckNo, setTruck] = useState("");
  const [containerNo, setContainer] = useState("");
  const [invoiceQtyBoxes, setInvoiceQty] = useState("");
  const [godownId, setGodownId] = useState("");
  const [freightPaise, setFreight] = useState(0);
  const [unloadingPaise, setUnloading] = useState(0);
  const [otherChargesPaise, setOther] = useState(0);
  const [allocationBasis, setBasis] = useState<"VALUE" | "WEIGHT">("VALUE");
  const [poNumber, setPoNumber] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  // the line added from the keyboard, so its product box gets the focus
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const L = useLines<Line>(blank);

  useEffect(() => {
    if (!poId) return;
    apiGet<any>(`/purchase-orders/${poId}`)
      .then((po) => {
        setSupplier(po.supplier.id);
        setPoNumber(po.number);
        const lines: Line[] = po.lines
          .filter((l: any) => l.qtyPcs > l.receivedPcs)
          .map((l: any) => ({ ...blank(), poLineId: l.id, productId: l.productId, product: l.product, qtyPcs: l.qtyPcs - l.receivedPcs }));
        if (lines.length) L.setLines(lines.map((l) => ({ ...l, _key: newIdempotencyKey() })));
      })
      .catch((e) => toast.error(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poId]);

  // Receiving a factory load from Shipment status: supplier, vehicle, LR and items come from the load.
  useEffect(() => {
    if (!shipmentId) return;
    apiGet<any>(`/shipments/${shipmentId}`)
      .then((s) => {
        setSupplier(s.supplier.id);
        setShipmentNumber(s.number);
        if (s.mode === "ROAD") setTruck(s.vehicleNo ?? "");
        else setContainer(s.vehicleNo ?? "");
        setLrNo(s.lrNo ?? "");
        setInv(s.supplierInvoiceNo ?? "");
        setInvoiceQty(String(Math.round(s.totalBoxes)));
        const lines: Line[] = s.lines.map((l: any) => ({ ...blank(), productId: l.productId, product: l.product, qtyPcs: l.qtyPcs, shadeCode: l.shadeCode ?? "" }));
        if (lines.length) L.setLines(lines.map((l) => ({ ...l, _key: newIdempotencyKey() })));
      })
      .catch((e) => toast.error(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipmentId]);

  // Changing the default warehouse moves every line that still follows it; a rack only belongs to its own warehouse.
  const setGodown = (id: string) => {
    L.setLines((ls) => ls.map((l) => (!l.godownId || l.godownId === godownId ? { ...l, godownId: null, rackId: id === godownId ? l.rackId : null } : l)));
    setGodownId(id);
  };
  const lineGodown = (l: Line) => l.godownId || godownId;

  const addLine = () => {
    const k = newIdempotencyKey();
    L.setLines((ls) => [...ls, { ...blank(), _key: k }]);
    setFocusKey(k);
  };

  const totalPcs = L.lines.reduce((a, l) => a + l.qtyPcs, 0);
  const totalBoxes = L.lines.reduce((a, l) => a + l.qtyPcs / perBox(l.product), 0);
  const invoiceBoxes = invoiceQtyBoxes === "" ? null : toInt(invoiceQtyBoxes);
  const boxGap = invoiceBoxes === null ? 0 : Math.round((totalBoxes - invoiceBoxes) * 100) / 100;

  const save = async (post: boolean) => {
    const body = validate(purchaseGrnSchema, {
      supplierId,
      poId,
      shipmentId,
      godownId,
      date,
      supplierInvoiceNo,
      lrNo,
      truckNo,
      containerNo,
      invoiceQtyBoxes: invoiceBoxes,
      freightPaise,
      unloadingPaise,
      otherChargesPaise,
      allocationBasis,
      lines: L.plain().map(({ product: _p, ...l }) => l),
    });
    if (!body) return;
    const missing = L.lines.findIndex((l) => isTileProduct(l.product) && (!l.batchNo || !l.shadeCode || !l.caliber));
    if (post && missing >= 0) {
      toast.error(`Line ${missing + 1}: enter batch no, shade and caliber for tiles`);
      return;
    }
    if (post && boxGap !== 0 && !confirm(`Received ${formatBoxCount(totalBoxes)} boxes but the supplier invoice says ${invoiceBoxes}. Post this GRN anyway?`)) return;
    setBusy(true);
    try {
      const grn = await api<{ id: string; number: string }>("/grns", { method: "POST", body, idempotencyKey: key });
      if (post) await api(`/grns/${grn.id}/post`, { method: "POST", body: {} });
      toast.success(post ? `${grn.number} posted — stock updated` : `${grn.number} saved as draft`);
      router.push(`/purchase/grn/${grn.id}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const ref = useFormKeys<HTMLFormElement>(() => save(false));

  // Enter in the last field of the last line adds a new line instead of jumping to the charges below.
  // Runs in the capture phase so it wins over the form-wide Enter handling of useFormKeys.
  const onLastRowKey = (e: React.KeyboardEvent<HTMLTableRowElement>) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const fields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([disabled]), select:not([disabled])")).filter((el) => el.offsetParent !== null);
    if (fields.length && e.target === fields[fields.length - 1]) {
      e.preventDefault();
      e.stopPropagation();
      addLine();
    }
  };

  const head = ["S.no", "Product name", "Product code", "Batch", "Rack", "Qty in box", "Qty in pcs", "Warehouse", "Damaged pcs", ""];

  return (
    <>
      <PageHeader title="New GRN" description={shipmentNumber ? `Receiving load ${shipmentNumber}${poNumber ? ` · ${poNumber}` : ""}` : poNumber ? `Against ${poNumber}` : "Direct receipt (no PO)"} back={{ href: "/purchase/grn", label: "GRN" }} />
      <form ref={ref} onSubmit={(e) => { e.preventDefault(); save(true); }} className="space-y-4">
        <Section>
          <FormGrid cols={4}>
            <FieldShell label="Date">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </FieldShell>
            <FieldShell label="Supplier name" required>
              <SupplierPicker value={supplierId} onChange={(id) => setSupplier(id)} />
            </FieldShell>
            <FieldShell label="Invoice no.">
              <Input value={supplierInvoiceNo} onChange={(e) => setInv(e.target.value)} placeholder="Supplier invoice no." />
            </FieldShell>
            <FieldShell label="LR no.">
              <Input value={lrNo} onChange={(e) => setLrNo(e.target.value.toUpperCase())} placeholder="Lorry receipt no." />
            </FieldShell>
            <FieldShell label="Truck no.">
              <Input value={truckNo} onChange={(e) => setTruck(e.target.value.toUpperCase())} placeholder="TN 38 AB 1234" />
            </FieldShell>
            <FieldShell label="Container no.">
              <Input value={containerNo} onChange={(e) => setContainer(e.target.value.toUpperCase())} />
            </FieldShell>
            <FieldShell label="Total qty in invoice (boxes)">
              <Input type="number" inputMode="numeric" min={0} className="tabular" value={invoiceQtyBoxes} onChange={(e) => setInvoiceQty(e.target.value === "" ? "" : String(toInt(e.target.value)))} placeholder="Boxes on the invoice" />
            </FieldShell>
            <FieldShell label="Default warehouse" required>
              <GodownSelect value={godownId} onChange={setGodown} />
            </FieldShell>
          </FormGrid>
        </Section>

        <Section title="Items details">
          <LinesTable head={head}>
            {L.lines.map((l, i) => {
              const tile = isTileProduct(l.product);
              const P = perBox(l.product);
              const { boxes, loose } = splitBoxes(l.qtyPcs, P);
              const last = i === L.lines.length - 1;
              return (
                <tr key={l._key} className="border-b border-border/60 align-top" onKeyDownCapture={last ? onLastRowKey : undefined}>
                  <td className="w-10 p-2 pt-4 text-center tabular text-muted-foreground">{i + 1}</td>
                  <td className="w-60 p-2">
                    <ProductPicker
                      value={l.productId}
                      autoFocus={l._key === focusKey}
                      onChange={(id, p) => L.update(l._key, { productId: id, product: p, variantId: null })}
                    />
                  </td>
                  <td className="w-28 p-2 pt-4 font-mono text-[12.5px] whitespace-nowrap">{l.product?.sku ?? <span className="text-muted-foreground">—</span>}</td>
                  <td className="w-64 p-2">
                    {tile ? (
                      <div className="grid grid-cols-2 gap-1">
                        <Input aria-label="Batch no" placeholder="Batch no" value={l.batchNo} onChange={(e) => L.update(l._key, { batchNo: e.target.value })} />
                        <Input aria-label="Shade" placeholder="Shade" value={l.shadeCode} onChange={(e) => L.update(l._key, { shadeCode: e.target.value.toUpperCase() })} />
                        <Input aria-label="Caliber" placeholder="Caliber" value={l.caliber} onChange={(e) => L.update(l._key, { caliber: e.target.value.toUpperCase() })} />
                        <NativeSelect aria-label="Grade" value={l.grade} onChange={(e) => L.update(l._key, { grade: e.target.value as Line["grade"] })}>
                          {GRADES.map((g) => <option key={g} value={g}>{labelOf(g)}</option>)}
                        </NativeSelect>
                      </div>
                    ) : (
                      <VariantSelect productId={l.productId} value={l.variantId} onChange={(id) => L.update(l._key, { variantId: id })} />
                    )}
                  </td>
                  <td className="w-28 p-2"><RackSelect godownId={lineGodown(l)} value={l.rackId} onChange={(id) => L.update(l._key, { rackId: id })} emptyLabel="No rack" /></td>
                  <td className="w-24 p-2">
                    <Input
                      type="number"
                      inputMode="numeric"
                      aria-label="Quantity in boxes"
                      className="tabular"
                      value={boxes || ""}
                      placeholder={tile ? "box" : (l.product?.unitName ?? "qty")}
                      onChange={(e) => L.update(l._key, { qtyPcs: toInt(e.target.value) * P + loose })}
                    />
                    {tile && loose > 0 && <div className="mt-1 text-[11.5px] text-muted-foreground">+ {loose} loose pcs</div>}
                  </td>
                  <td className="w-24 p-2">
                    <Input
                      type="number"
                      inputMode="numeric"
                      aria-label="Quantity in pieces"
                      className="tabular"
                      value={l.qtyPcs || ""}
                      placeholder={tile ? "pcs" : (l.product?.unitName ?? "qty")}
                      onChange={(e) => L.update(l._key, { qtyPcs: toInt(e.target.value) })}
                    />
                    {tile && <div className="mt-1 text-[11.5px] text-muted-foreground">{P} pcs/box</div>}
                  </td>
                  <td className="w-40 p-2">
                    {godownId ? (
                      <GodownSelect
                        value={lineGodown(l)}
                        onChange={(id) => L.update(l._key, { godownId: id === godownId ? null : id || null, rackId: null })}
                        placeholder="Warehouse"
                      />
                    ) : (
                      <div className="pt-2 text-[12px] text-muted-foreground">Choose the default warehouse</div>
                    )}
                  </td>
                  <td className="w-24 p-2">
                    <Input type="number" inputMode="numeric" aria-label="Damaged pieces" className="tabular" value={l.damagedPcs || ""} placeholder="pcs" onChange={(e) => L.update(l._key, { damagedPcs: toInt(e.target.value) })} />
                  </td>
                  <td className="p-2"><RemoveLineButton onClick={() => L.remove(l._key)} /></td>
                </tr>
              );
            })}
            <tr className="bg-fill/60 font-semibold">
              <td colSpan={5} className="p-2 text-right text-[12.5px] text-muted-foreground">Total</td>
              <td className="p-2 tabular">{formatBoxCount(totalBoxes)}</td>
              <td className="p-2 tabular">{totalPcs.toLocaleString("en-IN")}</td>
              <td colSpan={3} />
            </tr>
          </LinesTable>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <AddLineButton onClick={addLine} />
            {invoiceBoxes !== null && (
              <p className={cn("text-[13px] tabular", boxGap === 0 ? "text-ios-green" : "text-ios-orange")} role="status">
                {boxGap === 0
                  ? `Matches the invoice: ${invoiceBoxes} boxes`
                  : `Received ${formatBoxCount(totalBoxes)} boxes, invoice says ${invoiceBoxes} (${boxGap > 0 ? `${formatBoxCount(boxGap)} extra` : `${formatBoxCount(-boxGap)} short`})`}
              </p>
            )}
          </div>
        </Section>

        <Section title="Freight & charges">
          <FormGrid cols={4}>
            <FieldShell label="Freight"><MoneyInput value={freightPaise} onChange={setFreight} /></FieldShell>
            <FieldShell label="Unloading"><MoneyInput value={unloadingPaise} onChange={setUnloading} /></FieldShell>
            <FieldShell label="Other charges"><MoneyInput value={otherChargesPaise} onChange={setOther} /></FieldShell>
            <FieldShell label="Spread charges by">
              <NativeSelect value={allocationBasis} onChange={(e) => setBasis(e.target.value as "VALUE" | "WEIGHT")}>
                <option value="VALUE">Value</option>
                <option value="WEIGHT">Weight</option>
              </NativeSelect>
            </FieldShell>
          </FormGrid>
        </Section>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button type="submit" disabled={busy}>{busy ? "Posting…" : "Save & post stock"}</Button>
        </div>
      </form>
    </>
  );
}

export default function NewGrnPage() {
  return (
    <Suspense>
      <GrnForm />
    </Suspense>
  );
}
