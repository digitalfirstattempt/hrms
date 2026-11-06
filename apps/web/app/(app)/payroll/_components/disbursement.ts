import { DISBURSEMENT_EXCEPTION_LABEL, DISBURSEMENT_STATE_LABEL, type DisbursementException, type DisbursementState } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";
import { rupeeInputToPaise } from "@/lib/money";

export const STATE_TONE: Record<DisbursementState, Tone> = { PENDING: "neutral", PART_PAID: "warning", PAID: "success" };
export const EXCEPTION_TONE: Record<DisbursementException, Tone> = { FAILED: "danger", REVERSED: "danger", PART_PAID: "warning" };
export { DISBURSEMENT_EXCEPTION_LABEL, DISBURSEMENT_STATE_LABEL };

/**
 * The amount field of a payment as integer paise, or the sentence to show beside it. `limitPaise` is the most this payslip can take
 * (what is still owed for a payment, the net for a failed attempt); the API checks it again.
 */
export function parseAmount(text: string, limitPaise: number): { paise: number } | { error: string } {
  const paise = rupeeInputToPaise(text);
  if (paise === null) return { error: "Enter the amount." };
  if (paise === undefined) return { error: "Enter the amount in rupees, with at most two decimals." };
  if (paise < 1) return { error: "The amount must be more than zero." };
  if (paise > limitPaise) return { error: "The amount is more than this payslip can take." };
  return { paise };
}
