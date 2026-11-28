/**
 * "Later" on the reminder popup (T-2343, D-22343): the notice ids put off in this browser tab, each with the time it
 * may show again. Kept in `sessionStorage`, so a reload keeps them put off and a new tab shows them at once.
 */
const SNOOZE_KEY = "fa:reminder-snooze";

/** How long "Later" puts one notice off. */
export const SNOOZE_MS = 60 * 60 * 1000;

/**
 * Ids kept: the popup loads at most `MAX_PAGE_SIZE` (100) notices and Later puts every one shown off at once (T-2411),
 * so this keeps a full page put off with room to spare.
 */
const KEEP = 200;

type Snoozed = Record<string, number>;

export function readSnoozed(storage: Pick<Storage, "getItem">): Snoozed {
  try {
    const value: unknown = JSON.parse(storage.getItem(SNOOZE_KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    return {};
  }
}

/** Puts one notice off until `now` plus `SNOOZE_MS`, dropping entries that already ran out. */
export function snooze(storage: Pick<Storage, "getItem" | "setItem">, id: string, now: number): void {
  snoozeAll(storage, [id], now);
}

/** Puts several notices off at once (the popup's Later, T-2411), dropping entries that already ran out. */
export function snoozeAll(storage: Pick<Storage, "getItem" | "setItem">, ids: readonly string[], now: number): void {
  if (ids.length === 0) return;
  const fresh = new Set(ids);
  const kept = Object.entries(readSnoozed(storage)).filter(([id, until]) => until > now && !fresh.has(id));
  for (const id of fresh) kept.push([id, now + SNOOZE_MS]);
  try {
    storage.setItem(SNOOZE_KEY, JSON.stringify(Object.fromEntries(kept.slice(-KEEP))));
  } catch {
    // A full or blocked storage only means the popup may show the notice again sooner.
  }
}

/** The notices not put off at `now`, oldest first (by `createdAt`, then id). */
export function pickVisible<T extends { id: string; createdAt: string }>(items: readonly T[], snoozed: Snoozed, now: number): T[] {
  return items
    .filter((item) => (snoozed[item.id] ?? 0) <= now)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
