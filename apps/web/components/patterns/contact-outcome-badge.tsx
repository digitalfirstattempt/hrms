import { CONTACT_OUTCOME_LABEL, type ContactOutcome } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

/** Tone per contact outcome (T-2458): Interested is good news, a missed call waits, Do not contact is a stop. */
export const CONTACT_OUTCOME_TONE: Record<ContactOutcome, Tone> = {
  INTERESTED: "success",
  CALL_BACK_LATER: "info",
  CONTACTED: "primary",
  NO_RESPONSE: "warning",
  NOT_CONNECTED: "warning",
  NOT_INTERESTED: "neutral",
  DO_NOT_CONTACT: "danger",
};

/** A candidate's contact outcome as a pill, labelled from `CONTACT_OUTCOME_LABEL`. */
export function ContactOutcomeBadge({ outcome }: { outcome: ContactOutcome }) {
  return <StatusBadge tone={CONTACT_OUTCOME_TONE[outcome]}>{CONTACT_OUTCOME_LABEL[outcome]}</StatusBadge>;
}
