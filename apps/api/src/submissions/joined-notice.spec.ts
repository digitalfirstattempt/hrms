import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import {
  handoffMessage,
  joinedMessage,
  notifyJoined,
  selectedMessage,
} from './joined-notice.js';

const move = {
  submissionId: 's1',
  from: 'SELECTED' as const,
  to: 'JOINED' as const,
  changedById: 'mover',
};

/** Recruiter rec, under Team Lead tl1, under Manager mgr0, under Owner boss; client Manager mgr under boss. */
function fakeTx(reportsTo: object | null) {
  /** What the three people reads answer: the Accounts audience, the line's recipients, the delivery-rule lookup. */
  const rows = {
    accounts: [] as { id: string }[],
    recipients: [{ id: 'boss' }, { id: 'rec' }] as { id: string }[],
  };
  const findMany = vi.fn(async (args: { where: Record<string, unknown> }) => {
    if (args.where.AND) return rows.accounts;
    if (args.where.archivedAt === null) return rows.recipients;
    return rows.recipients.map((r) => ({ ...r, mutedNotificationKinds: [] }));
  });
  const tx = {
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: 'rec',
          role: 'RECRUITER',
          reportsTo,
        },
        candidate: { name: 'Deepa', vendorId: null },
        requirement: {
          assignments: [],
          covers: [],
          client: {
            name: 'Acme',
            agencyId: '00000000-0000-4000-8000-000000000001',
            managerId: 'mgr',
            onboardingOwner: null,
            agency: { onboardingOwner: null },
            manager: {
              reportsTo: {
                agencyId: '00000000-0000-4000-8000-000000000001',
                id: 'boss2',
                role: 'BOSS',
              },
            },
          },
        },
      }),
    },
    user: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Tina' }),
      findMany,
    },
    notification: {
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
      createManyAndReturn: vi.fn().mockResolvedValue([]),
    },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return {
    tx: tx as unknown as Prisma.TransactionClient,
    raw: tx,
    findMany,
    rows,
  };
}

type Where = { archivedAt: null; agencyId: string; id: { in: string[] } };

/** The `where` of each read of the line's recipients (the reads that bind `archivedAt`), in call order. */
function recipientWheres(findMany: {
  mock: { calls: { where: Record<string, unknown> }[][] };
}): Where[] {
  return findMany.mock.calls
    .map((c) => c[0]?.where)
    .filter((w) => w?.archivedAt === null && !w.AND) as Where[];
}

const line = {
  id: 'tl1',
  role: 'TL',
  reportsTo: {
    id: 'mgr0',
    role: 'MANAGER',
    reportsTo: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 'boss',
      role: 'BOSS',
    },
  },
};

