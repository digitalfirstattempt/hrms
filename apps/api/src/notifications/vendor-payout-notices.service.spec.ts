import { describe, expect, it } from 'vitest';
import {
  payoutNotices,
  payoutDueKey,
  type NoticePayout,
} from './vendor-payout-notices.service.js';

const payout = (over: Partial<NoticePayout> = {}): NoticePayout => ({
  id: 'p1',
  code: 7,
  vendorName: 'Deepa Staffing',
  kind: 'FLAT',
  basisPoints: null,
  amountPaise: 5_000_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  invoice: {
    totalPaise: 1_000_000,
    offsetPaise: 0,
    receipts: [
      { receivedOn: '2026-11-10', paise: 500_000 },
      { receivedOn: '2026-11-15', paise: 500_000 },
    ],
  },
  ...over,
});

describe('payoutNotices (T-1711, T-2064)', () => {
  it('gives one notice per receipt whose part falls due today or later', () => {
    expect(payoutNotices(payout(), '2026-11-17')).toEqual([
      {
        kind: 'VENDOR_PAYOUT_DUE',
        key: payoutDueKey('p1', '2026-11-10'),
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing falls due on 17 Nov 2026: the client paid on 10 Nov 2026.',
      },
      {
        kind: 'VENDOR_PAYOUT_DUE',
        key: 'payout-due:p1:2026-11-15',
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing falls due on 22 Nov 2026: the client paid on 15 Nov 2026.',
      },
    ]);
  });
  it('gives an overdue notice instead once the due day has passed and the part is unpaid', () => {
    expect(payoutNotices(payout(), '2026-11-18')).toEqual([
      {
        kind: 'VENDOR_PAYOUT_OVERDUE',
        key: 'payout-overdue:p1:2026-11-10',
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing is overdue: it fell due on 17 Nov 2026 (the client paid on 10 Nov 2026).',
      },
      expect.objectContaining({
        kind: 'VENDOR_PAYOUT_DUE',
        key: 'payout-due:p1:2026-11-15',
      }),
    ]);
  });
  it('gives none for a part already paid', () => {
    expect(
      payoutNotices(payout({ paidPaise: 2_500_000 }), '2026-11-17').map(
        (n) => n.key,
      ),
    ).toEqual(['payout-due:p1:2026-11-15']);
    expect(
      payoutNotices(payout({ paidPaise: 2_500_000 }), '2026-11-30').map(
        (n) => n.key,
      ),
    ).toEqual(['payout-overdue:p1:2026-11-15']);
    expect(
      payoutNotices(payout({ paidPaise: 5_000_000 }), '2026-11-30'),
    ).toEqual([]);
  });
});
