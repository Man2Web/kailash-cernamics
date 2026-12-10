"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileSpreadsheet } from "lucide-react";
import { formatDateTime, formatINR, GRADES, labelOf } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { DataTable } from "@/components/common/data-table";
import { FieldShell, MoneyInput, NativeSelect } from "@/components/common/form-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isTileProduct, ProductPicker, QtyInput, RackSelect, type ProductLite } from "@/components/inventory/pickers";
import { AddLineButton, RemoveLineButton, useLines } from "@/components/inventory/line-editor";
import { GodownQuickForm } from "@/components/quick-add/simple";
import { useDraft, useFormKeys, useUnsavedGuard } from "@/hooks/use-form-keys";
import { api, ApiError, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

type Grade = (typeof GRADES)[number];

interface Line {
  productId: string | null;
  product: ProductLite | null;
  rackId: string | null;
  shade: string;
  caliber: string;
  grade: Grade;
  batchNo: string;
  qtyPcs: number;
  costPerBoxPaise: number | null;
}

interface Godown {
  id: string;
  code: string;
  name: string;
  isDisplay: boolean;
}

interface ImportResult {
  committed?: boolean;
  errorCount: number;
  results: { errors: string[]; notes: string[] }[];
}

interface LedgerRow {
  id: string;
  postedAt: string;
  qtyPcs: number;
  text: string;
  ratePaise?: number;
  byName: string | null;
  product: {
    sku: string;
    name: string;
    pcsPerBox: number | null;
    uomType: string;
  };
  batch: { batchNo: string; shadeCode: string; caliber: string; grade: string };
  godown: { name: string };
  rack: { code: string } | null;
}

const blank = (): Line => ({
  productId: null,
  product: null,
  rackId: null,
  shade: "",
  caliber: "",
  grade: "STANDARD",
  batchNo: "",
  qtyPcs: 0,
  costPerBoxPaise: null,
});
const DRAFT_KEY = "opening-stock";

/** The import speaks in Excel column names; say them the way the screen does. */
const plain = (msg: string) =>
  msg
    .replace(/shade_code/g, "Shade")
    .replace(/^caliber/, "Caliber")
    .replace(/batch_no/g, "Batch no.")
    .replace(/loose_pcs/g, "loose pcs")
    .replace(/landed_cost_per_box/g, "Cost per box")
    .replace(/ for tiles$/, "");

/**
 * Inventory → Opening stock: the stock the shop already had before this system, typed in godown by godown. Lines go
 * through the same checks and stock-ledger posting as the Excel opening stock import (one load per batch per godown).
 */
export default function OpeningStockPage() {
  const { can, branchId } = useSession();
  return (
    <>
      <PageHeader
        title="Opening stock"
        description="Stock already in your godowns before you started using this system. Count one godown at a time and enter each shade once; later corrections go through a stock adjustment."
        actions={
          <Button asChild variant="secondary">
            <Link href="/settings/import?kind=opening-stock">
              <FileSpreadsheet className="size-4" /> Load from Excel
            </Link>
          </Button>
        }
      />
      <div className="space-y-4">
        {can("stock.adjust") && <EntryForm branchId={branchId} />}
        <Section title="Loaded so far">
          <LoadedList branchId={branchId} />
        </Section>
      </div>
    </>
  );
}

/** A small label over one box of a line card. */
function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <div className="text-[12px] font-medium text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

function useGodowns(branchId: string) {
  return useApi<{ items: Godown[] }>(branchId ? "/godowns" : null, {
    branchId,
    isActive: "true",
    pageSize: 200,
  });
}

function EntryForm({ branchId }: { branchId: string }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const showCost = can("cost.read");
  const godowns = useGodowns(branchId);
  const [godownId, setGodownId] = useState("");
  // "+ New godown": what was typed in the godown box, while its form is open
  const [addingGodown, setAddingGodown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const L = useLines<Line>(blank);
  const draft = useDraft<{ godownId: string; lines: typeof L.lines }>(DRAFT_KEY, { godownId, lines: L.lines });
  const dirty = L.lines.some((l) => l.productId);
  useUnsavedGuard(dirty);

  // bring back lines typed before a reload or a dropped connection
  useEffect(() => {
    const d = draft.load();
    if (d?.lines?.some((l) => l.productId)) {
      L.setLines(d.lines);
      setGodownId(d.godownId ?? "");
      toast.info("Restored the lines you hadn't saved");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // one godown: pick it straight away
  const list = godowns.data?.items ?? [];
  useEffect(() => {
    if (!godownId && list.length === 1) setGodownId(list[0].id);
  }, [list, godownId]);
  const godown = list.find((g) => g.id === godownId);

  const totals = useMemo(() => {
    let boxes = 0;
    let loose = 0;
    let units = 0;
    let lines = 0;
    for (const l of L.lines) {
      if (!l.product || !l.qtyPcs) continue;
      lines++;
      const P = l.product.pcsPerBox;
      if (isTileProduct(l.product) && P) {
        boxes += Math.floor(l.qtyPcs / P);
        loose += l.qtyPcs % P;
      } else units += l.qtyPcs;
    }
    return { lines, boxes, loose, units };
  }, [L.lines]);

  const save = async () => {
    if (busy) return;
    if (!godownId) return toast.error("Pick the godown first");
    const filled = L.lines.filter((l) => l.productId || l.qtyPcs);
    if (!filled.length) return toast.error("Add at least one line");
    // the checks the screen can make itself, before asking the server
    const local: Record<string, string[]> = {};
    for (const l of filled) {
      const e: string[] = [];
      if (!l.productId) e.push("Pick the product");
      if (!(l.qtyPcs > 0)) e.push("Enter the quantity");
      if (isTileProduct(l.product)) {
        if (!l.shade.trim()) e.push("Shade is required");
        if (!l.caliber.trim()) e.push("Caliber is required");
      }
      if (e.length) local[l._key] = e;
    }
    setErrors(local);
    if (Object.keys(local).length) return toast.error("Some lines need fixing");

    const rows = filled.map((l) => {
      const tile = isTileProduct(l.product) && !!l.product?.pcsPerBox;
      const P = tile ? l.product!.pcsPerBox! : 1;
      return {
        product_id: l.productId,
        godown_id: godownId,
        rack_id: l.rackId ?? "",
        batch_no: tile ? l.batchNo.trim() : "",
        shade_code: tile ? l.shade.trim() : "",
        caliber: tile ? l.caliber.trim() : "",
        grade: tile ? l.grade : "",
        boxes: String(Math.floor(l.qtyPcs / P)),
        loose_pcs: String(l.qtyPcs % P),
        landed_cost_per_box: showCost && l.costPerBoxPaise ? (l.costPerBoxPaise / 100).toFixed(2) : "",
      };
    });
    setBusy(true);
    try {
      const res = await api<ImportResult>("/import/opening-stock/commit", {
        method: "POST",
        body: { rows },
      });
      if (!res.committed) {
        const byLine: Record<string, string[]> = {};
        res.results.forEach((r, i) => {
          if (r.errors.length) byLine[filled[i]._key] = r.errors.map(plain);
        });
        setErrors(byLine);
        toast.error(`${res.errorCount === 1 ? "1 line needs" : `${res.errorCount} lines need`} fixing; nothing was saved`);
        return;
      }
      toast.success(`Added ${rows.length} line${rows.length === 1 ? "" : "s"} to ${godown?.name ?? "the godown"}`);
      L.setLines([{ ...blank(), _key: crypto.randomUUID() }]);
      setErrors({});
      draft.clear();
      await Promise.all([qc.invalidateQueries({ queryKey: ["/stock/ledger"] }), qc.invalidateQueries({ queryKey: ["/stock/summary"] })]);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const ref = useFormKeys<HTMLFormElement>(() => void save());

  // Enter on the last box of the last line starts a new line (instead of saving)
  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const t = e.target as HTMLElement;
    const card = t.closest<HTMLElement>("[data-line]");
    if (!card || Number(card.dataset.line) !== L.lines.length - 1) return;
    const boxes = card.querySelectorAll<HTMLElement>("input:not([disabled]), select:not([disabled])");
    if (boxes[boxes.length - 1] !== t || t.getAttribute("role") === "combobox") return;
    e.preventDefault();
    e.stopPropagation();
    const next = L.lines.length;
    L.add();
    setTimeout(() => document.querySelector<HTMLInputElement>(`[data-line="${next}"] input`)?.focus(), 0);
  };

  return (
    <form
      ref={ref}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Section title="Enter stock" actions={<AddLineButton onClick={L.add} />}>
        <div className="mb-4 grid gap-3 md:grid-cols-3">
          <FieldShell label="Godown" required htmlFor="opening-godown" hint={godown?.isDisplay ? "Showroom godown" : undefined}>
            <NativeSelect
              id="opening-godown"
              value={godownId}
              onChange={(e) => {
                setGodownId(e.target.value);
                // racks belong to a godown
                L.setLines((ls) => ls.map((l) => ({ ...l, rackId: null })));
              }}
              addNew={can("org.write") ? { noun: "godown", onAdd: setAddingGodown } : undefined}
            >
              <option value="">{godowns.isLoading ? "Loading…" : "Select godown"}</option>
              {list.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} · {g.name}
                  {g.isDisplay ? " (showroom)" : ""}
                </option>
              ))}
            </NativeSelect>
            {addingGodown !== null && (
              <GodownQuickForm
                typed={addingGodown}
                done={async (row) => {
                  setAddingGodown(null);
                  if (!row) return;
                  await qc.invalidateQueries({ queryKey: ["/godowns"] });
                  setGodownId(row.id);
                  L.setLines((ls) => ls.map((l) => ({ ...l, rackId: null })));
                }}
              />
            )}
          </FieldShell>
          <div className="self-end pb-2 text-[12.5px] text-muted-foreground md:col-span-2">
            {godowns.isError ? (
              <span className="text-destructive">Couldn't load godowns. Reload the page to try again.</span>
            ) : (
              <>
                {can("org.write")
                  ? "Godown, rack or product not in the list? Pick “+ New …” at the bottom of its list."
                  : "Godown not in the list? Ask the Super Admin to add it."}{" "}
                Tiles need shade and caliber; leave Batch no. blank if the box has none.
              </>
            )}
          </div>
        </div>

        {/* one card per line (no sideways-scrolling table, so the product suggestions are never cut off) */}
        <div className="space-y-3" onKeyDownCapture={onKeyDownCapture}>
          {L.lines.map((l, i) => {
            const tile = isTileProduct(l.product);
            const notTile = !!l.product && !tile;
            const lineErrors = errors[l._key];
            return (
              <div key={l._key} data-line={i} className={cn("rounded-lg border p-3", lineErrors ? "border-destructive/60" : "border-border")}>
                <div className="flex flex-wrap items-end gap-3">
                  <span className="pb-2.5 text-[12px] font-semibold text-muted-foreground tabular">{i + 1}</span>
                  <Field label="Product" className="flex-[2_1_16rem]">
                    <ProductPicker
                      value={l.productId}
                      onChange={(id, p) => {
                        L.update(l._key, { productId: id, product: p, ...(isTileProduct(p) ? {} : { shade: "", caliber: "", batchNo: "" }) });
                        setErrors(({ [l._key]: _gone, ...rest }) => rest);
                      }}
                    />
                  </Field>
                  <Field label="Rack" className="w-32">
                    <RackSelect godownId={godownId || null} value={l.rackId} onChange={(id) => L.update(l._key, { rackId: id })} emptyLabel="No rack" />
                  </Field>
                  <RemoveLineButton onClick={() => L.remove(l._key)} />
                </div>
                <div className="mt-3 flex flex-wrap items-end gap-3 sm:pl-5">
                  <Field label="Shade" className="w-24">
                    <Input aria-label="Shade" value={l.shade} disabled={notTile} placeholder={notTile ? "—" : "e.g. S1"} onChange={(e) => L.update(l._key, { shade: e.target.value })} />
                  </Field>
                  <Field label="Caliber" className="w-24">
                    <Input aria-label="Caliber" value={l.caliber} disabled={notTile} placeholder={notTile ? "—" : "e.g. C2"} onChange={(e) => L.update(l._key, { caliber: e.target.value })} />
                  </Field>
                  <Field label="Grade" className="w-36">
                    <NativeSelect aria-label="Grade" value={l.grade} disabled={notTile} onChange={(e) => L.update(l._key, { grade: e.target.value as Grade })}>
                      {GRADES.map((g) => (
                        <option key={g} value={g}>
                          {labelOf(g)}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Batch no." className="w-28">
                    <Input aria-label="Batch no." value={l.batchNo} disabled={notTile} placeholder={notTile ? "—" : "optional"} onChange={(e) => L.update(l._key, { batchNo: e.target.value })} />
                  </Field>
                  <Field label={tile ? "Quantity (boxes + loose pcs)" : "Quantity"}>
                    <QtyInput product={l.product} value={l.qtyPcs} onChange={(n) => L.update(l._key, { qtyPcs: n })} className={tile ? undefined : "w-28"} />
                  </Field>
                  {showCost && (
                    <Field label={tile ? "Cost / box" : "Cost / unit"} className="w-32">
                      <MoneyInput value={l.costPerBoxPaise} onChange={(paise) => L.update(l._key, { costPerBoxPaise: paise || null })} />
                    </Field>
                  )}
                </div>
                {lineErrors && <p className="mt-2 text-[12.5px] text-destructive sm:pl-5">{lineErrors.join(" · ")}</p>}
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-muted-foreground tabular">
            {totals.lines ? (
              <>
                {totals.lines} line{totals.lines === 1 ? "" : "s"}
                {totals.boxes || totals.loose ? ` · ${totals.boxes} box${totals.loose ? ` + ${totals.loose} pcs` : ""}` : ""}
                {totals.units ? ` · ${totals.units} units` : ""}
                {showCost && <> · cost per box is optional</>}
              </>
            ) : (
              "Pick a product to start. Enter on the last box of a line adds the next line."
            )}
          </p>
          <Button type="submit" disabled={busy || !totals.lines}>
            {busy ? "Saving…" : "Save to stock"}
            <kbd className="ml-1 hidden text-[11px] opacity-70 sm:inline">Ctrl S</kbd>
          </Button>
        </div>
      </Section>
    </form>
  );
}

function LoadedList({ branchId }: { branchId: string }) {
  const { can } = useSession();
  const godowns = useGodowns(branchId);
  return (
    <DataTable<LedgerRow>
      endpoint="/stock/ledger"
      storageKey="opening-stock"
      params={{ refType: "OPENING_STOCK" }}
      searchPlaceholder="Search product, SKU or shade…"
      filters={[
        {
          key: "godownId",
          label: "Godown",
          options: (godowns.data?.items ?? []).map((g) => ({
            value: g.id,
            label: g.name,
          })),
        },
      ]}
      exportName="opening-stock"
      emptyTitle="No opening stock entered yet"
      columns={[
        {
          accessorKey: "postedAt",
          header: "Entered on",
          meta: {
            sortKey: "postedAt",
            exportValue: (r) => formatDateTime(r.postedAt),
          },
          cell: ({ row }) => <span className="whitespace-nowrap">{formatDateTime(row.original.postedAt)}</span>,
        },
        {
          id: "product",
          header: "Product",
          meta: { exportValue: (r) => `${r.product.sku} ${r.product.name}` },
          cell: ({ row }) => (
            <div>
              <div className="font-medium">{row.original.product.name}</div>
              <div className="text-[12px] text-muted-foreground">{row.original.product.sku}</div>
            </div>
          ),
        },
        {
          id: "shade",
          header: "Shade · caliber · grade",
          meta: {
            exportValue: (r) => (r.batch.batchNo === "DEFAULT" ? "" : `${r.batch.shadeCode} ${r.batch.caliber} ${labelOf(r.batch.grade)}`),
          },
          cell: ({ row }) =>
            row.original.batch.batchNo === "DEFAULT"
              ? "—"
              : `${row.original.batch.shadeCode} · ${row.original.batch.caliber} · ${labelOf(row.original.batch.grade)}`,
        },
        {
          id: "batch",
          header: "Batch no.",
          meta: {
            exportValue: (r) => (r.batch.batchNo === "DEFAULT" ? "" : r.batch.batchNo),
          },
          cell: ({ row }) => (row.original.batch.batchNo === "DEFAULT" ? "—" : row.original.batch.batchNo),
        },
        {
          id: "where",
          header: "Godown / rack",
          meta: {
            exportValue: (r) => `${r.godown.name} ${r.rack?.code ?? ""}`.trim(),
          },
          cell: ({ row }) => `${row.original.godown.name}${row.original.rack ? ` · ${row.original.rack.code}` : ""}`,
        },
        {
          accessorKey: "qtyPcs",
          header: "Quantity",
          meta: { align: "right", exportValue: (r) => r.text },
          cell: ({ row }) => <span className="font-medium tabular">{row.original.text}</span>,
        },
        ...(can("cost.read")
          ? [
              {
                id: "cost",
                header: "Cost / box",
                meta: {
                  align: "right" as const,
                  exportValue: (r: LedgerRow) => (r.ratePaise ? (r.ratePaise * (r.product.pcsPerBox ?? 1)) / 100 : ""),
                },
                cell: ({ row }: { row: { original: LedgerRow } }) =>
                  row.original.ratePaise ? formatINR(row.original.ratePaise * (row.original.product.pcsPerBox ?? 1)) : "—",
              },
            ]
          : []),
        {
          id: "by",
          header: "Entered by",
          meta: { exportValue: (r) => r.byName ?? "" },
          cell: ({ row }) => row.original.byName ?? "—",
        },
      ]}
    />
  );
}
