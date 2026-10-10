/** Human code, "CAND-0001". */
export function candidateCode(code: number) {
  return `CAND-${String(code).padStart(4, "0")}`;
}
