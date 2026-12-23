import { describe, expect, it, vi } from 'vitest';
import { addDays, indiaDay, toDbDate } from '../common/date-only.js';
import { joiningsReach } from '../joinings/joinings-reach.js';
import {
  ReplacementNoticesService,
  replacementMessage,
  vendorReplacementMessage,
} from './replacement-notices.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function make(overrides: Record<string, unknown> = {}) {
  const prisma = {
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    vendorRequirement: { findMany: vi.fn().mockResolvedValue([]) },
    vendorVisibilityOverride: { findMany: vi.fn().mockResolvedValue([]) },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    ...overrides,
  };
  return {
    prisma,
    service: new ReplacementNoticesService(prisma as unknown as PrismaService),
  };
}

describe('ReplacementNoticesService (T-1719)', () => {
  it('reads no staff and writes nothing when no open case is inside the window', async () => {
    const { prisma, service } = make();
    expect(await service.raiseDue()).toBe(0);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('looks at active people of the read roles only, never archived ones', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'c1' });
    await service.raiseDue();
    const where = prisma.user.findMany.mock.calls[0]![0].where;
    expect(where.archivedAt).toBeNull();
    expect(where.role.in).not.toContain('ACCOUNTS');
  });

  it('refuses a role that may not read replacement cases without a query', async () => {
    const { prisma, service } = make();
    const written = await service.raiseFor({
      id: 'u',
      agencyId: 'a',
      role: 'ACCOUNTS',
    });
    expect(written).toBe(0);
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
  });

  it('words each level', () => {
    expect(replacementMessage('Deepa', 'Acme', 0)).toContain('due today');
    expect(replacementMessage('Deepa', 'Acme', 1)).toContain('1 day');
    expect(replacementMessage('Deepa', 'Acme', 3)).toContain('3 days');
  });

  const NOW = new Date('2026-11-15T06:00:00Z');
  const TODAY = indiaDay(NOW);
  const caseRow = (days: number) => ({
    id: 'case-1',
    deadlineOn: toDbDate(addDays(TODAY, days)),
    originalJoining: {
      submission: {
        candidate: { name: 'Deepa' },
        requirement: { client: { name: 'Acme' } },
      },
    },
  });

  it('tells a Manager 3 days out with nobody signed in, once per level key', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case-1' });
    prisma.user.findMany.mockResolvedValue([
      { id: 'mgr', role: 'MANAGER', agencyId: 'a' },
    ]);
    prisma.replacementCase.findMany.mockResolvedValue([caseRow(3)]);
    prisma.notification.createMany.mockResolvedValue({ count: 1 });
    expect(await service.raiseDue(NOW)).toBe(1);
    const arg = prisma.notification.createMany.mock.calls[0]![0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data).toEqual([
      expect.objectContaining({
        userId: 'mgr',
        kind: 'REPLACEMENT_DEADLINE',
        documentKey: 'replacement:case-1:3',
      }),
    ]);
  });

  it('keys 3, 1 and 0 days and a late case to levels 3, 1 and 0, and writes nothing 10 days out', async () => {
    const keyAt = async (days: number) => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([caseRow(days)]);
      await service.raiseFor({ id: 'u', agencyId: 'a', role: 'BOSS' }, NOW);
      const call = prisma.notification.createMany.mock.calls[0];
      return call ? call[0].data[0].documentKey : null;
    };
    expect(await keyAt(10)).toBeNull();
    expect(await keyAt(3)).toBe('replacement:case-1:3');
    expect(await keyAt(2)).toBe('replacement:case-1:3');
    expect(await keyAt(1)).toBe('replacement:case-1:1');
    expect(await keyAt(0)).toBe('replacement:case-1:0');
    expect(await keyAt(-4)).toBe('replacement:case-1:0');
  });

  it('reads each person through their own joinings reach, so a Recruiter and a TL get theirs and nobody else', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case-1' });
    const people = [
      { id: 'rec', role: 'RECRUITER', agencyId: 'a' },
      { id: 'tl', role: 'TL', agencyId: 'a' },
      { id: 'mgr', role: 'MANAGER', agencyId: 'a' },
    ] as const;
    prisma.user.findMany.mockResolvedValue([...people]);
    await service.raiseDue(NOW);
    // The first read is the vendors' sweep (T-2153); the rest are the people's.
    const wheres = prisma.replacementCase.findMany.mock.calls
      .filter((c) => c[0].where.originalJoining.AND)
      .map((c) => c[0].where.originalJoining.AND[0]);
    expect(wheres).toEqual(people.map((p) => joiningsReach(p)));
    expect(JSON.stringify(wheres[0])).toContain('"ownerId":"rec"');
    expect(JSON.stringify(wheres[2])).toContain('"managerId":"mgr"');
  });

  it('reads the Team Lead who owns the client’s onboarding with their Manager, so their clients’ cases count (T-2486ab)', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case-1' });
    const tl = { id: 'tl', role: 'TL', agencyId: 'a', reportsToId: 'mgr' };
    prisma.user.findMany.mockResolvedValue([tl]);
    await service.raiseDue(NOW);
    expect(prisma.user.findMany.mock.calls[0]![0].select).toMatchObject({
      reportsToId: true,
    });
    const where =
      prisma.replacementCase.findMany.mock.calls.at(-1)![0].where
        .originalJoining.AND[0];
    expect(where.OR).toHaveLength(2);
    expect(JSON.stringify(where.OR[1])).toContain('"onboardingOwnerId":"tl"');
  });

  it('two overlapping runs both write with skipDuplicates, so the database keeps one row per person and level', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case-1' });
    prisma.user.findMany.mockResolvedValue([
      { id: 'mgr', role: 'MANAGER', agencyId: 'a' },
    ]);
    prisma.replacementCase.findMany.mockResolvedValue([caseRow(1)]);
    prisma.notification.createMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const [a, b] = await Promise.all([
      service.raiseDue(NOW),
      service.raiseDue(NOW),
    ]);
    expect(a + b).toBe(1);
    for (const call of prisma.notification.createMany.mock.calls) {
      expect(call[0].skipDuplicates).toBe(true);
    }
  });

  it('tells a Team Lead through the same reach the list uses, onboarding clients included (T-2486ab)', async () => {
    const { prisma, service } = make();
    const tl = {
      id: 'tl',
      agencyId: 'a',
      role: 'TL' as const,
      reportsToId: 'mgr',
    };
    prisma.replacementCase.findMany.mockResolvedValue([caseRow(1)]);
    prisma.notification.createMany.mockResolvedValue({ count: 1 });
    await service.raiseFor(tl, NOW);
    const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
    expect(JSON.stringify(where.originalJoining.AND[0])).toBe(
      JSON.stringify(joiningsReach(tl)),
    );
    // A TL's scope is its team, never the whole agency.
    expect(JSON.stringify(joiningsReach(tl))).not.toBe(
      JSON.stringify(joiningsReach({ ...tl, role: 'BOSS' })),
    );
    expect(
      prisma.notification.createMany.mock.calls[0]![0].data[0],
    ).toMatchObject({ userId: 'tl', documentKey: 'replacement:case-1:1' });
  });

  it('alerts the Owner and a Manager once that a deadline was missed, never on the due day, a TL or a Recruiter (T-1700)', async () => {
    const kindsFor = async (
      role: 'BOSS' | 'MANAGER' | 'TL' | 'RECRUITER',
      days: number,
    ) => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([caseRow(days)]);
      await service.raiseFor({ id: 'u', agencyId: 'a', role }, NOW);
      const data = prisma.notification.createMany.mock.calls[0]![0].data as {
        kind: string;
        documentKey: string;
      }[];
      return data.map((d) => `${d.kind}:${d.documentKey}`);
    };
    expect(await kindsFor('MANAGER', -1)).toEqual([
      'REPLACEMENT_DEADLINE:replacement:case-1:0',
      'REPLACEMENT_OVERDUE:replacement-overdue:case-1',
    ]);
    expect(await kindsFor('BOSS', -9)).toContain(
      'REPLACEMENT_OVERDUE:replacement-overdue:case-1',
    );
    expect(await kindsFor('MANAGER', 0)).toEqual([
      'REPLACEMENT_DEADLINE:replacement:case-1:0',
    ]);
    expect(await kindsFor('TL', -1)).toEqual([
      'REPLACEMENT_DEADLINE:replacement:case-1:0',
    ]);
    expect(await kindsFor('RECRUITER', -1)).toEqual([
      'REPLACEMENT_DEADLINE:replacement:case-1:0',
    ]);
  });
});

