import type { ContractEndSource } from "@fa/shared";
import { StatusBadge } from "@/components/patterns/status-badge";
import { contractEndsLabel } from "@/lib/contract-expiry";

/** "Agreement ends in N days" (T-773, T-2507): shown only while the API sends `contractEndsInDays`. */
export function ContractChip({ days, from }: { days: number | null; from: ContractEndSource | null }) {
  if (days === null) return null;
  return <StatusBadge tone={days < 0 ? "danger" : "warning"}>{contractEndsLabel(days, from)}</StatusBadge>;
}
