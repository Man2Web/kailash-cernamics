"use client";

import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * The suggestion list under a type-to-search box (EntityInput, NativeSelect). It is drawn in a layer above the page,
 * so a line grid that scrolls sideways, a card or a dialog can't cut it off, and it opens upwards when there's no
 * room below. The box keeps the focus and closes the list itself (pick, Enter, Escape, leaving the box).
 */
export function Suggestions({
  open,
  onClose,
  anchor,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  /** the box the list hangs from; the list is at least as wide as it (and 10rem), and grows to fit its text up to 24rem */
  anchor: React.ReactElement;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Popover open={open} onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>{anchor}</PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        hideWhenDetached
        role="presentation"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // a click or focus outside also leaves the box, whose blur closes the list
        onInteractOutside={(e) => e.preventDefault()}
        className={cn("w-max max-w-[min(24rem,calc(100vw-1rem))] min-w-[max(var(--radix-popover-trigger-width),10rem)] p-1 text-sm", className)}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** Scrollable list inside Suggestions; never taller than the room the page has. */
export const SUGGEST_LIST = "max-h-[min(14rem,calc(var(--radix-popover-content-available-height)-0.5rem))] overflow-auto";
