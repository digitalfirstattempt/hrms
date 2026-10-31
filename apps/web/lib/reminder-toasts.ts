/** Reminder toasts already shown in this browser tab, kept for the session so a reload does not show them again (T-770, D-102). */
const ANNOUNCED_KEY = "fa:announced-reminders";

/** Ids kept; a person has a handful of reminders a day, so this never drops one still unread in practice. */
const KEEP = 50;

export function readAnnounced(storage: Pick<Storage, "getItem">): Set<string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(ANNOUNCED_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeAnnounced(storage: Pick<Storage, "setItem">, ids: Iterable<string>): void {
  try {
    storage.setItem(ANNOUNCED_KEY, JSON.stringify([...ids].slice(-KEEP)));
  } catch {
    // A full or blocked storage only means a reload may show a toast again.
  }
}

/** The notifications whose toast has not been shown yet, in the order given. */
export function pickUnannounced<T extends { id: string }>(items: readonly T[], announced: ReadonlySet<string>): T[] {
  return items.filter((item) => !announced.has(item.id));
}
