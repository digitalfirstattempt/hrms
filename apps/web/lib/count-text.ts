/**
 * "1 application", "8 applications". A count of submissions says applications and a count of people says candidates, since one
 * person can be put forward for more than one job (T-2508, D-22508d).
 */
export function countText(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}
