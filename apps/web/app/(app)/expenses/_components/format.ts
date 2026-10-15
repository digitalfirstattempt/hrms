/** Human code, "EXP-0001". */
export function expenseCode(code: number) {
  return `EXP-${String(code).padStart(4, "0")}`;
}
