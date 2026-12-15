"use client";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/**
 * Props for the dialog or panel of a "+ New …" form, which opens on top of another form (a sales order, a GRN…).
 * React hands a portal's events to the components it was opened from, so Enter, Ctrl+S, clicks and the submit of
 * this form must stop here, or the page underneath would act on them too. A stray click outside doesn't close it
 * (and lose what was typed); Esc, Cancel and × do.
 */
export const KEEP_INSIDE = {
  onKeyDown: stop,
  onSubmit: stop,
  onClick: stop,
  onInteractOutside: (e: Event) => e.preventDefault(),
};

/** The dialog around a small "+ New …" form. */
export function QuickDialog({ title, description, onClose, className, children }: { title: string; description?: string; onClose: () => void; className?: string; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn("max-h-[90dvh] overflow-y-auto sm:max-w-xl", className)} {...KEEP_INSIDE}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Cancel and Save under a quick form. */
export function QuickFooter({ onCancel, busy, label = "Save" }: { onCancel: () => void; busy: boolean; label?: string }) {
  return (
    <DialogFooter>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : label}
        <kbd className="ml-1 hidden text-[10px] opacity-70 md:inline">Ctrl S</kbd>
      </Button>
    </DialogFooter>
  );
}

/** What was typed in the search box, split for the form: a phone number goes to Phone, anything else to Name. */
export function splitTyped(typed: string): { name: string; phone: string } {
  const t = typed.trim();
  const isPhone = /^[\d\s+()-]+$/.test(t) && t.replace(/\D/g, "").length >= 6;
  return isPhone ? { name: "", phone: t } : { name: t, phone: "" };
}
