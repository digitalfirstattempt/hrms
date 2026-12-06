import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotifications } from '../common/create-notifications.js';
import type { Prisma } from '../generated/prisma/client.js';
import { applyFilledRule, decideStatus, JOINED_LIVE } from './filled-rule.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));

const base = {
  status: 'OPEN' as const,
  openings: 2,
  filledRule: 'CLOSE' as const,
  autoReopen: true,
  autoStatusAt: null,
};
const byRule = new Date('2026-11-03T00:00:00Z');

describe('decideStatus', () => {
  it('leaves an open job alone while openings are not filled', () => {
    expect(decideStatus(base, 1, 'EDIT')).toBeNull();
  });

  it('closes or holds an open job once joined reaches openings', () => {
    expect(decideStatus(base, 2, 'EDIT')).toBe('CLOSED');
    expect(decideStatus({ ...base, filledRule: 'HOLD' }, 3, 'EDIT')).toBe(
      'ON_HOLD',
    );
  });

  it('closes on a move into Joined only when that move fills it', () => {
    expect(decideStatus(base, 2, 'JOINED')).toBe('CLOSED');
    // Over-filled after a manual reopen: the next joiner does not close it again.
    expect(decideStatus(base, 3, 'JOINED')).toBeNull();
    expect(decideStatus(base, 2, 'LEFT_JOINED')).toBeNull();
  });

  it('does nothing when the rule is off', () => {
    expect(decideStatus({ ...base, filledRule: 'OFF' }, 5, 'EDIT')).toBeNull();
  });

  it('never touches a job a person put on hold or closed', () => {
    expect(decideStatus({ ...base, status: 'CLOSED' }, 0, 'EDIT')).toBeNull();
    expect(decideStatus({ ...base, status: 'ON_HOLD' }, 2, 'EDIT')).toBeNull();
  });

  it('opens a job the rule closed once it is no longer filled', () => {
    const closed = { ...base, status: 'CLOSED' as const, autoStatusAt: byRule };
    expect(decideStatus(closed, 1, 'EDIT')).toBe('OPEN');
    expect(decideStatus(closed, 2, 'EDIT')).toBeNull();
  });

  it('keeps a rule-closed job closed when reopening is off', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      autoStatusAt: byRule,
      autoReopen: false,
    };
    expect(decideStatus(closed, 0, 'EDIT')).toBeNull();
  });

  it('does not reopen a rule-closed job once the rule is off', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      autoStatusAt: byRule,
      filledRule: 'OFF' as const,
    };
    expect(decideStatus(closed, 0, 'LEFT_JOINED')).toBeNull();
  });

  it('does not reopen a rule-closed job whose rule was switched off while still filled', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      autoStatusAt: byRule,
      filledRule: 'OFF' as const,
    };
    expect(decideStatus(closed, 2, 'EDIT')).toBeNull();
  });
});

describe('decideStatus, more branches', () => {
  it('a HOLD rule holds a job when the joining move fills it', () => {
    expect(decideStatus({ ...base, filledRule: 'HOLD' }, 2, 'JOINED')).toBe(
      'ON_HOLD',
    );
  });

  it('a JOINED move that does not reach the openings, or goes past them, changes nothing', () => {
    expect(decideStatus(base, 1, 'JOINED')).toBeNull();
    expect(decideStatus(base, 3, 'JOINED')).toBeNull();
  });

  it('a LEFT_JOINED move never closes, even when still filled', () => {
    expect(decideStatus(base, 5, 'LEFT_JOINED')).toBeNull();
  });

  it('a rule-held job (ON_HOLD with autoStatusAt) opens again when no longer filled', () => {
    const held = {
      ...base,
      status: 'ON_HOLD' as const,
      filledRule: 'HOLD' as const,
      autoStatusAt: byRule,
    };
    expect(decideStatus(held, 1, 'LEFT_JOINED')).toBe('OPEN');
    expect(decideStatus(held, 0, 'EDIT')).toBe('OPEN');
  });

  it('a rule-held job that is still filled stays held', () => {
    const held = {
      ...base,
      status: 'ON_HOLD' as const,
      autoStatusAt: byRule,
    };
    expect(decideStatus(held, 2, 'EDIT')).toBeNull();
    expect(decideStatus(held, 2, 'JOINED')).toBeNull();
  });

  it('a person-set close (no autoStatusAt) never opens, however few joined', () => {
    expect(
      decideStatus({ ...base, status: 'CLOSED' }, 0, 'LEFT_JOINED'),
    ).toBeNull();
    expect(decideStatus({ ...base, status: 'ON_HOLD' }, 0, 'EDIT')).toBeNull();
  });

  it('an open job with autoStatusAt set and not filled is left alone', () => {
    expect(
      decideStatus({ ...base, autoStatusAt: byRule }, 0, 'EDIT'),
    ).toBeNull();
  });

  it('zero openings counts as filled at once on an edit (the DTO keeps openings at 1 or more)', () => {
    expect(decideStatus({ ...base, openings: 0 }, 0, 'EDIT')).toBe('CLOSED');
  });
});

