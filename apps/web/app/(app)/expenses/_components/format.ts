/** `YYYY-MM` as the first and last day of that month, for the list's `from` / `to`. */
export function monthRange(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]);
  if (index < 1 || index > 12) return null;
  const lastDay = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

/** Human code, "EXP-0001". */
export function expenseCode(code: number) {
  return `EXP-${String(code).padStart(4, "0")}`;
}