describe('ReplacementNoticesService vendor reminders (T-2153, D-22153)', () => {
  const NOW = new Date('2026-11-15T06:00:00Z');
  const TODAY = indiaDay(NOW);

  function vendorSweep(
    assigned: { vendorId: string; requirementId: string }[],
    overrides: {
      vendorId: string | null;
      requirementId: string;
      mode: 'HOLD' | 'FORCE_VISIBLE';
    }[] = [],
  ) {
    const createManyAndReturn = vi.fn(({ data }: { data: object[] }) =>
      Promise.resolve(data),
    );
    const made = make({
      vendor: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'v1', agencyId: 'a', archivedAt: null, logins: [] },
          ]),
      },
      vendorRequirement: { findMany: vi.fn().mockResolvedValue(assigned) },
      vendorVisibilityOverride: {
        findMany: vi.fn().mockResolvedValue(overrides),
      },
      vendorNotification: { createManyAndReturn },
      notificationEmail: { createMany: vi.fn() },
    });
    return { ...made, createManyAndReturn };
  }
  const vendorCase = (
    id: string,
    requirementId: string,
    published = false,
  ) => ({
    id,
    deadlineOn: toDbDate(addDays(TODAY, 0)),
    originalJoining: {
      submission: {
        candidate: { name: 'Deepa', vendorId: 'v1' },
        requirement: {
          id: requirementId,
          title: `Telecaller ${requirementId}`,
          publishedToVendors: published,
        },
      },
    },
  });
  const messages = (fn: ReturnType<typeof vi.fn>) =>
    (fn.mock.calls[0]![0] as { data: { message: string }[] }).data.map(
      (n) => n.message,
    );

  it('tells the vendor of the dropped candidate per level, without the job when it was never shared with it', async () => {
    const { prisma, service, createManyAndReturn } = vendorSweep([]);
    prisma.replacementCase.findMany.mockResolvedValue([
      vendorCase('case-1', 'r1'),
    ]);
    expect(await service.raiseVendors(NOW, ['v1'])).toBe(1);
    const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
    expect(JSON.stringify(where)).toContain('"in":["v1"]');
    expect(createManyAndReturn.mock.calls[0]![0].data).toEqual([
      {
        vendorId: 'v1',
        kind: 'VENDOR_REPLACEMENT_DEADLINE',
        documentKey: 'replacement:case-1:0',
        message:
          'A replacement for Deepa, who left a placement, is due today or overdue.',
        hidden: false,
      },
    ]);
  });

  it('names the job title the vendor sees in its portal (assigned or published), never the client (T-2200, D-22200)', async () => {
    const { prisma, service, createManyAndReturn } = vendorSweep([
      { vendorId: 'v1', requirementId: 'r1' },
    ]);
    prisma.replacementCase.findMany.mockResolvedValue([
      vendorCase('case-1', 'r1'),
      vendorCase('case-2', 'r2', true),
      vendorCase('case-3', 'r3'),
    ]);
    expect(await service.raiseVendors(NOW, ['v1'])).toBe(3);
    expect(prisma.vendorRequirement.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { vendorId: 'v1', requirementId: 'r1' },
          { vendorId: 'v1', requirementId: 'r2' },
          { vendorId: 'v1', requirementId: 'r3' },
        ],
      },
      select: { vendorId: true, requirementId: true },
      take: 3,
    });
    // Only the published pairs are checked for an override, bounded by the override's unique keys.
    expect(prisma.vendorVisibilityOverride.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { vendorId: 'v1', requirementId: 'r2' },
          { vendorId: null, requirementId: { in: ['r2'] } },
        ],
      },
      select: { vendorId: true, requirementId: true, mode: true },
      take: 2,
    });
    expect(messages(createManyAndReturn)).toEqual([
      'A replacement for Deepa, who left the Telecaller r1 placement, is due today or overdue.',
      'A replacement for Deepa, who left the Telecaller r2 placement, is due today or overdue.',
      'A replacement for Deepa, who left a placement, is due today or overdue.',
    ]);
  });

  it('leaves out a published job the portal holds back from the vendor, unless it is assigned to it or shown now (T-2200)', async () => {
    const { prisma, service, createManyAndReturn } = vendorSweep(
      [{ vendorId: 'v1', requirementId: 'r4' }],
      [
        { vendorId: 'v1', requirementId: 'r1', mode: 'HOLD' },
        { vendorId: null, requirementId: 'r2', mode: 'HOLD' },
        { vendorId: null, requirementId: 'r3', mode: 'HOLD' },
        { vendorId: 'v1', requirementId: 'r3', mode: 'FORCE_VISIBLE' },
        { vendorId: 'v1', requirementId: 'r4', mode: 'HOLD' },
      ],
    );
    prisma.replacementCase.findMany.mockResolvedValue([
      vendorCase('case-1', 'r1', true),
      vendorCase('case-2', 'r2', true),
      vendorCase('case-3', 'r3', true),
      vendorCase('case-4', 'r4', true),
    ]);
    expect(await service.raiseVendors(NOW, ['v1'])).toBe(4);
    expect(messages(createManyAndReturn)).toEqual([
      'A replacement for Deepa, who left a placement, is due today or overdue.',
      'A replacement for Deepa, who left a placement, is due today or overdue.',
      'A replacement for Deepa, who left the Telecaller r3 placement, is due today or overdue.',
      'A replacement for Deepa, who left the Telecaller r4 placement, is due today or overdue.',
    ]);
  });

  it('words each vendor level with and without the job', () => {
    expect(vendorReplacementMessage('Deepa', 'Telecaller', 1)).toBe(
      'A replacement for Deepa, who left the Telecaller placement, is due in 1 day.',
    );
    expect(vendorReplacementMessage('Deepa', null, 3)).toBe(
      'A replacement for Deepa, who left a placement, is due in 3 days or less.',
    );
  });
});

