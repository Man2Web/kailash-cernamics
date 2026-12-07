import { ConflictException } from "@nestjs/common";
import { parseSize, sameTile, sideToMm, sizeLabel, type SizeUnit } from "@gc/shared";
import { searchWhere } from "../../common/pagination";

interface SizeRow {
  id: string;
  name: string;
  lengthMm: number;
  widthMm: number;
  unit: SizeUnit;
  thicknessMm: number | null;
}

/**
 * Size master body → row to save. Length and width are typed in the size's unit (feet or mm) and stored in mm. A blank
 * name is filled from the size in its unit ("2x4 ft", "800x1600 mm"); a name filled that way follows the size when its
 * sides or unit change, while a name the user typed stays as typed.
 */
export function sizeToData(body: Record<string, any>, before: SizeRow | null): Record<string, unknown> {
  const { unit: sentUnit, length, width, lengthMm: sentLengthMm, widthMm: sentWidthMm, name, ...rest } = body;
  const unit: SizeUnit = sentUnit ?? before?.unit ?? "FT";
  const data: Record<string, unknown> = { ...rest };
  if (sentUnit || !before) data.unit = unit;
  const lengthMm = length != null ? sideToMm(length, unit) : sentLengthMm;
  const widthMm = width != null ? sideToMm(width, unit) : sentWidthMm;
  if (lengthMm != null) data.lengthMm = lengthMm;
  if (widthMm != null) data.widthMm = widthMm;

  const finalLength = lengthMm ?? before?.lengthMm ?? 0;
  const finalWidth = widthMm ?? before?.widthMm ?? 0;
  const typed = typeof name === "string" ? name.trim() : name; // undefined: not sent
  const wasAuto = !!before && before.name === sizeLabel(before.lengthMm, before.widthMm, before.unit);
  const blank = typed === "" || typed === null || (!before && typed === undefined);
  if (blank || (wasAuto && (typed === undefined || typed === before!.name))) data.name = sizeLabel(finalLength, finalWidth, unit);
  else if (typed !== undefined) data.name = typed;
  return data;
}

/**
 * Stops the same tile being saved twice, e.g. once as "2x4 ft" and again as "600x1200 mm" (either way round). A
 * different thickness is a different size (a 9 mm 2x2 ft wall tile and a 20 mm 2x2 ft parking tile); a size with no
 * thickness counts as the same tile as any thickness.
 */
export async function checkSizeIsNew(tx: any, data: Record<string, unknown>, before: SizeRow | null): Promise<void> {
  // an edit that keeps the sides and thickness (a rename, a unit switch) is never blocked
  if (before && data.lengthMm === undefined && data.widthMm === undefined && data.thicknessMm === undefined) return;
  const size = {
    lengthMm: (data.lengthMm as number | undefined) ?? before?.lengthMm ?? 0,
    widthMm: (data.widthMm as number | undefined) ?? before?.widthMm ?? 0,
  };
  const thicknessMm = data.thicknessMm !== undefined ? ((data.thicknessMm as number | null) ?? null) : (before?.thicknessMm ?? null);
  const same: SizeRow[] = await tx.size.findMany({
    where: {
      deletedAt: null,
      ...(before ? { id: { not: before.id } } : {}),
      OR: [
        { lengthMm: size.lengthMm, widthMm: size.widthMm },
        { lengthMm: size.widthMm, widthMm: size.lengthMm },
      ],
    },
  });
  const clash = same.find((s) => sameTile(s, size) && (s.thicknessMm == null || thicknessMm == null || s.thicknessMm === thicknessMm));
  if (clash) throw new ConflictException(`This size is already saved as "${clash.name}"`);
}

/** Size list search: the name, or, when the text is a size ("2x4", "600x1200 mm"), the same tile in either unit. */
export function sizeSearch(q: string): Record<string, unknown> {
  const byName = searchWhere(q, ["name"]) as { OR?: unknown[] };
  const s = parseSize(q);
  if (!s) return byName;
  return {
    OR: [...(byName.OR ?? []), { lengthMm: s.lengthMm, widthMm: s.widthMm }, { lengthMm: s.widthMm, widthMm: s.lengthMm }],
  };
}
