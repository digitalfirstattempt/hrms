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

{
  describe('Subscriptions: notice mail', () => {
    it('writes each expiry mail for a trial or a plan, with the grace sentence in the right shape', () => {
      const base = {
        to: 'deepa@example.test',
        ownerName: 'Deepa',
        agencyName: 'Deepa Staffing',
        periodEnd: new Date('2026-06-30T00:00:00.000Z'),
        link: 'http://localhost/subscription',
      };
      const text = (extra: object) =>
        subscriptionNoticeMail({
          ...base,
          kind: 'LAPSED',
          trial: true,
          graceDays: 1,
          ...extra,
        }).text;
      expect(text({})).toContain('keeps working for 1 day.');
      expect(text({ graceDays: 7 })).toContain('keeps working for 7 days.');
      expect(text({ graceDays: 0 })).toContain(
        'The workspace is now read only',
      );
      const plan = subscriptionNoticeMail({
        ...base,
        kind: 'LAPSED',
        trial: false,
        graceDays: 3,
      });
      expect(plan.subject).toBe('The plan of Deepa Staffing has ended');
      const soon = subscriptionNoticeMail({
        ...base,
        kind: 'EXPIRING_7',
        trial: true,
        graceDays: 3,
      });
      expect(soon.subject).toContain('trial');
      const tomorrow = subscriptionNoticeMail({
        ...base,
        kind: 'EXPIRING_1',
        trial: false,
        graceDays: 3,
      });
      expect(tomorrow.text).toContain('Deepa Staffing');
    });
  });
}
