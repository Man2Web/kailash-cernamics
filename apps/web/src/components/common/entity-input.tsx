"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import type { PermissionCode } from "@gc/shared";
import { Input } from "@/components/ui/input";
import { SUGGEST_LIST, Suggestions } from "@/components/common/suggestions";
import { apiGet, apiPost, type Query } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

/** "+ New …", offered when what was typed isn't in the list: adds the missing record in place, without leaving the page. */
export interface QuickAdd {
  /** what is added, e.g. "customer" */
  noun: string;
  /** who may add it (the API checks the same permission) */
  perm: PermissionCode;
  /** The form, in its own dialog, started with what was typed. Call done with the saved row (it is then picked), or null to go back. */
  form: (p: { typed: string; done: (row: { id: string } | null) => void }) => React.ReactNode;
}

export interface EntityInputProps<T extends { id: string }> {
  /** master endpoint, e.g. "/brands" — supports ?q=&pageSize=, GET /:id and POST */
  endpoint: string;
  value: string | null | undefined;
  onChange: (id: string | null, item: T | null) => void;
  getLabel: (item: T) => string;
  params?: Query;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  autoFocus?: boolean;
  /** Request body for a brand-new value typed by the user, or null when the text is not acceptable. */
  buildNew?: (typed: string) => Record<string, unknown> | null;
  /** Message shown when the typed text can't be used. */
  invalidMessage?: string;
  /**
   * Rewrites typed text before searching and matching, so another way of writing a value finds the saved one
   * (sizes: "2x4" or "600x1200" find "2x4 ft"). Pass a stable function.
   */
  normalize?: (typed: string) => string;
  /**
   * Also counts a search result as what was typed when its label differs (sizes: "600x1200" in mm is the saved
   * "2x4 ft"). Checked after an exact label match.
   */
  isMatch?: (item: T, typed: string) => boolean;
  getDescription?: (item: T) => React.ReactNode;
  /** Emptying the box clears the value (otherwise it reverts). */
  clearable?: boolean;
  /** Offers "+ New …" to people allowed to add one, when nothing matches (or on Enter, when only close matches do). */
  quickAdd?: QuickAdd;
}

/** One text continues the other (typing on, or deleting letters), so the matches of the one still suit the other. */
function sameSearch(a: string, b: string) {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
}

/**
 * Plain text box with suggestions. The list opens only once something is typed, and holds only what matches it.
 * Pressing Enter or leaving the field picks an exact match, or saves what was typed as a new master record (needs
 * catalogue.write).
 */
