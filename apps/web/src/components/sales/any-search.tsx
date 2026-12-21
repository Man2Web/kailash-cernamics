"use client";

import { useEffect, useState } from "react";
import { MapPin, Package, Phone, User, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type AnySearchValue = {
  phone?: string;
  name?: string;
  location?: string;
  item?: string;
};

const FIELDS: { key: keyof AnySearchValue; label: string; placeholder: string; icon: typeof Phone; inputMode?: "numeric" }[] = [
  { key: "phone", label: "Mobile number", placeholder: "Mobile number", icon: Phone, inputMode: "numeric" },
  { key: "location", label: "Location", placeholder: "Location / area / site", icon: MapPin },
  { key: "name", label: "Customer name", placeholder: "Customer name", icon: User },
  { key: "item", label: "Item", placeholder: "Item name or code", icon: Package },
];

/**
 * "Any to any" search for sales lists: mobile, location, customer name and item, each narrowing the list.
 * Typing is debounced so the list does not reload on every key.
 */
export function AnySearch({ onChange }: { onChange: (v: AnySearchValue) => void }) {
  const [v, setV] = useState<AnySearchValue>({});
  useEffect(() => {
    const t = setTimeout(() => {
      const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x && x.trim())) as AnySearchValue;
      onChange(clean);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  const any = Object.values(v).some((x) => x && x.trim());
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
      {FIELDS.map((f) => (
        <div key={f.key} className="relative">
          <f.icon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-8"
            aria-label={`Search by ${f.label.toLowerCase()}`}
            placeholder={f.placeholder}
            inputMode={f.inputMode}
            value={v[f.key] ?? ""}
            onChange={(e) => setV((s) => ({ ...s, [f.key]: e.target.value }))}
          />
        </div>
      ))}
      {any && (
        <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setV({})}>
          <X className="size-4" /> Clear
        </Button>
      )}
    </div>
  );
}
