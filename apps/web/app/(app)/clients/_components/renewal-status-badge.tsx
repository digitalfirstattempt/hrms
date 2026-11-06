import { AGREEMENT_RENEWAL_STATUS_LABEL, type AgreementRenewalStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<AgreementRenewalStatus, Tone> = { RENEWED: "success", NOT_RENEWING: "neutral", LAPSED: "danger" };

/** Where an agreement's renewal stands (T-908, D-364); nothing is shown while nobody has decided. */
export function RenewalStatusBadge({ status }: { status: AgreementRenewalStatus | null }) {
  if (!status) return null;
  return <StatusBadge tone={TONE[status]}>{AGREEMENT_RENEWAL_STATUS_LABEL[status]}</StatusBadge>;
}
