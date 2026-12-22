import { deployedOn } from '../common/deployed-on.js';
import type { Prisma } from '../generated/prisma/client.js';
import { audienceIds } from '../common/notification-audience.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  flagUnderCommitment,
  headcountNoticeKey,
  shortfallOf,
  underCommitmentMessage,
} from './headcount-commitment.js';

vi.mock('../common/notification-audience.js', () => ({
  audienceIds: vi.fn(),
}));
vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const CALLER = { id: 'u9', agencyId: 'agy-1' };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-05T20:00:00Z') }); // 6 Dec 01:30 IST
});
afterEach(() => {
  vi.useRealTimers();
});

describe('shortfallOf', () => {
  it.each([
    [null, 3, null],
    [null, 0, null],
    [5, 5, null],
    [5, 7, null],
    [0, 0, null],
    [0, 2, null],
    [5, 3, 2],
    [1, 0, 1],
    [5, 0, 5],
  ])('commitment %s, deployed %s gives %s', (committed, deployed, out) => {
    expect(shortfallOf(committed, deployed)).toBe(out);
  });
});

describe('headcountNoticeKey and underCommitmentMessage', () => {
  it('keys the notice by agreement and deployment', () => {
    expect(headcountNoticeKey('ag1', 'd1')).toBe('headcount:ag1:d1');
  });

  it('words the sentence exactly', () => {
    expect(underCommitmentMessage('Acme', 'Staffing 2026', 3, 5)).toBe(
      'The agreement "Staffing 2026" for Acme has 3 deployed, under its committed headcount of 5.',
    );
  });
});

