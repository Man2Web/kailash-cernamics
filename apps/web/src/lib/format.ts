// UI formatting helpers. The maths lives in @gc/shared so web and API compute identical numbers.
export {
  formatINR,
  formatIndian,
  formatDate,
  formatDateTime,
  formatQty,
  formatBoxes,
  rupeesToPaise,
  paiseToRupees,
  toDateInput,
  labelOf,
  amountInWords,
} from "@gc/shared";

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return "Something went wrong";
}

/** Second line of a customer or supplier in a search box: everything the search looks at besides the name, so it is clear why each one is listed. */
export function partyDetails(p: { phone?: string | null; city?: string | null; gstin?: string | null }) {
  return [p.phone, p.city, p.gstin].filter(Boolean).join(" · ");
}
