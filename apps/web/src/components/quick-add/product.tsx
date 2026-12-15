"use client";

import type { ProductInput } from "@gc/shared";
import type { QuickAdd } from "@/components/common/entity-input";
import { ProductForm } from "@/components/masters/product-form";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { KEEP_INSIDE } from "./quick-dialog";

/** Typed text with a digit and no space reads as a SKU (TL-KJ-6012); anything else as the name. */
function startFrom(typed: string): Partial<ProductInput> {
  const t = typed.trim();
  if (!t) return {};
  return /\d/.test(t) && !/\s/.test(t) ? { sku: t.toUpperCase() } : { name: t };
}

/**
 * "+ New product": the full product form in a side panel. Tiles need size, pieces and sq ft per box, HSN and GST
 * before they can be sold or received, so nothing is left out; brand, series, size, finish and colour can be added
 * from their own boxes inside it.
 */
function ProductQuickPanel({ typed, done }: { typed: string; done: (row: { id: string } | null) => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && done(null)}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto bg-background p-0 sm:max-w-3xl" {...KEEP_INSIDE}>
        <SheetHeader className="border-b border-border pr-10">
          <SheetTitle>New product</SheetTitle>
          <SheetDescription>Saved to the Product master and picked here.</SheetDescription>
        </SheetHeader>
        <div className="px-3 pt-4 md:px-6">
          <ProductForm initial={startFrom(typed)} onSaved={(row) => done(row)} onCancel={() => done(null)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export const productQuickAdd: QuickAdd = {
  noun: "product",
  perm: "catalogue.write",
  form: ({ typed, done }) => <ProductQuickPanel typed={typed} done={done} />,
};
