import { VENDOR_TICKET_STATUS_LABEL, type VendorTicketStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "./status-badge";

const TONE: Record<VendorTicketStatus, Tone> = {
  OPEN: "info",
  IN_REVIEW: "warning",
  RESOLVED: "success",
  REJECTED: "danger",
};

/** A vendor ticket's status (T-884): shown on the staff desk and in the vendor portal. */
export function VendorTicketStatusBadge({ status }: { status: VendorTicketStatus }) {
  return <StatusBadge tone={TONE[status]}>{VENDOR_TICKET_STATUS_LABEL[status]}</StatusBadge>;
}
