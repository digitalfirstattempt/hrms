import { CLIENT_STATUS_LABEL, type ClientStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<ClientStatus, Tone> = {
  ACTIVE: "success",
  ON_HOLD: "warning",
  CLOSED: "neutral",
};

export function ClientStatusBadge({ status }: { status: ClientStatus }) {
  return <StatusBadge tone={TONE[status]}>{CLIENT_STATUS_LABEL[status]}</StatusBadge>;
}