export function EntityInput<T extends { id: string }>(p: EntityInputProps<T>) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [dq, setDq] = useState("");
  const busy = useRef(false);
  const listId = useId();
  const canAdd = !!p.quickAdd && !p.disabled && can(p.quickAdd.perm);
  // the text the "+ New …" form started from, while it is open
  const [adding, setAdding] = useState<string | null>(null);
  const addingRef = useRef(false);
  // Enter on something that only has close matches: "+ New …" is shown under them
  const [offerAdd, setOfferAdd] = useState(false);
  const focused = useRef(false);

  const selected = useQuery({
    queryKey: [p.endpoint, "one", p.value],
    queryFn: () => apiGet<T>(`${p.endpoint}/${p.value}`),
    enabled: !!p.value,
    staleTime: 60_000,
  });
  const selectedLabel = p.value ? (selected.data ? p.getLabel(selected.data) : "") : "";
  // show the chosen value unless the user is in the middle of typing
  useEffect(() => {
    if (!dirty) setText(selectedLabel);
  }, [selectedLabel, dirty]);

  const typedNow = dirty ? text.trim() : "";
  const wanted = typedNow && p.normalize ? p.normalize(typedNow) : typedNow;
  // dq is what was typed, once the typing pauses; empty while nothing is typed, and then there is no list
  useEffect(() => {
    if (!wanted) {
      setDq("");
      return;
    }
    const t = setTimeout(() => setDq(wanted), 200);
    return () => clearTimeout(t);
  }, [wanted]);

  const params = p.params ?? {};
  const list = useQuery({
    queryKey: [p.endpoint, "suggest", dq, params],
    queryFn: () => apiGet<{ items: T[] }>(p.endpoint, { ...p.params, q: dq, pageSize: 20 }),
    enabled: open && !!dq,
    // while the next letters are looked up, keep the matches so far (see items) instead of closing and opening the list
    placeholderData: (prev, before) =>
      before && sameSearch(String(before.queryKey[2]), dq) && JSON.stringify(before.queryKey[3]) === JSON.stringify(params) ? prev : undefined,
  });
  const results = sameSearch(dq, wanted) ? (list.data?.items ?? []) : [];
  // results of the letters before these: only the ones that visibly match what is typed now
  const waiting = dq !== wanted || list.isPlaceholderData;
  const items = waiting ? results.filter((it) => `${p.getLabel(it)} ${p.getDescription?.(it) ?? ""}`.toLowerCase().includes(typedNow.toLowerCase())) : results;
  const settled = !!wanted && dq === wanted && list.isSuccess && !list.isFetching && !list.isPlaceholderData;
  const showAdd = canAdd && settled && (items.length === 0 || offerAdd);
  // the "+ New …" row sits after the results
  const addAt = items.length;
  // other results: what was highlighted may have moved
  useEffect(() => {
    if (!offerAdd) setHi(-1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  function pick(item: T) {
    setDirty(false);
    setText(p.getLabel(item));
    setOpen(false);
    setHi(-1);
    p.onChange(item.id, item);
  }

  function startAdd(typed: string) {
    addingRef.current = true;
    setOpen(false);
    setHi(-1);
    setAdding(typed);
  }

  async function finishAdd(row: { id: string } | null) {
    setAdding(null);
    addingRef.current = false;
    // cancelled: back in the box with what was typed
    if (!row) return;
    // the list's shape of the record (with brand, size…), as picking it from the list would give
    const full = await apiGet<T>(`${p.endpoint}/${row.id}`).catch(() => row as unknown as T);
    await qc.invalidateQueries({ queryKey: [p.endpoint] });
    pick(full);
  }

  async function commit(fromEnter = false) {
    const typed = text.trim();
    setOpen(false);
    setHi(-1);
    setOfferAdd(false);
    if (!dirty || busy.current) return;
    if (!typed) {
      setDirty(false);
      if (p.clearable) p.onChange(null, null);
      else setText(selectedLabel);
      return;
    }
    if (typed.toLowerCase() === selectedLabel.trim().toLowerCase() && selected.data) {
      setDirty(false);
      return;
    }
    busy.current = true;
    try {
      const found = await apiGet<{ items: T[] }>(p.endpoint, { ...p.params, q: wanted, pageSize: 20 });
      const exact =
        found.items.find((i) => p.getLabel(i).trim().toLowerCase() === wanted.toLowerCase()) ??
        (p.isMatch ? found.items.find((i) => p.isMatch!(i, typed)) : undefined);
      if (exact) return pick(exact);
      // (moved on to another box while this was looking it up: treat it as leaving the box)
      if (canAdd && fromEnter && focused.current) {
        // nothing like it: add it; close matches: show them first, with "+ New …" under them
        if (!found.items.length) startAdd(typed);
        else {
          setDq(wanted);
          setOfferAdd(true);
          setOpen(true);
          setHi(0);
        }
        return;
      }
      const body = p.buildNew && can("catalogue.write") ? p.buildNew(typed) : null;
      if (!body) {
        toast.error(
          canAdd
            ? `“${typed}” is not in the list. To add a new ${p.quickAdd!.noun}, type it and press Enter.`
            : !p.buildNew
              ? (p.invalidMessage ?? "Pick a value from the list")
              : can("catalogue.write")
                ? (p.invalidMessage ?? "That value can't be added here")
                : "You don't have permission to add new values",
        );
        setDirty(false);
        setText(selectedLabel);
        return;
      }
      const row = await apiPost<T>(p.endpoint, body);
      await qc.invalidateQueries({ queryKey: [p.endpoint] });
      toast.success(`Added "${typed}"`);
      pick(row);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
      setDirty(false);
      setText(selectedLabel);
    } finally {
      busy.current = false;
    }
  }

  const hint =
    open && settled && items.length === 0
      ? p.buildNew
        ? can("catalogue.write")
          ? `Not in the list — press Enter to save “${typedNow}” as new`
          : null
        : canAdd
          ? null // the "+ New …" row says it
          : p.quickAdd
            ? `No ${p.quickAdd.noun} found. Ask a manager to add it.`
            : "No results"
      : null;

  return (
    <>
    <Suggestions
      open={open && (items.length > 0 || !!hint || showAdd)}
      onClose={() => setOpen(false)}
      // two-line results (name + details) get room to be read even from a narrow grid column
      className={p.getDescription ? "min-w-[max(var(--radix-popover-trigger-width),min(20rem,calc(100vw-1rem)))]" : undefined}
      anchor={
        <div className="relative">
          <Input
            id={p.id}
            value={text}
            disabled={p.disabled}
            autoFocus={p.autoFocus}
            autoComplete="off"
            placeholder={p.placeholder ?? (p.buildNew ? "Type to search or add…" : "Type to search…")}
            className={cn("h-9", p.className)}
            role="combobox"
            aria-expanded={open && items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            onChange={(e) => {
              setText(e.target.value);
              setDirty(true);
              setOpen(true);
              setHi(-1);
              setOfferAdd(false);
            }}
            onFocus={(e) => {
              focused.current = true;
              e.currentTarget.select();
            }}
            onBlur={() => {
              focused.current = false;
              // leaving for the "+ New …" form is not leaving the box
              if (!addingRef.current) void commit();
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
                setHi((h) => Math.min(h + 1, showAdd ? addAt : items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((h) => Math.max(h - 1, 0));
              } else if (e.key === "Escape") {
                setOpen(false);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (open && showAdd && hi === addAt) startAdd(typedNow);
                else if (open && hi >= 0 && items[hi]) pick(items[hi]);
                // the list already says nothing matches what's typed: no need to ask the server again
                else if (showAdd && items.length === 0) startAdd(typedNow);
                else void commit(true);
              }
            }}
          />
        </div>
      }
    >
      {items.length > 0 || showAdd ? (
        <ul id={listId} role="listbox" className={SUGGEST_LIST}>
          {items.map((it, i) => (
            <li
              key={it.id}
              role="option"
              aria-selected={i === hi}
              // mousedown (not click) so it runs before the input's blur
              onMouseDown={(e) => {
                e.preventDefault();
                pick(it);
              }}
              onMouseEnter={() => setHi(i)}
              className={cn("cursor-pointer truncate rounded-sm px-2 py-1.5", i === hi && "bg-accent text-accent-foreground")}
            >
              <div className="truncate">{p.getLabel(it)}</div>
              {p.getDescription && <div className="truncate text-[12px] text-muted-foreground">{p.getDescription(it)}</div>}
            </li>
          ))}
          {showAdd && (
            <li
              role="option"
              aria-selected={hi === addAt}
              onMouseDown={(e) => {
                e.preventDefault();
                startAdd(typedNow);
              }}
              onMouseEnter={() => setHi(addAt)}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 truncate rounded-sm px-2 py-1.5 font-medium text-primary",
                items.length > 0 && "mt-1 border-t border-border pt-2",
                hi === addAt && "bg-accent",
              )}
            >
              <Plus className="size-3.5 shrink-0" />
              <span className="truncate">
                New {p.quickAdd!.noun} “{typedNow}”
              </span>
            </li>
          )}
        </ul>
      ) : (
        hint && <div className="px-1 py-0.5 text-xs text-muted-foreground">{hint}</div>
      )}
    </Suggestions>
    {adding !== null && p.quickAdd?.form({ typed: adding, done: (row) => void finishAdd(row) })}
    </>
  );
}
