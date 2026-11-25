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
  const findMany = vi.fn().mockResolvedValue([{ id: 'boss' }, { id: 'rec' }]);
  const tx = {
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: 'rec',
          role: 'RECRUITER',
          reportsTo,
        },
        candidate: { name: 'Deepa' },
        requirement: {
          client: {
            name: 'Acme',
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
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, findMany };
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
    const where = findMany.mock.calls[0]?.[0].where;
    expect(where.archivedAt).toBeNull();
    expect([...where.id.in].sort()).toEqual([
      'boss',
      'boss2',
      'mgr',
      'rec',
      'tl1',
    ]);
  });

  it('adds the named onboarding owner, else the agency default when they may see the client (T-1715)', async () => {
    const { tx, raw, findMany } = fakeTx(line);
    const reply = await raw.submission.findUniqueOrThrow();
    const ops = { id: 'ops', role: 'TL', reportsToId: 'mgr', archivedAt: null };
    raw.submission.findUniqueOrThrow.mockResolvedValue({
      ...reply,
      requirement: {
        client: { ...reply.requirement.client, onboardingOwner: ops },
      },
    });
    await notifyJoined(tx, {
      ...move,
      to: 'SELECTED',
      from: 'INTERVIEW_COMPLETED',
    });
    expect(findMany.mock.calls[0]?.[0].where.id.in).toContain('ops');

    const other = {
      id: 'tl9',
      role: 'TL',
      reportsToId: 'mgr9',
      archivedAt: null,
    };
    raw.submission.findUniqueOrThrow.mockResolvedValue({
      ...reply,
      requirement: {
        client: {
          ...reply.requirement.client,
          agency: { onboardingOwner: other },
        },
      },
    });
    await notifyJoined(tx, move);
    expect(findMany.mock.calls[1]?.[0].where.id.in).not.toContain('tl9');
  });

  it('never asks for the caller', async () => {
    const { tx, findMany } = fakeTx(line);
    await notifyJoined(tx, { ...move, changedById: 'tl1' });
    expect(findMany.mock.calls[0]?.[0].where.id.in).not.toContain('tl1');
  });

  it('skips the Team Lead when the owner reports to a Manager, and copes with no line', async () => {
    const { tx, findMany } = fakeTx({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 'mgr0',
      role: 'MANAGER',
      reportsTo: null,
    });
    await notifyJoined(tx, move);
    expect([...findMany.mock.calls[0]?.[0].where.id.in].sort()).toEqual([
      'boss2',
      'mgr',
      'rec',
    ]);
    const none = fakeTx(null);
    await notifyJoined(none.tx, move);
    expect([...none.findMany.mock.calls[0]?.[0].where.id.in].sort()).toEqual([
      'boss2',
      'mgr',
      'rec',
    ]);
  });

  it('writes one CANDIDATE_JOINED row per person', async () => {
    const { tx, raw } = fakeTx(line);
    raw.user.findMany
      .mockResolvedValueOnce([{ id: 'boss' }, { id: 'rec' }])
      .mockResolvedValueOnce([
        { id: 'boss', mutedNotificationKinds: [] },
        { id: 'rec', mutedNotificationKinds: [] },
      ]);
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
    const { tx, raw } = fakeTx(line);
    raw.user.findMany
      .mockResolvedValueOnce([{ id: 'boss' }])
      .mockResolvedValueOnce([{ id: 'boss', mutedNotificationKinds: [] }]);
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
    const { tx, raw } = fakeTx(line);
    raw.user.findMany
      .mockResolvedValueOnce([{ id: 'boss' }, { id: 'mgr' }])
      .mockResolvedValueOnce([
        { id: 'boss', mutedNotificationKinds: [] },
        { id: 'mgr', mutedNotificationKinds: [] },
      ]);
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
    const { tx, raw } = fakeTx(line);
    raw.user.findMany
      .mockResolvedValueOnce([{ id: 'mgr' }])
      .mockResolvedValueOnce([{ id: 'mgr', mutedNotificationKinds: [] }]);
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
});
