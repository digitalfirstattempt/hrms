import { StatusBadge } from "@/components/patterns/status-badge";
import { contractEndsLabel } from "@/lib/contract-expiry";

/** "Contract ends in N days" (T-773): shown only while the API sends `contractEndsInDays`. */
export function ContractChip({ days }: { days: number | null }) {
  if (days === null) return null;
  return <StatusBadge tone="warning">{contractEndsLabel(days)}</StatusBadge>;
}
