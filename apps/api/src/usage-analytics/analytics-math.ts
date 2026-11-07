/** `YYYY-MM` of a UTC date. */
export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

/** The last `count` UTC months ending with the month of `now`, oldest first, as `YYYY-MM`. */
export function lastMonths(now: Date, count: number): string[] {
  const keys: string[] = [];
  for (let back = count - 1; back >= 0; back--) {
    keys.push(
      monthKey(
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)),
      ),
    );
  }
  return keys;
}
