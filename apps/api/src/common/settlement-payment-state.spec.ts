import { settlementPaymentState } from './settlement-payment-state.js';

describe('settlementPaymentState (T-2508, D-22508b)', () => {
  it.each([
    [1, false, 'UNPAID'],
    [0, false, 'NOTHING_DUE'],
    [1, true, 'PAID'],
    [0, true, 'PAID'],
  ])('net %i, paid %s is %s', (net, paid, state) => {
    expect(settlementPaymentState(net, paid)).toBe(state);
  });
});
