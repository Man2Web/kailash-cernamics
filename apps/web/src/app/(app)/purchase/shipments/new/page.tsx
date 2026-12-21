"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { SHIPMENT_MANUAL_STATUSES, SHIPMENT_STATUS_LABELS, shipmentCreateSchema, splitBoxes, toDateInput, TRANSPORT_MODE_LABELS, TRANSPORT_MODES, type TransportMode } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FieldShell, FormGrid, NativeSelect } from "@/components/common/form-fields";
import { LoadingPage } from "@/components/common/states";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isTileProduct, ProductPicker, SupplierPicker, type ProductLite } from "@/components/inventory/pickers";
import { LinesTable } from "@/components/inventory/doc-actions";
import { AddLineButton, RemoveLineButton, useLines, validate } from "@/components/inventory/line-editor";
import { useFormKeys } from "@/hooks/use-form-keys";
import { api, apiGet, ApiError, newIdempotencyKey } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Line {
  productId: string | null;
  product: ProductLite | null;
  qtyPcs: number;
  shadeCode: string;
}

const blank = (): Line => ({ productId: null, product: null, qtyPcs: 0, shadeCode: "" });
/** Pieces per box; sanitary items count one unit as one box. */
const perBox = (p: ProductLite | null) => (isTileProduct(p) && p?.pcsPerBox ? p.pcsPerBox : 1);
const toInt = (v: string) => Math.max(0, Math.trunc(Number(v) || 0));
const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** Enter a load while it is loaded at the factory (or correct one still on the way, with ?id=). */
function ShipmentForm() {
  const router = useRouter();
  const editId = useSearchParams().get("id");
  const [loading, setLoading] = useState(!!editId);
  const [loadedAt, setLoadedAt] = useState(toDateInput());
  const [supplierId, setSupplier] = useState<string | null>(null);
  const [mode, setMode] = useState<TransportMode | null>(null);
  const [status, setStatus] = useState<(typeof SHIPMENT_MANUAL_STATUSES)[number]>("DEPARTED");
  const [vehicleNo, setVehicle] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [supplierInvoiceNo, setInv] = useState("");
  const [expectedAt, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const L = useLines<Line>(blank);

  useEffect(() => {
    if (!editId) return;
    apiGet<any>(`/shipments/${editId}`)
      .then((s) => {
        setLoadedAt(toDateInput(new Date(s.loadedAt)));
        setSupplier(s.supplier.id);
        setMode(s.mode);
        setVehicle(s.vehicleNo ?? "");
        setLrNo(s.lrNo ?? "");
        setInv(s.supplierInvoiceNo ?? "");
        setExpected(s.expectedAt ? toDateInput(new Date(s.expectedAt)) : "");
        setNotes(s.notes ?? "");
        L.setLines(s.lines.map((l: any) => ({ productId: l.productId, product: l.product, qtyPcs: l.qtyPcs, shadeCode: l.shadeCode ?? "", _key: newIdempotencyKey() })));
      })
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  const totalBoxes = L.lines.reduce((a, l) => a + l.qtyPcs / perBox(l.product), 0);

  const save = async () => {
    const body = validate(shipmentCreateSchema, {
      loadedAt,
      supplierId,
      mode: mode ?? undefined,
      ...(editId ? {} : { status }),
      vehicleNo,
      lrNo,
      supplierInvoiceNo,
      expectedAt: expectedAt || null,
      notes,
      lines: L.plain().map((l) => ({ productId: l.productId, qtyPcs: l.qtyPcs, shadeCode: l.shadeCode || null })),
    });
    if (!body) return;
    setBusy(true);
    try {
      const s = editId
        ? await api<{ id: string; number: string }>(`/shipments/${editId}`, { method: "PUT", body })
        : await api<{ id: string; number: string }>("/shipments", { method: "POST", body, idempotencyKey: key });
      toast.success(editId ? `${s.number} updated` : `${s.number} saved — sales can see it on the way`);
      router.push(`/purchase/shipments/${s.id}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const ref = useFormKeys<HTMLFormElement>(save);

  if (loading) return <LoadingPage />;
  return (
    <>
      <PageHeader
        title={editId ? "Edit load" : "New load"}
        description="Enter the load while it is loaded at the factory. Nothing goes into stock until the GRN."
        back={{ href: editId ? `/purchase/shipments/${editId}` : "/purchase/shipments", label: "Shipment status" }}
      />
      <form ref={ref} onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4">
        <Section>
          <FormGrid cols={4}>
            <FieldShell label="Loaded on" required>
              <Input type="date" value={loadedAt} onChange={(e) => setLoadedAt(e.target.value)} />
            </FieldShell>
            <FieldShell label="Supplier name" required className="md:col-span-2">
              <SupplierPicker value={supplierId} onChange={(id) => setSupplier(id)} />
            </FieldShell>
            {!editId && (
              <FieldShell label="Status now">
                <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                  {SHIPMENT_MANUAL_STATUSES.map((s) => <option key={s} value={s}>{SHIPMENT_STATUS_LABELS[s]}</option>)}
                </NativeSelect>
              </FieldShell>
            )}
          </FormGrid>
          <FieldShell label="Sent by" required className="mt-4">
            <div role="radiogroup" aria-label="Sent by" className="flex flex-wrap gap-2">
              {TRANSPORT_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={cn("h-9 rounded-lg border px-4 text-[13.5px] font-medium transition-colors", mode === m ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-fill")}
                >
                  {TRANSPORT_MODE_LABELS[m]}
                </button>
              ))}
            </div>
          </FieldShell>
          <FormGrid cols={4} className="mt-4">
            <FieldShell label={mode === "TRAIN" ? "Wagon no." : mode === "SHIP" ? "Container no." : "Truck no."}>
              <Input value={vehicleNo} onChange={(e) => setVehicle(e.target.value.toUpperCase())} />
            </FieldShell>
            <FieldShell label={mode === "TRAIN" ? "RR no." : mode === "SHIP" ? "Bill of lading no." : "LR no."}>
              <Input value={lrNo} onChange={(e) => setLrNo(e.target.value.toUpperCase())} />
            </FieldShell>
            <FieldShell label="Supplier invoice no.">
              <Input value={supplierInvoiceNo} onChange={(e) => setInv(e.target.value)} />
            </FieldShell>
            <FieldShell label="Expected at Vellore">
              <Input type="date" value={expectedAt} onChange={(e) => setExpected(e.target.value)} />
            </FieldShell>
          </FormGrid>
        </Section>

        <Section title="Items loaded">
          <LinesTable head={["S.no", "Product", "Shade", "Boxes", "Pieces", ""]}>
            {L.lines.map((l, i) => {
              const tile = isTileProduct(l.product);
              const P = perBox(l.product);
              const { boxes, loose } = splitBoxes(l.qtyPcs, P);
              return (
                <tr key={l._key} className="border-b border-border/60 align-top">
                  <td className="w-10 p-2 pt-4 text-center tabular text-muted-foreground">{i + 1}</td>
                  <td className="min-w-60 p-2"><ProductPicker value={l.productId} onChange={(id, p) => L.update(l._key, { productId: id, product: p })} /></td>
                  <td className="w-28 p-2">
                    {tile ? <Input aria-label="Shade" placeholder="If known" value={l.shadeCode} onChange={(e) => L.update(l._key, { shadeCode: e.target.value.toUpperCase() })} /> : <div className="pt-2 text-muted-foreground">—</div>}
                  </td>
                  <td className="w-28 p-2">
                    <Input type="number" inputMode="numeric" aria-label="Boxes" className="tabular" value={boxes || ""} placeholder={tile ? "box" : (l.product?.unitName ?? "qty")} onChange={(e) => L.update(l._key, { qtyPcs: toInt(e.target.value) * P + loose })} />
                    {tile && loose > 0 && <div className="mt-1 text-[11.5px] text-muted-foreground">+ {loose} loose pcs</div>}
                  </td>
                  <td className="w-28 p-2">
                    {tile ? (
                      <>
                        <Input type="number" inputMode="numeric" aria-label="Pieces" className="tabular" value={l.qtyPcs || ""} placeholder="pcs" onChange={(e) => L.update(l._key, { qtyPcs: toInt(e.target.value) })} />
                        <div className="mt-1 text-[11.5px] text-muted-foreground">{P} pcs/box</div>
                      </>
                    ) : (
                      <div className="pt-2 text-muted-foreground">—</div>
                    )}
                  </td>
                  <td className="p-2"><RemoveLineButton onClick={() => L.remove(l._key)} /></td>
                </tr>
              );
            })}
            <tr className="bg-fill/60 font-semibold">
              <td colSpan={3} className="p-2 text-right text-[12.5px] text-muted-foreground">Total</td>
              <td className="p-2 tabular">{fmt(totalBoxes)} boxes</td>
              <td colSpan={2} />
            </tr>
          </LinesTable>
          <div className="mt-3">
            <AddLineButton onClick={L.add} />
          </div>
        </Section>

        <Section title="Notes">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything sales should know about this load" aria-label="Notes" />
        </Section>

        <div className="flex justify-end gap-2">
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : editId ? "Save changes" : "Save load"}</Button>
        </div>
      </form>
    </>
  );
}

export default function NewShipmentPage() {
  return (
    <Suspense>
      <ShipmentForm />
    </Suspense>
  );
}
