import { REENGAGE_COOLDOWN_DAYS } from '@fa/shared';
import { ACTIVE_DO_NOT_CONTACT } from './contact-rule.js';
import {
  candidateScope,
  reengagementCandidateScope,
} from '../common/data-scope.js';
import { daysAgo } from './contact-rule.js';
import { contactBlock, reengagementWhere } from './reengagement.js';
import { ListReengagementQuery } from './dto/list-reengagement.query.js';

const NOW = new Date('2026-11-03T06:00:00Z');
const recruiter = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'r1',
  role: 'RECRUITER',
  reportsToId: 't1',
} as const;

function query(extra: Partial<ListReengagementQuery> = {}) {
  return Object.assign(new ListReengagementQuery(), extra);
}

describe('daysAgo', () => {
  it('steps back whole days from the given moment', () => {
    expect(daysAgo(NOW, 14).toISOString()).toBe('2026-10-20T06:00:00.000Z');
    expect(daysAgo(NOW, 0)).toEqual(NOW);
  });
});

describe('contactBlock', () => {
  it('blocks on do not contact, or on a recent contact that does not invite a retry', () => {
    expect(contactBlock(NOW)).toEqual({
      OR: [
        ACTIVE_DO_NOT_CONTACT,
        {
          createdAt: { gte: daysAgo(NOW, REENGAGE_COOLDOWN_DAYS) },
          outcome: {
            notIn: [
              'CALL_BACK_LATER',
              'NO_RESPONSE',
              'NOT_CONNECTED',
              'CONTACTED',
              'DO_NOT_CONTACT',
            ],
          },
        },
      ],
    });
  });
});

describe('reengagementWhere', () => {
  const filters = (extra: Partial<ListReengagementQuery> = {}) =>
    (reengagementWhere(recruiter, query(extra), NOW).AND ?? []) as object[];

  it('always scopes, leaves out archived, partner agency, in-pipeline and do-not-contact candidates', () => {
    const f = filters();
    expect(f).toContainEqual({ archivedAt: null, vendorId: null });
    expect(f).toContainEqual({
      contacts: { none: ACTIVE_DO_NOT_CONTACT },
    });
    expect(JSON.stringify(f)).toContain('"stage":{"not":"DROPPED"}');
    // A colleague's candidate the recruiter only reads through a submission is no one to call (T-2529).
    expect(f[0]).toEqual(reengagementCandidateScope(recruiter));
    expect(f[0]).not.toEqual(candidateScope(recruiter));
  });

  it('defaults to 30 idle days and ready contacts; idleDays 0 drops the idle rule', () => {
    const cutoff = daysAgo(NOW, 30);
    expect(filters()).toContainEqual({ createdAt: { lte: cutoff } });
    expect(filters()).toContainEqual({
      contacts: { none: contactBlock(NOW) },
    });
    expect(filters({ idleDays: 0 })).not.toContainEqual({
      createdAt: { lte: cutoff },
    });
  });

  it('turns the contact filter into the log conditions', () => {
    expect(filters({ contact: 'never' })).toContainEqual({
      contacts: { none: {} },
    });
    expect(filters({ contact: 'recent' })).toContainEqual({
      contacts: {
        some: { createdAt: { gte: daysAgo(NOW, REENGAGE_COOLDOWN_DAYS) } },
      },
    });
  });

  it('adds profile filters only when given', () => {
    expect(
      filters({
        location: 'Pune',
        minExperienceMonths: 12,
        maxExperienceMonths: 36,
        maxNoticePeriodDays: 30,
      }),
    ).toEqual(
      expect.arrayContaining([
        { currentLocation: { contains: 'Pune', mode: 'insensitive' } },
        { experienceMonths: { gte: 12 } },
        { experienceMonths: { lte: 36 } },
        { noticePeriodDays: { lte: 30 } },
      ]),
    );
    expect(JSON.stringify(filters())).not.toContain('experienceMonths');
  });
});