describe('JOINED_LIVE', () => {
  it('is the Joined stage over live submission, candidate and requirement', () => {
    expect(JOINED_LIVE).toEqual({
      stage: 'JOINED',
      archivedAt: null,
      candidate: { archivedAt: null },
      requirement: { archivedAt: null },
    });
  });
});

describe('applyFilledRule', () => {
  const ACTOR = 'actor-1';
  const requirementRow = (over: Record<string, unknown> = {}) => ({
    title: 'Telecaller',
    status: 'OPEN',
    openings: 2,
    priority: 'MEDIUM',
    feePaise: 15_000_00,
    filledRule: 'CLOSE',
    autoReopen: true,
    autoStatusAt: null,
    createdById: 'creator-1',
    client: {
      name: 'Deepa Traders',
      managerId: 'manager-1',
      agencyId: 'agy-1',
    },
    assignments: [{ userId: 'rec-1' }, { userId: ACTOR }],
    ...over,
  });
  const setup = (row = requirementRow(), joined = 2) => ({
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-1' }]),
    requirement: {
      findUniqueOrThrow: vi.fn().mockResolvedValue(row),
      update: vi.fn().mockResolvedValue({}),
    },
    submission: { count: vi.fn().mockResolvedValue(joined) },
    requirementChange: { create: vi.fn().mockResolvedValue({}) },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'creator-1' }, { id: 'rec-1' }]),
    },
  });
  const run = (
    tx: ReturnType<typeof setup>,
    trigger: 'JOINED' | 'LEFT_JOINED' | 'EDIT' = 'JOINED',
  ) =>
    applyFilledRule(
      tx as unknown as Prisma.TransactionClient,
      'req-1',
      ACTOR,
      trigger,
    );

  beforeEach(() => {
    vi.mocked(createNotifications).mockClear();
  });

  it('locks only a live requirement; a missing or archived one returns false with no write', async () => {
    const tx = setup();
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(run(tx)).resolves.toBe(false);
    const sql = (tx.$queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toContain('"archivedAt" IS NULL');
    expect(sql).toContain('FOR UPDATE');
    expect(tx.requirement.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.requirement.update).not.toHaveBeenCalled();
    expect(tx.requirementChange.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('counts the live Joined candidates of this requirement', async () => {
    const tx = setup();
    await run(tx);
    expect(tx.submission.count).toHaveBeenCalledExactlyOnceWith({
      where: { requirementId: 'req-1', ...JOINED_LIVE },
    });
  });

  it('no status change: false and nothing written or sent', async () => {
    const tx = setup(requirementRow(), 1);
    await expect(run(tx)).resolves.toBe(false);
    expect(tx.requirement.update).not.toHaveBeenCalled();
    expect(tx.requirementChange.create).not.toHaveBeenCalled();
    expect(tx.user.findMany).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('a close writes the status with autoStatusAt now, a change row by the actor and a notice', async () => {
    const tx = setup();
    const before = Date.now();
    await expect(run(tx)).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'req-1' },
      data: { status: 'CLOSED', autoStatusAt: expect.any(Date) as unknown },
    });
    const at = (
      tx.requirement.update.mock.calls[0]![0] as {
        data: { autoStatusAt: Date };
      }
    ).data.autoStatusAt;
    expect(at.getTime()).toBeGreaterThanOrEqual(before);
    expect(tx.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        requirementId: 'req-1',
        fromStatus: 'OPEN',
        toStatus: 'CLOSED',
        fromOpenings: 2,
        toOpenings: 2,
        fromPriority: 'MEDIUM',
        toPriority: 'MEDIUM',
        fromFeePaise: 15_000_00,
        toFeePaise: 15_000_00,
        changedById: ACTOR,
      },
    });
    const message =
      'Telecaller at Deepa Traders is now closed: all 2 openings are filled.';
    expect(createNotifications).toHaveBeenCalledExactlyOnceWith(tx, [
      { userId: 'creator-1', kind: 'REQUIREMENT_AUTO_STATUS', message },
      { userId: 'rec-1', kind: 'REQUIREMENT_AUTO_STATUS', message },
    ]);
  });

  it('the people told are the creator, the client Manager and the assignees, minus the actor, in the client agency, active only', async () => {
    const tx = setup();
    await run(tx);
    const where = (
      tx.user.findMany.mock.calls[0]![0] as {
        where: { archivedAt: null; agencyId: string; id: { in: string[] } };
      }
    ).where;
    expect(where.archivedAt).toBeNull();
    expect(where.agencyId).toBe('agy-1');
    expect([...where.id.in].sort()).toEqual(
      ['creator-1', 'manager-1', 'rec-1'].sort(),
    );
    expect(where.id.in).not.toContain(ACTOR);
  });

  it('a hold words the notice as on hold', async () => {
    const tx = setup(requirementRow({ filledRule: 'HOLD' }));
    await run(tx);
    expect(tx.requirement.update).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: { status: 'ON_HOLD', autoStatusAt: expect.any(Date) as unknown },
    });
    const rows = vi.mocked(createNotifications).mock.calls[0]![1];
    expect(rows[0]?.message).toBe(
      'Telecaller at Deepa Traders is now on hold: all 2 openings are filled.',
    );
  });

  it('a reopen clears autoStatusAt, logs CLOSED to OPEN and words the notice as open again', async () => {
    const tx = setup(
      requirementRow({ status: 'CLOSED', autoStatusAt: byRule }),
      1,
    );
    await expect(run(tx, 'LEFT_JOINED')).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'req-1' },
      data: { status: 'OPEN', autoStatusAt: null },
    });
    expect(tx.requirementChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'CLOSED',
        toStatus: 'OPEN',
        changedById: ACTOR,
      }) as unknown,
    });
    const rows = vi.mocked(createNotifications).mock.calls[0]![1];
    expect(rows[0]?.message).toBe(
      'Telecaller at Deepa Traders is open again: 1 of 2 openings are filled.',
    );
  });

  it('with nobody left to tell (only the actor, or all archived) the status still changes and an empty list is sent', async () => {
    const tx = setup(
      requirementRow({
        createdById: ACTOR,
        client: { name: 'Deepa Traders', managerId: ACTOR, agencyId: 'agy-1' },
        assignments: [{ userId: ACTOR }],
      }),
    );
    tx.user.findMany.mockResolvedValueOnce([]);
    await expect(run(tx)).resolves.toBe(true);
    const where = (
      tx.user.findMany.mock.calls[0]![0] as { where: { id: { in: string[] } } }
    ).where;
    expect(where.id.in).toEqual([]);
    expect(tx.requirement.update).toHaveBeenCalledOnce();
    expect(createNotifications).toHaveBeenCalledExactlyOnceWith(tx, []);
  });

  it('an edit trigger closes a filled open job', async () => {
    const tx = setup(requirementRow(), 2);
    await expect(run(tx, 'EDIT')).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: { status: 'CLOSED', autoStatusAt: expect.any(Date) as unknown },
    });
  });
});