describe('notifyJoined', () => {
  it('does nothing for a move to any other stage', async () => {
    const { tx, raw } = fakeTx(line);
    await notifyJoined(tx, { ...move, to: 'DROPPED' });
    expect(raw.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(raw.notification.createMany).not.toHaveBeenCalled();
  });

  it('asks for the owner, the Team Lead, the client Manager and the Owners above, active only', async () => {
    const { tx, findMany } = fakeTx(line);
    await notifyJoined(tx, move);
    const where = recipientWheres(findMany)[0];
    expect(where.archivedAt).toBeNull();
    expect([...where.id.in].sort()).toEqual([
      'boss',
      'boss2',
      'mgr',
      'rec',
      'tl1',
    ]);
  });

  it.each([
    ['is not told, not being on the job', [], [], null, false],
    ['is told when put on the job', [{ userId: 'tl1' }], [], null, true],
    [
      'is not told as a temporary cover',
      [{ userId: 'tl1' }],
      [{ toUserId: 'tl1' }],
      null,
      false,
    ],
    [
      'is told as the onboarding owner',
      [],
      [],
      { id: 'tl1', role: 'TL', reportsToId: 'mgr', archivedAt: null },
      true,
    ],
  ])(
    'a vendor’s candidate: the recruiter’s Team Lead %s (T-2486a)',
    async (_label, assignments, covers, onboardingOwner, told) => {
      const { tx, raw, findMany } = fakeTx(line);
      const reply = await raw.submission.findUniqueOrThrow();
      raw.submission.findUniqueOrThrow.mockResolvedValue({
        ...reply,
        candidate: { name: 'Deepa', vendorId: 'v1' },
        requirement: {
          assignments,
          covers,
          client: { ...reply.requirement.client, onboardingOwner },
        },
      });
      await notifyJoined(tx, move);
      const ids = recipientWheres(findMany)[0]?.id.in;
      expect(ids?.includes('tl1')).toBe(told);
      // Everyone else on the line is told as before.
      expect(ids).toEqual(
        expect.arrayContaining(['rec', 'mgr', 'boss', 'boss2']),
      );
    },
  );

  it('adds the named onboarding owner, else the agency default when they may see the client (T-1715)', async () => {
    const { tx, raw, findMany } = fakeTx(line);
    const reply = await raw.submission.findUniqueOrThrow();
    const ops = { id: 'ops', role: 'TL', reportsToId: 'mgr', archivedAt: null };
    raw.submission.findUniqueOrThrow.mockResolvedValue({
      ...reply,
      requirement: {
        assignments: [],
        covers: [],
        client: { ...reply.requirement.client, onboardingOwner: ops },
      },
    });
    await notifyJoined(tx, {
      ...move,
      to: 'SELECTED',
      from: 'INTERVIEW_COMPLETED',
    });
    expect(recipientWheres(findMany)[0]?.id.in).toContain('ops');

    const other = {
      id: 'tl9',
      role: 'TL',
      reportsToId: 'mgr9',
      archivedAt: null,
    };
    raw.submission.findUniqueOrThrow.mockResolvedValue({
      ...reply,
      requirement: {
        assignments: [],
        covers: [],
        client: {
          ...reply.requirement.client,
          agency: { onboardingOwner: other },
        },
      },
    });
    await notifyJoined(tx, move);
    expect(recipientWheres(findMany)[1]?.id.in).not.toContain('tl9');
  });

  it('never asks for the caller', async () => {
    const { tx, findMany } = fakeTx(line);
    await notifyJoined(tx, { ...move, changedById: 'tl1' });
    expect(recipientWheres(findMany)[0]?.id.in).not.toContain('tl1');
  });

  it('skips the Team Lead when the owner reports to a Manager, and copes with no line', async () => {
    const { tx, findMany } = fakeTx({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 'mgr0',
      role: 'MANAGER',
      reportsTo: null,
    });
    await notifyJoined(tx, move);
    expect([...(recipientWheres(findMany)[0]?.id.in ?? [])].sort()).toEqual([
      'boss2',
      'mgr',
      'rec',
    ]);
    const none = fakeTx(null);
    await notifyJoined(none.tx, move);
    expect(
      [...(recipientWheres(none.findMany)[0]?.id.in ?? [])].sort(),
    ).toEqual(['boss2', 'mgr', 'rec']);
  });

  it('writes one CANDIDATE_JOINED row per person', async () => {
    const { tx, raw } = fakeTx(line);
    await notifyJoined(tx, move);
    const message = joinedMessage('Tina', 'Deepa', 'Acme');
    expect(raw.notification.createMany).toHaveBeenCalledWith({
      data: [
        { userId: 'boss', kind: 'CANDIDATE_JOINED', message },
        { userId: 'rec', kind: 'CANDIDATE_JOINED', message },
      ],
      skipDuplicates: undefined,
    });
  });

  it('writes CANDIDATE_SELECTED rows on a move to Selected (T-1649)', async () => {
    const { tx, raw, rows } = fakeTx(line);
    rows.recipients = [{ id: 'boss' }];
    await notifyJoined(tx, {
      ...move,
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
    });
    const message = selectedMessage('Tina', 'Deepa', 'Acme');
    expect(raw.notification.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'boss', kind: 'CANDIDATE_SELECTED', message }],
      skipDuplicates: undefined,
    });
  });

  it('hands a Selected candidate to the onboarding person with JOINING_HANDOFF, the rest get CANDIDATE_SELECTED (T-2157)', async () => {
    const { tx, raw, rows } = fakeTx(line);
    rows.recipients = [{ id: 'boss' }, { id: 'mgr' }];
    await notifyJoined(tx, {
      ...move,
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
    });
    // No named owner and no agency default: the client's Manager is the onboarding person (D-2191).
    expect(raw.notification.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            userId: 'boss',
            kind: 'CANDIDATE_SELECTED',
            message: selectedMessage('Tina', 'Deepa', 'Acme'),
          },
          {
            userId: 'mgr',
            kind: 'JOINING_HANDOFF',
            message: handoffMessage('Tina', 'Deepa', 'Acme'),
          },
        ],
      }),
    );
  });

  it('sends no handoff on a move to Joined', async () => {
    const { tx, raw, rows } = fakeTx(line);
    rows.recipients = [{ id: 'mgr' }];
    await notifyJoined(tx, move);
    expect(raw.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'mgr',
          kind: 'CANDIDATE_JOINED',
          message: joinedMessage('Tina', 'Deepa', 'Acme'),
        },
      ],
      skipDuplicates: undefined,
    });
  });

  describe('Accounts (T-2435, CH-07)', () => {
    const AGENCY = '00000000-0000-4000-8000-000000000001';
    const joinedRows = (raw: { notification: { createMany: unknown } }) =>
      (
        (raw.notification.createMany as ReturnType<typeof vi.fn>).mock
          .calls[0]?.[0] as { data: { userId: string; kind: string }[] }
      )?.data ?? [];

    it('asks for the active Accounts of the client agency, never the mover, on a move to Joined', async () => {
      const { tx, findMany } = fakeTx(line);
      await notifyJoined(tx, move);
      const audience = findMany.mock.calls
        .map((c) => c[0]?.where as { AND?: unknown[] })
        .find((w) => w.AND);
      expect(audience).toEqual({
        AND: [
          { role: 'ACCOUNTS' },
          { agencyId: AGENCY, archivedAt: null, id: { not: 'mover' } },
        ],
      });
    });

    it('writes one amount-free CANDIDATE_JOINED row for an in-agency Accounts person', async () => {
      const { tx, raw, rows } = fakeTx(line);
      rows.accounts = [{ id: 'acc' }];
      rows.recipients = [{ id: 'boss' }, { id: 'acc' }];
      await notifyJoined(tx, move);
      const written = joinedRows(raw);
      expect(written.filter((r) => r.userId === 'acc')).toEqual([
        {
          userId: 'acc',
          kind: 'CANDIDATE_JOINED',
          message: joinedMessage('Tina', 'Deepa', 'Acme'),
        },
      ]);
      expect(joinedMessage('Tina', 'Deepa', 'Acme')).not.toMatch(/₹|Rs|\d/);
    });

    it('binds the final read to the client agency and archivedAt, so another agency or an archived person gets no row', async () => {
      const { tx, raw, findMany, rows } = fakeTx(line);
      rows.accounts = [{ id: 'acc-other-agency' }, { id: 'acc-archived' }];
      // The read answers only the in-agency active person: the others are filtered by its where.
      rows.recipients = [{ id: 'boss' }];
      await notifyJoined(tx, move);
      const where = recipientWheres(findMany)[0];
      expect(where?.agencyId).toBe(AGENCY);
      expect(where?.archivedAt).toBeNull();
      expect(where?.id.in).toContain('acc-other-agency');
      expect(joinedRows(raw).map((r) => r.userId)).toEqual(['boss']);
    });

    it('does not add Accounts on a move to Selected', async () => {
      const { tx, findMany, rows } = fakeTx(line);
      rows.accounts = [{ id: 'acc' }];
      await notifyJoined(tx, {
        ...move,
        from: 'INTERVIEW_COMPLETED',
        to: 'SELECTED',
      });
      expect(findMany.mock.calls.some((c) => c[0]?.where.AND)).toBe(false);
      expect(recipientWheres(findMany)[0]?.id.in).not.toContain('acc');
    });

    it('never tells an Accounts person who made the move (the audience leaves the mover out)', async () => {
      const { tx, findMany } = fakeTx(line);
      await notifyJoined(tx, { ...move, changedById: 'acc-mover' });
      const audience = findMany.mock.calls
        .map((c) => c[0]?.where as { AND: { id?: unknown }[] })
        .find((w) => w.AND);
      expect(audience?.AND[1]).toMatchObject({ id: { not: 'acc-mover' } });
      expect(recipientWheres(findMany)[0]?.id.in).not.toContain('acc-mover');
    });

    it('writes one row, not two, for a person who is on the line and in the audience', async () => {
      const { tx, raw, findMany, rows } = fakeTx(line);
      rows.accounts = [{ id: 'rec' }];
      rows.recipients = [{ id: 'rec' }];
      await notifyJoined(tx, move);
      expect(
        recipientWheres(findMany)[0]?.id.in.filter((id) => id === 'rec'),
      ).toHaveLength(1);
      expect(joinedRows(raw)).toHaveLength(1);
    });
  });
});
