import { VENDOR_JOB_RESPONSE_LABEL, type VendorJobResponseKind } from "@fa/shared";
import { StatusBadge, type Tone } from "./status-badge";

const TONE: Record<VendorJobResponseKind, Tone> = {
  ACCEPTED: "success",
  INTERESTED: "info",
  DECLINED: "neutral",
};

/** A vendor's answer to a job (T-879, D-258), used by the vendor portal and the requirement sheet. */
export function VendorJobResponseBadge({ response }: { response: VendorJobResponseKind }) {
  return <StatusBadge tone={TONE[response]}>{VENDOR_JOB_RESPONSE_LABEL[response]}</StatusBadge>;
}