describe('decideStatus, rule switched between CLOSE and HOLD', () => {
  it('a rule-closed job reopens when the rule is switched to HOLD and the job is no longer filled', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      filledRule: 'HOLD' as const,
      autoStatusAt: byRule,
    };
    expect(decideStatus(closed, 1, 'EDIT')).toBe('OPEN');
    // Still filled: the status stays as the rule left it.
    expect(decideStatus(closed, 2, 'EDIT')).toBeNull();
  });
});

describe('applyFilledRule, more cases', () => {
  const ACTOR = 'actor-1';
  const row = (over: Record<string, unknown> = {}) => ({
    title: 'Telecaller',
    status: 'OPEN',
    openings: 2,
    priority: 'MEDIUM',
    feePaise: 15_000_00,
    filledRule: 'CLOSE',
    autoReopen: true,
    autoStatusAt: null,
    createdById: 'creator-1',
    client: {
      name: 'Deepa Traders',
      managerId: 'manager-1',
      agencyId: 'agy-1',
    },
    assignments: [{ userId: 'rec-1' }],
    ...over,
  });
  const setup = (r = row(), joined = 2) => ({
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-1' }]),
    requirement: {
      findUniqueOrThrow: vi.fn().mockResolvedValue(r),
      update: vi.fn().mockResolvedValue({}),
    },
    submission: { count: vi.fn().mockResolvedValue(joined) },
    requirementChange: { create: vi.fn().mockResolvedValue({}) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'rec-1' }]) },
  });
  const run = (
    tx: ReturnType<typeof setup>,
    trigger: 'JOINED' | 'LEFT_JOINED' | 'EDIT' = 'EDIT',
  ) =>
    applyFilledRule(
      tx as unknown as Prisma.TransactionClient,
      'req-1',
      ACTOR,
      trigger,
    );

  beforeEach(() => {
    vi.mocked(createNotifications).mockClear();
  });

  it('a requirement with no fee copies null into both fee columns of the change row', async () => {
    const tx = setup(row({ feePaise: null }));
    await expect(run(tx)).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: { status: 'CLOSED', autoStatusAt: expect.any(Date) as unknown },
    });
    expect(tx.requirementChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromFeePaise: null,
        toFeePaise: null,
        changedById: ACTOR,
      }) as unknown,
    });
  });

  it('a creator, Manager and assignee who are one person are asked for once, and the actor is left out', async () => {
    const tx = setup(
      row({
        createdById: 'rec-1',
        client: {
          name: 'Deepa Traders',
          managerId: 'rec-1',
          agencyId: 'agy-1',
        },
        assignments: [{ userId: 'rec-1' }, { userId: ACTOR }],
      }),
    );
    await run(tx);
    expect(tx.user.findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        archivedAt: null,
        agencyId: 'agy-1',
        id: { in: ['rec-1'] },
      },
      select: { id: true },
    });
    expect(createNotifications).toHaveBeenCalledExactlyOnceWith(tx, [
      {
        userId: 'rec-1',
        kind: 'REQUIREMENT_AUTO_STATUS',
        message:
          'Telecaller at Deepa Traders is now closed: all 2 openings are filled.',
      },
    ]);
  });

  it('a hold rule over a rule-closed job that is no longer filled reopens it and clears autoStatusAt', async () => {
    const tx = setup(
      row({ status: 'CLOSED', filledRule: 'HOLD', autoStatusAt: byRule }),
      0,
    );
    await expect(run(tx, 'LEFT_JOINED')).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'req-1' },
      data: { status: 'OPEN', autoStatusAt: null },
    });
    expect(tx.requirementChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'CLOSED',
        toStatus: 'OPEN',
        fromOpenings: 2,
        toOpenings: 2,
      }) as unknown,
    });
  });

  it('a person-set close with nobody joined is left alone: no write, no notice', async () => {
    const tx = setup(row({ status: 'CLOSED', autoStatusAt: null }), 0);
    await expect(run(tx, 'LEFT_JOINED')).resolves.toBe(false);
    expect(tx.requirement.update).not.toHaveBeenCalled();
    expect(tx.requirementChange.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });
});
