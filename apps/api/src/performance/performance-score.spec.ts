import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  monthExtras,
  readPoints,
  scorePerson,
  withBadges,
} from './performance-score.js';

const ANN = 'ann';

async function run(
  interviews: unknown[],
  selections: unknown[],
  before: unknown[],
) {
  const groupBy = vi
    .fn()
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce(before);
  const queryRaw = vi.fn().mockResolvedValue(interviews);
  const db = { $queryRaw: queryRaw, submission: { groupBy } };
  const extras = await monthExtras(
    db as unknown as Prisma.TransactionClient,
    [ANN, 'bob'],
    '2026-10',
  );
  return { extras, groupBy, queryRaw };
}

describe('monthExtras', () => {
  it('counts interviews, selections and earlier joinings, zeros for no activity', async () => {
    const { extras } = await run(
      [{ ownerId: ANN, n: 4 }],
      [{ ownerId: ANN, _count: { _all: 2 } }],
      [{ ownerId: 'bob', _count: { _all: 1 } }],
    );
    expect(extras.get(ANN)).toEqual({
      interviews: 4,
      selections: 2,
      joinedBefore: 0,
    });
    expect(extras.get('bob')).toEqual({
      interviews: 0,
      selections: 0,
      joinedBefore: 1,
    });
  });

  it('counts a selection from the stage log inside the India month, for a live submission, once', async () => {
    const { groupBy } = await run([], [], []);
    expect(groupBy.mock.calls[0]?.[0].where).toEqual({
      AND: [
        LIVE_SUBMISSION,
        { ownerId: { in: [ANN, 'bob'] } },
        {
          stageChanges: {
            some: {
              toStage: 'SELECTED',
              createdAt: {
                gte: new Date('2026-09-30T18:30:00.000Z'),
                lt: new Date('2026-10-31T18:30:00.000Z'),
              },
            },
          },
        },
      ],
    });
  });

  it('counts earlier joinings by joining date for a submission at Joined (D-095)', async () => {
    const { groupBy } = await run([], [], []);
    expect(groupBy.mock.calls[1]?.[0].where).toEqual({
      AND: [
        JOINED_SUBMISSION,
        { ownerId: { in: [ANN, 'bob'] } },
        {
          joining: {
            joiningDate: { lt: new Date('2026-10-01T00:00:00.000Z') },
          },
        },
      ],
    });
  });

  it('reads interviews of live submissions the person owns, cancelled ones left out', async () => {
    const { queryRaw } = await run([], [], []);
    const [strings] = queryRaw.mock.calls[0] as [TemplateStringsArray];
    const sql = strings.join('?');
    expect(sql).toContain(`i."status" <> 'CANCELLED'`);
    expect(sql).toContain('s."ownerId" = ANY(');
    expect(sql).toContain('s."archivedAt" IS NULL');
    expect(sql).toContain('c."archivedAt" IS NULL');
    expect(sql).toContain('r."archivedAt" IS NULL');
  });
});

describe('readPoints', () => {
  it('reads the four point settings by key', async () => {
    const get = vi.fn((key: string) =>
      Promise.resolve(
        {
          'performance.pointsPerSubmission': 1,
          'performance.pointsPerInterview': 2,
          'performance.pointsPerSelection': 3,
          'performance.pointsPerJoining': 4,
        }[key],
      ),
    );
    expect(
      await readPoints(
        { get } as unknown as Parameters<typeof readPoints>[0],
        '00000000-0000-4000-8000-000000000001',
      ),
    ).toEqual({ submission: 1, interview: 2, selection: 3, joining: 4 });
  });
});

describe('scorePerson / withBadges', () => {
  const points = { submission: 1, interview: 2, selection: 5, joining: 10 };

  it('multiplies each count by its points', () => {
    expect(
      scorePerson(
        { submissions: 3, joinings: 1 },
        { interviews: 2, selections: 1, joinedBefore: 0 },
        points,
      ).score,
    ).toBe(22);
  });

  it('gives top of the month to everyone on the top score, never at 0 points', () => {
    const person = (score: number) => ({
      submissions: 0,
      joinings: 0,
      interviews: 0,
      selections: 0,
      joinedBefore: 0,
      score,
    });
    expect(
      withBadges([person(7), person(7), person(3)]).map((p) => p.badges),
    ).toEqual([['TOP_OF_MONTH'], ['TOP_OF_MONTH'], []]);
    expect(withBadges([person(0), person(0)]).map((p) => p.badges)).toEqual([
      [],
      [],
    ]);
  });
});