describe('ReplacementNoticesService edge cases (T-1719, T-2153)', () => {
  const NOW = new Date('2026-11-15T06:00:00Z');
  const TODAY = indiaDay(NOW);
  const day = (days: number) => toDbDate(addDays(TODAY, days));
  const staffCase = (id: string, days: number) => ({
    id,
    deadlineOn: day(days),
    originalJoining: {
      submission: {
        candidate: { name: 'Deepa' },
        requirement: { client: { name: 'Acme' } },
      },
    },
  });
  const vendorCase = (id: string, days: number, vendorId: string | null) => ({
    id,
    deadlineOn: day(days),
    originalJoining: {
      submission: {
        candidate: { name: 'Deepa', vendorId },
        requirement: {
          id: 'r1',
          title: 'Telecaller',
          publishedToVendors: false,
        },
      },
    },
  });
  const manyStaff = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) =>
      staffCase(`case-${String(from + i).padStart(3, '0')}`, 1),
    );
  const manyVendor = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) =>
      vendorCase(`case-${String(from + i).padStart(3, '0')}`, 1, 'v1'),
    );
  function withVendors() {
    const createManyAndReturn = vi.fn(
      ({
        data,
      }: {
        data: { documentKey: string }[];
        skipDuplicates?: boolean;
      }) => Promise.resolve(data),
    );
    const made = make({
      vendor: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'v1', agencyId: 'a', archivedAt: null, logins: [] },
          ]),
      },
      vendorNotification: { createManyAndReturn },
      notificationEmail: { createMany: vi.fn() },
    });
    return { ...made, createManyAndReturn };
  }

  describe('raiseDue', () => {
    it('asks for open cases due within 3 days of the India day, and reads no staff when there are none', async () => {
      const { prisma, service } = make();
      await service.raiseDue(NOW);
      expect(prisma.replacementCase.findFirst).toHaveBeenCalledWith({
        where: { status: 'OPEN', deadlineOn: { lte: day(3) } },
        select: { id: true },
      });
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('measures the window from the India day, not the UTC day', async () => {
      const { prisma, service } = make();
      // 20:00 UTC on 15 Nov is 16 Nov in India.
      await service.raiseDue(new Date('2026-11-15T20:00:00Z'));
      const where = prisma.replacementCase.findFirst.mock.calls[0]![0].where;
      expect(where.deadlineOn.lte).toEqual(toDbDate('2026-11-19'));
    });

    it('walks the staff 100 at a time with a cursor, until a short page', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findFirst.mockResolvedValue({ id: 'c' });
      const first = Array.from({ length: 100 }, (_, i) => ({
        id: `u${String(i).padStart(3, '0')}`,
        role: 'ACCOUNTS',
        agencyId: 'a',
      }));
      prisma.user.findMany
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce([
          { id: 'u200', role: 'ACCOUNTS', agencyId: 'a' },
        ]);
      await service.raiseDue(NOW);
      const calls = prisma.user.findMany.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0]![0]).toMatchObject({ take: 100 });
      expect(calls[0]![0]).not.toHaveProperty('cursor');
      expect(calls[1]![0]).toMatchObject({
        take: 100,
        cursor: { id: 'u099' },
        skip: 1,
      });
    });

    it('gives a person whose role may not read cases no query', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findFirst.mockResolvedValue({ id: 'c' });
      prisma.user.findMany.mockResolvedValue([
        { id: 'acc', role: 'ACCOUNTS', agencyId: 'a' },
      ]);
      expect(await service.raiseDue(NOW)).toBe(0);
      // Only the vendor sweep read cases.
      expect(prisma.replacementCase.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('raiseVendors', () => {
    it('narrows to vendors with a candidate when no ids are given', async () => {
      const { prisma, service } = withVendors();
      await service.raiseVendors(NOW);
      const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
      expect(where.status).toBe('OPEN');
      expect(where.originalJoining.submission.AND[1]).toEqual({
        candidate: { vendorId: { not: null } },
      });
    });

    it('narrows to the vendors named', async () => {
      const { prisma, service } = withVendors();
      await service.raiseVendors(NOW, ['v1', 'v2']);
      const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
      expect(where.originalJoining.submission.AND[1]).toEqual({
        candidate: { vendorId: { in: ['v1', 'v2'] } },
      });
    });

    it('pages 50 at a time with the last case as cursor and stops after a short page', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      prisma.replacementCase.findMany
        .mockResolvedValueOnce(manyVendor(50))
        .mockResolvedValueOnce(manyVendor(4, 50));
      expect(await service.raiseVendors(NOW)).toBe(54);
      const calls = prisma.replacementCase.findMany.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0]![0]).toMatchObject({ take: 50 });
      expect(calls[0]![0]).not.toHaveProperty('cursor');
      expect(calls[1]![0]).toMatchObject({
        cursor: { id: 'case-049' },
        skip: 1,
      });
      expect(createManyAndReturn).toHaveBeenCalledTimes(2);
    });

    it('stops after one page that is exactly empty', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      expect(await service.raiseVendors(NOW)).toBe(0);
      expect(prisma.replacementCase.findMany).toHaveBeenCalledTimes(1);
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });

    it('skips a case whose candidate has no vendor and still tells the others', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      prisma.replacementCase.findMany.mockResolvedValue([
        vendorCase('case-1', 1, null),
        vendorCase('case-2', 1, 'v1'),
      ]);
      expect(await service.raiseVendors(NOW)).toBe(1);
      const data = createManyAndReturn.mock.calls[0]![0].data as {
        documentKey: string;
      }[];
      expect(data.map((d) => d.documentKey)).toEqual(['replacement:case-2:1']);
    });

    it('skips a case beyond the 3 day window', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      prisma.replacementCase.findMany.mockResolvedValue([
        vendorCase('case-1', 10, 'v1'),
      ]);
      expect(await service.raiseVendors(NOW)).toBe(0);
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });

    it('returns the count the write reports, not the number of notices built', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      prisma.replacementCase.findMany.mockResolvedValue(manyVendor(3));
      // One of the three was already told: the unique key skips it.
      createManyAndReturn.mockImplementation(
        ({ data }: { data: { documentKey: string }[] }) =>
          Promise.resolve(data.slice(1)),
      );
      expect(await service.raiseVendors(NOW)).toBe(2);
      expect(createManyAndReturn.mock.calls[0]![0].skipDuplicates).toBe(true);
    });

    it('tells an overdue case once, at level 0, with no overdue twin', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      prisma.replacementCase.findMany.mockResolvedValue([
        vendorCase('case-1', -30, 'v1'),
      ]);
      await service.raiseVendors(NOW);
      expect(createManyAndReturn.mock.calls[0]![0].data).toEqual([
        expect.objectContaining({
          vendorId: 'v1',
          kind: 'VENDOR_REPLACEMENT_DEADLINE',
          documentKey: 'replacement:case-1:0',
        }),
      ]);
    });

    it('measures a deadline from the India day', async () => {
      const { prisma, service, createManyAndReturn } = withVendors();
      // 16 Nov in India: a deadline on 16 Nov is due today (level 0), not 1 day out.
      prisma.replacementCase.findMany.mockResolvedValue([
        {
          ...vendorCase('case-1', 0, 'v1'),
          deadlineOn: toDbDate('2026-11-16'),
        },
      ]);
      await service.raiseVendors(new Date('2026-11-15T20:00:00Z'));
      expect(createManyAndReturn.mock.calls[0]![0].data[0].documentKey).toBe(
        'replacement:case-1:0',
      );
    });
  });

  describe('raiseFor', () => {
    const MANAGER = { id: 'mgr', agencyId: 'a', role: 'MANAGER' as const };

    it('pages 50 at a time with a cursor, writing once per page, and stops after a short page', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany
        .mockResolvedValueOnce(manyStaff(50))
        .mockResolvedValueOnce(manyStaff(3, 50));
      prisma.notification.createMany
        .mockResolvedValueOnce({ count: 50 })
        .mockResolvedValueOnce({ count: 3 });
      expect(await service.raiseFor(MANAGER, NOW)).toBe(53);
      const calls = prisma.replacementCase.findMany.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0]![0]).toMatchObject({ take: 50 });
      expect(calls[0]![0]).not.toHaveProperty('cursor');
      expect(calls[1]![0]).toMatchObject({
        cursor: { id: 'case-049' },
        skip: 1,
      });
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(2);
    });

    it('reads open cases inside the window, live submissions only, ordered by deadline then id', async () => {
      const { prisma, service } = make();
      await service.raiseFor(MANAGER, NOW);
      const arg = prisma.replacementCase.findMany.mock.calls[0]![0];
      expect(arg.where.status).toBe('OPEN');
      expect(arg.where.deadlineOn).toEqual({ lte: day(3) });
      expect(arg.where.originalJoining.AND[0]).toEqual(joiningsReach(MANAGER));
      expect(arg.where.originalJoining.AND[1]).toHaveProperty('submission');
      expect(arg.orderBy).toEqual([{ deadlineOn: 'asc' }, { id: 'asc' }]);
    });

    it('writes nothing for an empty page', async () => {
      const { prisma, service } = make();
      expect(await service.raiseFor(MANAGER, NOW)).toBe(0);
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });

    it('counts a deadline on the India day: due today at 01:30 IST on 16 Nov', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([
        { ...staffCase('case-1', 0), deadlineOn: toDbDate('2026-11-16') },
      ]);
      await service.raiseFor(MANAGER, new Date('2026-11-15T20:00:00Z'));
      const data = prisma.notification.createMany.mock.calls[0]![0].data as {
        kind: string;
        documentKey: string;
        message: string;
      }[];
      // Level 0 and no overdue alert: it is due today, not overdue.
      expect(data.map((d) => d.documentKey)).toEqual(['replacement:case-1:0']);
      expect(data[0]!.message).toContain('due today or overdue');
    });

    it('alerts the Owner of a long-missed deadline once, keyed without a level', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([
        staffCase('case-1', -30),
      ]);
      await service.raiseFor({ id: 'boss', agencyId: 'a', role: 'BOSS' }, NOW);
      const data = prisma.notification.createMany.mock.calls[0]![0].data as {
        userId: string;
        kind: string;
        documentKey: string;
        message: string;
      }[];
      expect(data).toEqual([
        expect.objectContaining({
          userId: 'boss',
          kind: 'REPLACEMENT_DEADLINE',
          documentKey: 'replacement:case-1:0',
        }),
        {
          userId: 'boss',
          kind: 'REPLACEMENT_OVERDUE',
          documentKey: 'replacement-overdue:case-1',
          message:
            'Replacement for Deepa at Acme missed its deadline. Decide whether the vendor owes a liability on the payout.',
        },
      ]);
    });

    it('skips a case beyond the window without writing', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([
        staffCase('case-1', 4),
      ]);
      expect(await service.raiseFor(MANAGER, NOW)).toBe(0);
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });
  });
});

