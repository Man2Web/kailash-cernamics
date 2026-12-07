// Tile sizes are stored in millimetres (the maker's size). Each size also keeps the unit it is typed and shown in:
// feet, the way the counter says them (a 600 × 1200 mm tile is a "2x4 ft"), or mm, for sizes that come from the
// supplier in mm ("800x1600 mm"). Nothing in stock or billing uses these numbers (boxes and sq ft come from each
// product's pcs_per_box and sqft_per_box), so this is about display and entry only.

export const SIZE_UNITS = ["FT", "MM"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
export const SIZE_UNIT_LABELS: Record<SizeUnit, string> = { FT: "Feet", MM: "mm" };
/** Short suffix after a number: "ft" / "mm". */
export const SIZE_UNIT_SUFFIX: Record<SizeUnit, string> = { FT: "ft", MM: "mm" };

/** Largest side typed in feet. */
export const SIZE_MAX_FT = 20;
/** Smallest and largest side typed in mm (a mosaic sheet chip up to a slab). */
export const SIZE_MIN_MM = 10;
export const SIZE_MAX_MM = 6000;

export const MM_PER_FT = 304.8;
/** The trade counts a foot as 300 mm: 600 mm is "2 ft", 450 mm is "1.5 ft". */
const TRADE_MM_PER_FT = 300;
/** Whole and half trade feet are multiples of this. */
const TRADE_HALF_FOOT_MM = 150;

/**
 * Feet for one side given in mm. Trade sizes (multiples of 150 mm) give whole or half feet: 600 → 2, 450 → 1.5,
 * 1200 → 4. Anything else is the exact length to one decimal: 800 → 2.6, 400 → 1.3.
 */
export function mmToFeet(mm: number): number {
  if (!(mm > 0)) return 0;
  if (Number.isInteger(mm) && mm % TRADE_HALF_FOOT_MM === 0) return mm / TRADE_MM_PER_FT;
  return Math.round((mm / MM_PER_FT) * 10) / 10;
}

/**
 * Millimetres to store for one side typed in feet. Whole and half feet are trade sizes (2 → 600 mm); other values
 * (one decimal) are converted exactly (2.6 → 792 mm). mmToFeet(feetToMm(x)) gives x back.
 */
export function feetToMm(ft: number): number {
  if (!(ft > 0)) return 0;
  if (Number.isInteger(ft * 2)) return Math.round(ft * TRADE_MM_PER_FT);
  const mm = Math.round(ft * MM_PER_FT);
  // an exact conversion that lands on a trade multiple would read back as a whole/half foot: step off it by 1 mm
  return mm % TRADE_HALF_FOOT_MM === 0 ? mm + 1 : mm;
}

/** 2 → "2", 1.5 → "1.5", 2.6 → "2.6". */
export function formatFeet(ft: number): string {
  return String(Math.round(ft * 10) / 10);
}

/** mm to store for one side typed in `unit`. */
export function sideToMm(value: number, unit: SizeUnit): number {
  return unit === "FT" ? feetToMm(value) : Math.round(value);
}

/** One stored side in `unit`, as a number: 600 → 2 (FT) or 600 (MM). */
export function sideIn(mm: number, unit: SizeUnit): number {
  return unit === "FT" ? mmToFeet(mm) : mm;
}

/** "2x4 ft" (FT) or "600x1200 mm" (MM) for a 600 × 1200 mm tile. Also the name a new size gets when none is typed. */
export function sizeLabel(lengthMm: number, widthMm: number, unit: SizeUnit = "FT"): string {
  if (unit === "MM") return `${lengthMm}x${widthMm} mm`;
  return `${formatFeet(mmToFeet(lengthMm))}x${formatFeet(mmToFeet(widthMm))} ft`;
}

/** What's wrong with one side typed in `unit`, or null when it's fine. */
export function sideProblem(value: number, unit: SizeUnit, label = "Side"): string | null {
  if (!(value > 0)) return `${label} must be more than 0`;
  if (unit === "FT") {
    if (value > SIZE_MAX_FT) return `${label} can be at most ${SIZE_MAX_FT} ft (for mm, pick mm)`;
    if (Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) return `${label} can have one decimal at most, e.g. 2.5`;
    return null;
  }
  if (!Number.isInteger(value)) return `${label} must be whole mm`;
  if (value < SIZE_MIN_MM) return `${label} must be at least ${SIZE_MIN_MM} mm (for feet, pick feet)`;
  if (value > SIZE_MAX_MM) return `${label} can be at most ${SIZE_MAX_MM} mm`;
  return null;
}

export interface ParsedSize {
  /** the unit the numbers were typed in */
  unit: SizeUnit;
  /** the sides as typed, in `unit` */
  length: number;
  width: number;
  lengthMm: number;
  widthMm: number;
  /** a third number, always in mm ("600x1200x9", "2x4x9") */
  thicknessMm: number | null;
}

/**
 * Reads a typed size: "2x4", "2 x 4 ft", "1.5×1", "2*2'", "600x1200", "800 x 1600 mm", "600x1200x9".
 * A unit written in the text wins. Otherwise the numbers are read in `unit` when given (the Feet/mm picker); without
 * one, sides of 50 or more are mm and smaller ones are feet. Returns null when the text isn't a size, mixes the two,
 * or a side is out of range for its unit.
 */
export function parseSize(text: string, unit?: SizeUnit): ParsedSize | null {
  const t = text.trim().toLowerCase().replace(/feet|foot/g, "ft");
  const m = /^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?\s*(mm|ft|')?$/.exec(t);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const written: SizeUnit | null = m[4] === "mm" ? "MM" : m[4] ? "FT" : null;
  const u: SizeUnit | null = written ?? unit ?? (a >= 50 && b >= 50 ? "MM" : a < 50 && b < 50 ? "FT" : null);
  if (!u || sideProblem(a, u) || sideProblem(b, u)) return null;
  return { unit: u, length: a, width: b, lengthMm: sideToMm(a, u), widthMm: sideToMm(b, u), thicknessMm: m[3] ? Number(m[3]) : null };
}

/** True when two sizes are the same tile, either way round ("2x4" and "4x2"). */
export function sameTile(a: { lengthMm: number; widthMm: number }, b: { lengthMm: number; widthMm: number }): boolean {
  return (a.lengthMm === b.lengthMm && a.widthMm === b.widthMm) || (a.lengthMm === b.widthMm && a.widthMm === b.lengthMm);
}
