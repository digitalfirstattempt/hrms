/** Human code, "VEN-0001". */
export function vendorCode(code: number) {
  return `VEN-${String(code).padStart(4, "0")}`;
}
