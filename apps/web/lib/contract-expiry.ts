import type { ContractEndSource } from "@fa/shared";

/**
 * "Agreement ends in 6 days", "Contract ended 2 days ago" (T-773, D-113, T-2507): the words for a contract to renew `days`
 * India days from today, by what ends: an agreement, or the contract end date on the client. The API sends the number only
 * while the renewal is open, so the chip, the dashboard and Renewals show the same contracts.
 */
export function contractEndsLabel(days: number, from: ContractEndSource | null = "CLIENT") {
  const what = from === "AGREEMENT" ? "Agreement" : "Contract";
  if (days < 0) return days === -1 ? `${what} ended yesterday` : `${what} ended ${-days} days ago`;
  if (days === 0) return `${what} ends today`;
  return days === 1 ? `${what} ends tomorrow` : `${what} ends in ${days} days`;
}