describe('ReplacementNoticesService, gaps (r2-11)', () => {
  const NOW = new Date('2026-11-15T06:00:00Z');
  const TODAY = indiaDay(NOW);
  const day = (days: number) => toDbDate(addDays(TODAY, days));
  /** A case row that both sweeps can read: the vendor's candidate and the staff's client. */
  const bothCase = (id: string, days: number, published = false) => ({
    id,
    deadlineOn: day(days),
    originalJoining: {
      submission: {
        candidate: { name: 'Deepa', vendorId: 'v1' },
        requirement: {
          id: 'r1',
          title: 'Telecaller',
          publishedToVendors: published,
          client: { name: 'Acme' },
        },
      },
    },
  });
  function withVendor(archivedAt: Date | null = null) {
    const createManyAndReturn = vi.fn(({ data }: { data: object[] }) =>
      Promise.resolve(data),
    );
    const made = make({
      vendor: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'v1', agencyId: 'a', archivedAt, logins: [] },
          ]),
      },
      vendorNotification: { createManyAndReturn },
      notificationEmail: { createMany: vi.fn() },
    });
    return { ...made, createManyAndReturn };
  }

  describe('raiseDue', () => {
    it('adds the vendor notices and the staff notices into one count', async () => {
      const { prisma, service, createManyAndReturn } = withVendor();
      prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case-1' });
      prisma.replacementCase.findMany.mockResolvedValue([
        bothCase('case-1', 1),
      ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 'mgr', role: 'MANAGER', agencyId: 'a' },
      ]);
      prisma.notification.createMany.mockResolvedValue({ count: 1 });
      expect(await service.raiseDue(NOW)).toBe(2);
      expect(createManyAndReturn).toHaveBeenCalledTimes(1);
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('runs neither the vendor sweep nor the staff walk when no case is open inside the window', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findFirst.mockResolvedValue(null);
      expect(await service.raiseDue(NOW)).toBe(0);
      expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('looks for an open case due within 3 days with the same bound as the sweeps', async () => {
      const { prisma, service } = make();
      await service.raiseDue(NOW);
      expect(prisma.replacementCase.findFirst).toHaveBeenCalledWith({
        where: { status: 'OPEN', deadlineOn: { lte: day(3) } },
        select: { id: true },
      });
    });
  });

  describe('raiseVendors', () => {
    it('reads no job visibility override when no candidate job is published to vendors', async () => {
      const { prisma, service, createManyAndReturn } = withVendor();
      prisma.replacementCase.findMany.mockResolvedValue([
        bothCase('case-1', 1, false),
      ]);
      await service.raiseVendors(NOW);
      expect(prisma.vendorVisibilityOverride.findMany).not.toHaveBeenCalled();
      const data = createManyAndReturn.mock.calls[0]![0].data as {
        message: string;
      }[];
      expect(data[0]!.message).not.toContain('Telecaller');
    });

    it('reads the override and names the job when the job is published and not held back', async () => {
      const { prisma, service, createManyAndReturn } = withVendor();
      prisma.replacementCase.findMany.mockResolvedValue([
        bothCase('case-1', 1, true),
      ]);
      await service.raiseVendors(NOW);
      expect(prisma.vendorVisibilityOverride.findMany).toHaveBeenCalledTimes(1);
      const data = createManyAndReturn.mock.calls[0]![0].data as {
        message: string;
      }[];
      expect(data[0]!.message).toContain('the Telecaller placement');
    });

    it('narrows an empty vendor list to nothing', async () => {
      const { prisma, service, createManyAndReturn } = withVendor();
      expect(await service.raiseVendors(NOW, [])).toBe(0);
      const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
      expect(where.originalJoining.submission.AND[1]).toEqual({
        candidate: { vendorId: { in: [] } },
      });
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });

    it('keeps reading after a full page whose cases are all outside the window', async () => {
      const { prisma, service, createManyAndReturn } = withVendor();
      const far = Array.from({ length: 50 }, (_, i) =>
        bothCase(`case-${String(i).padStart(3, '0')}`, 10),
      );
      prisma.replacementCase.findMany
        .mockResolvedValueOnce(far)
        .mockResolvedValueOnce([]);
      expect(await service.raiseVendors(NOW)).toBe(0);
      expect(prisma.replacementCase.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.replacementCase.findMany.mock.calls[1]![0]).toMatchObject({
        cursor: { id: 'case-049' },
        skip: 1,
      });
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });

    it('writes no notice for an archived vendor', async () => {
      const { prisma, service, createManyAndReturn } = withVendor(
        new Date('2026-11-01T00:00:00Z'),
      );
      prisma.replacementCase.findMany.mockResolvedValue([
        bothCase('case-1', 1),
      ]);
      expect(await service.raiseVendors(NOW)).toBe(0);
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe('raiseFor', () => {
    const MANAGER = { id: 'mgr', agencyId: 'a', role: 'MANAGER' as const };

    it('writes level 0 and no overdue alert at 00:00 IST on the due day', async () => {
      const { prisma, service } = make();
      // 18:30 UTC on 15 Nov is 00:00 IST on 16 Nov; the deadline is 16 Nov.
      prisma.replacementCase.findMany.mockResolvedValue([
        { ...bothCase('case-1', 0), deadlineOn: toDbDate('2026-11-16') },
      ]);
      await service.raiseFor(MANAGER, new Date('2026-11-15T18:30:00Z'));
      const data = prisma.notification.createMany.mock.calls[0]![0].data as {
        documentKey: string;
      }[];
      expect(data.map((d) => d.documentKey)).toEqual(['replacement:case-1:0']);
    });

    it('is still one day out one minute before 00:00 IST', async () => {
      const { prisma, service } = make();
      prisma.replacementCase.findMany.mockResolvedValue([
        { ...bothCase('case-1', 0), deadlineOn: toDbDate('2026-11-16') },
      ]);
      await service.raiseFor(MANAGER, new Date('2026-11-15T18:29:00Z'));
      const data = prisma.notification.createMany.mock.calls[0]![0].data as {
        documentKey: string;
      }[];
      expect(data.map((d) => d.documentKey)).toEqual(['replacement:case-1:1']);
    });

    it("binds a Recruiter's read and write to their own joinings", async () => {
      const { prisma, service } = make();
      const rec = { id: 'rec', agencyId: 'a', role: 'RECRUITER' as const };
      prisma.replacementCase.findMany.mockResolvedValue([
        bothCase('case-1', 1),
      ]);
      await service.raiseFor(rec, NOW);
      const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
      expect(where.originalJoining.AND[0]).toEqual(joiningsReach(rec));
      expect(JSON.stringify(where.originalJoining.AND[0])).toContain(
        '"ownerId":"rec"',
      );
      const arg = prisma.notification.createMany.mock.calls[0]![0];
      expect(arg.data).toEqual([
        expect.objectContaining({
          userId: 'rec',
          kind: 'REPLACEMENT_DEADLINE',
        }),
      ]);
    });

    it('keeps reading after a full page whose cases are all outside the window', async () => {
      const { prisma, service } = make();
      const far = Array.from({ length: 50 }, (_, i) =>
        bothCase(`case-${String(i).padStart(3, '0')}`, 10),
      );
      prisma.replacementCase.findMany
        .mockResolvedValueOnce(far)
        .mockResolvedValueOnce([]);
      expect(await service.raiseFor(MANAGER, NOW)).toBe(0);
      expect(prisma.replacementCase.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });
  });
});
