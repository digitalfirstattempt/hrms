/** Letters and digits that are hard to mix up when read out or typed (no 0/O, 1/l/I). */
const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A random 12-character password for a new vendor login, made in the browser; staff share it with the vendor. */
export function generatePassword(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(12));
  return Array.from(bytes, (b) => PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]).join("");
}

/** A success rate from the API ("14.3%"); the API sends `null` when the vendor supplied nobody. */
export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

/** Average days from the API ("3.5 days", "1 day"); `null` when no candidate has been submitted yet. */
export function formatDays(value: number | null): string {
  if (value === null) return "—";
  return `${value} ${value === 1 ? "day" : "days"}`;
}
