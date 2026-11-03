/** "2 of 5" against a cap, "2, no limit" without one (T-880, D-248). Used by the staff vendor sheet and the portal. */
export function formatCapUse(used: number, cap: number | null): string {
  return cap === null ? `${used}, no limit` : `${used} of ${cap}`;
}

/** True when `used` has reached a cap (null = no limit never does). */
export function capReached(used: number, cap: number | null): boolean {
  return cap !== null && used >= cap;
}
