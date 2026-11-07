import { describe, expect, it } from 'vitest';
import { subscriptionNoticeMail } from './subscription-notice-mail.js';

const lapsed = (graceDays: number) =>
  subscriptionNoticeMail({
    kind: 'LAPSED',
    to: 'deepa@example.com',
    ownerName: 'Deepa',
    agencyName: 'Deepa Agency',
    periodEnd: new Date('2026-11-01T00:00:00Z'),
    trial: false,
    link: 'http://localhost:3000/subscription',
    graceDays,
  }).text;

describe('subscriptionNoticeMail LAPSED grace wording (T-1591)', () => {
  it('says read only now when there is no grace', () => {
    const text = lapsed(0);
    expect(text).toContain('The workspace is now read only');
    expect(text).not.toContain('keeps working');
  });

  it('uses the singular for one day', () => {
    expect(lapsed(1)).toContain('Everything keeps working for 1 day.');
  });

  it('names the configured number of days', () => {
    expect(lapsed(14)).toContain('Everything keeps working for 14 days.');
  });
});
