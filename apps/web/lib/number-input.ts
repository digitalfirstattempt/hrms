/** Whole number for a number input: empty is `null` (cleared). The input's min / max / step catch the rest. */
export function wholeOrNull(text: string): number | null {
  return text.trim() === "" ? null : Number(text);
}