describe('flagUnderCommitment', () => {
  function setup(agreement: unknown, deployed = 0) {
    const tx = {
      clientAgreement: { findUnique: vi.fn().mockResolvedValue(agreement) },
      employeeDeployment: { count: vi.fn().mockResolvedValue(deployed) },
    };
    return { tx, db: tx as unknown as Prisma.TransactionClient };
  }
  const agreement = (committedHeadcount: number | null) => ({
    id: 'ag1',
    title: 'Staffing 2026',
    committedHeadcount,
    client: { name: 'Acme', managerId: 'm1' },
  });

  beforeEach(() => {
    vi.mocked(audienceIds).mockReset().mockResolvedValue(['o1', 'm1']);
    vi.mocked(createNotifications).mockReset().mockResolvedValue(2);
  });

  it('does nothing without an agreement id', async () => {
    const { tx, db } = setup(null);
    expect(await flagUnderCommitment(db, CALLER, null, 'd1')).toBeNull();
    expect(tx.clientAgreement.findUnique).not.toHaveBeenCalled();
  });

  it('is null when the agreement is missing, and counts nothing', async () => {
    const { tx, db } = setup(null);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBeNull();
    expect(tx.clientAgreement.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ag1' } }),
    );
    expect(tx.employeeDeployment.count).not.toHaveBeenCalled();
  });

  it('is null when the agreement has no committed headcount', async () => {
    const { tx, db } = setup(agreement(null));
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBeNull();
    expect(tx.employeeDeployment.count).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('writes nothing when the commitment is met', async () => {
    const { db } = setup(agreement(2), 2);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBeNull();
    expect(audienceIds).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('counts only the people deployed on that agreement today', async () => {
    const { tx, db } = setup(agreement(2), 2);
    await flagUnderCommitment(db, CALLER, 'ag1', 'd1');
    expect(tx.employeeDeployment.count).toHaveBeenCalledWith({
      where: { agreementId: 'ag1', ...deployedOn('2026-12-06') },
    });
  });

  it('tells the Owners and the client manager, not the caller, once per deployment', async () => {
    const { db } = setup(agreement(5), 3);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBe(2);
    expect(audienceIds).toHaveBeenCalledWith(db, CALLER, {
      OR: [{ role: 'BOSS' }, { id: 'm1' }],
    });
    expect(createNotifications).toHaveBeenCalledWith(
      db,
      ['o1', 'm1'].map((userId) => ({
        userId,
        kind: 'HEADCOUNT_UNDER_COMMITMENT',
        documentKey: 'headcount:ag1:d1',
        message:
          'The agreement "Staffing 2026" for Acme has 3 deployed, under its committed headcount of 5.',
      })),
      { skipDuplicates: true },
    );
  });

  it('still returns the shortfall when nobody is left to tell', async () => {
    vi.mocked(audienceIds).mockResolvedValue([]);
    const { db } = setup(agreement(5), 4);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBe(1);
    expect(createNotifications).toHaveBeenCalledWith(db, [], {
      skipDuplicates: true,
    });
  });
});

describe('flagUnderCommitment more cases (r2-06 round 2)', () => {
  function setup(agreement: unknown, deployed = 0) {
    const tx = {
      clientAgreement: { findUnique: vi.fn().mockResolvedValue(agreement) },
      employeeDeployment: { count: vi.fn().mockResolvedValue(deployed) },
      user: {
        findMany: vi.fn().mockResolvedValue([{ id: 'o1' }, { id: 'm1' }]),
      },
    };
    return { tx, db: tx as unknown as Prisma.TransactionClient };
  }
  const agreement = (over: Record<string, unknown> = {}) => ({
    id: 'ag1',
    title: 'Staffing 2026',
    committedHeadcount: 1,
    client: { name: 'Acme', managerId: 'm1' },
    ...over,
  });

  beforeEach(() => {
    vi.mocked(audienceIds).mockReset().mockResolvedValue(['o1', 'm1']);
    vi.mocked(createNotifications).mockReset().mockResolvedValue(2);
  });

  it('a committed headcount of 0 never flags, even with no active deployment', async () => {
    const { tx, db } = setup(agreement({ committedHeadcount: 0 }), 0);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBeNull();
    expect(tx.employeeDeployment.count).toHaveBeenCalledTimes(1);
    expect(audienceIds).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('a shortfall of one at the boundary gives the exact notice', async () => {
    const { db } = setup(agreement({ committedHeadcount: 1 }), 0);
    expect(await flagUnderCommitment(db, CALLER, 'ag1', 'd1')).toBe(1);
    expect(createNotifications).toHaveBeenCalledWith(
      db,
      [
        {
          userId: 'o1',
          kind: 'HEADCOUNT_UNDER_COMMITMENT',
          documentKey: 'headcount:ag1:d1',
          message:
            'The agreement "Staffing 2026" for Acme has 0 deployed, under its committed headcount of 1.',
        },
        expect.objectContaining({ userId: 'm1' }),
      ],
      { skipDuplicates: true },
    );
  });

  it('keeps quotes in the title and the client name verbatim', async () => {
    const { db } = setup(
      agreement({
        title: 'Q "2026"',
        client: { name: 'Acme "North"', managerId: 'm1' },
      }),
      0,
    );
    await flagUnderCommitment(db, CALLER, 'ag1', 'd1');
    const rows = vi.mocked(createNotifications).mock.calls[0]?.[1] ?? [];
    expect(rows[0]?.message).toBe(
      'The agreement "Q "2026"" for Acme "North" has 0 deployed, under its committed headcount of 1.',
    );
  });

  it('lets a notification write failure out so the transaction rolls back', async () => {
    vi.mocked(createNotifications).mockRejectedValue(new Error('db down'));
    const { db } = setup(agreement(), 0);
    await expect(flagUnderCommitment(db, CALLER, 'ag1', 'd1')).rejects.toThrow(
      'db down',
    );
  });

  it('reads the agreement by id only and the people deployed today on that agreement only', async () => {
    const { tx, db } = setup(agreement({ committedHeadcount: 3 }), 2);
    await flagUnderCommitment(db, CALLER, 'ag1', 'd1');
    expect(tx.clientAgreement.findUnique).toHaveBeenCalledWith({
      where: { id: 'ag1' },
      select: {
        id: true,
        title: true,
        committedHeadcount: true,
        client: { select: { name: true, managerId: true } },
      },
    });
    expect(tx.employeeDeployment.count).toHaveBeenCalledWith({
      where: { agreementId: 'ag1', ...deployedOn('2026-12-06') },
    });
  });

  it('with the real audience the notice leaves out the person acting and stays in their agency', async () => {
    const actual = await vi.importActual<
      typeof import('../common/notification-audience.js')
    >('../common/notification-audience.js');
    vi.mocked(audienceIds).mockImplementation(actual.audienceIds);
    const { tx, db } = setup(agreement({ committedHeadcount: 5 }), 3);
    await flagUnderCommitment(db, { id: 'u9', agencyId: 'agy-1' }, 'ag1', 'd1');
    expect(tx.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { OR: [{ role: 'BOSS' }, { id: 'm1' }] },
            { agencyId: 'agy-1', archivedAt: null, id: { not: 'u9' } },
          ],
        },
        take: actual.NOTIFICATION_AUDIENCE_MAX + 1,
      }),
    );
  });
});
