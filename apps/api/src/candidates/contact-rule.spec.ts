import { CONTACT_OUTCOMES, type ContactOutcome } from '@fa/shared';
import {
  ACTIVE_DO_NOT_CONTACT,
  contactBlockedIds,
  coolingDown,
  LIVE_PIPELINE,
  pipelineStopsContact,
} from './contact-rule.js';

const NOW = new Date('2026-12-26T06:00:00.000Z');

describe('pipelineStopsContact (T-2548, D-22548)', () => {
  it('stops a new contact only after Interested', () => {
    expect(CONTACT_OUTCOMES.filter(pipelineStopsContact)).toEqual([
      'INTERESTED',
    ]);
    expect(pipelineStopsContact(null)).toBe(false);
  });
});

describe('contactBlockedIds (T-2548)', () => {
  const build = () => {
    const db = {
      submission: {
        findMany: vi.fn(async (_args: unknown) => [] as unknown[]),
      },
      candidateContact: {
        findMany: vi.fn(async (_args: unknown) => [] as unknown[]),
      },
    };
    const run = (ids: string[], last: Record<string, ContactOutcome>) =>
      contactBlockedIds(
        db as never,
        'me',
        ids,
        new Map(Object.entries(last).map(([id, outcome]) => [id, { outcome }])),
        NOW,
      );
    return { db, run };
  };

  it('reads nothing for an empty page or candidates nobody contacted', async () => {
    const { db, run } = build();
    expect((await run([], {})).size).toBe(0);
    expect((await run(['a'], {})).size).toBe(0);
    expect(db.submission.findMany).not.toHaveBeenCalled();
    expect(db.candidateContact.findMany).not.toHaveBeenCalled();
  });

  it('asks about a live job only for the ones whose last contact is Interested, in any scope', async () => {
    const { db, run } = build();
    db.submission.findMany.mockResolvedValue([{ candidateId: 'a' }]);
    const out = await run(['a', 'b', 'c'], {
      a: 'INTERESTED',
      b: 'NOT_CONNECTED',
    });
    expect([...out]).toEqual(['a']);
    expect(db.submission.findMany).toHaveBeenCalledWith({
      where: { candidateId: { in: ['a'] }, ...LIVE_PIPELINE },
      distinct: ['candidateId'],
      select: { candidateId: true },
    });
  });

  it('blocks do not contact for everyone, and the cool-down for everyone but who logged the latest answer', async () => {
    const { db, run } = build();
    db.candidateContact.findMany
      .mockResolvedValueOnce([{ candidateId: 'dnc' }])
      .mockResolvedValueOnce([
        { candidateId: 'mine', contactedById: 'me' },
        { candidateId: 'other', contactedById: 'them' },
      ]);
    const last = {
      dnc: 'DO_NOT_CONTACT',
      mine: 'NOT_INTERESTED',
      other: 'NOT_INTERESTED',
    } as const;
    expect([...(await run(Object.keys(last), last))].sort()).toEqual([
      'dnc',
      'other',
    ]);
    expect(db.submission.findMany).not.toHaveBeenCalled();
    const among = { candidateId: { in: ['dnc', 'mine', 'other'] } };
    expect(db.candidateContact.findMany.mock.calls).toEqual([
      [
        expect.objectContaining({
          where: { ...among, ...ACTIVE_DO_NOT_CONTACT },
        }),
      ],
      [
        expect.objectContaining({
          where: { ...among, ...coolingDown(NOW) },
          orderBy: { createdAt: 'desc' },
        }),
      ],
    ]);
  });
});
