import { VENDOR_BROADCAST_KIND_LABEL, type VendorBroadcastKind } from "@fa/shared";
import { StatusBadge, type Tone } from "./status-badge";

const TONE: Record<VendorBroadcastKind, Tone> = {
  NEW_JOB: "success",
  JOB_UPDATED: "info",
  JOB_CLOSED: "neutral",
};

/** Why a broadcast was sent (T-890, D-300), used by the staff Broadcasts screen and the vendor portal. */
export function VendorBroadcastKindBadge({ kind }: { kind: VendorBroadcastKind }) {
  return <StatusBadge tone={TONE[kind]}>{VENDOR_BROADCAST_KIND_LABEL[kind]}</StatusBadge>;
}
