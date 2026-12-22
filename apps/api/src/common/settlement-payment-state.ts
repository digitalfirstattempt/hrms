/** What the bank has done about an approved final settlement. One with a net of 0 has nothing to pay, so it is never unpaid. */
export const SETTLEMENT_PAYMENT_STATES = [
  'UNPAID',
  'PAID',
  'NOTHING_DUE',
] as const;
export type SettlementPaymentState = (typeof SETTLEMENT_PAYMENT_STATES)[number];

export function settlementPaymentState(
  netPaise: number,
  paid: boolean,
): SettlementPaymentState {
  if (paid) return 'PAID';
  return netPaise > 0 ? 'UNPAID' : 'NOTHING_DUE';
}
