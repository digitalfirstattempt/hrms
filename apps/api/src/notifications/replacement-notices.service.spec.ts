import { describe, expect, it, vi } from 'vitest';
import { addDays, indiaDay, toDbDate } from '../common/date-only.js';
import { joiningScope } from '../common/data-scope.js';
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

  it('reads each person through their own joining scope, so a Recruiter and a TL get theirs and nobody else', async () => {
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
    expect(wheres).toEqual(people.map((p) => joiningScope(p)));
    expect(JSON.stringify(wheres[0])).toContain('"ownerId":"rec"');
    expect(JSON.stringify(wheres[2])).toContain('"managerId":"mgr"');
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

  it('tells a Team Lead through the same joining scope the list uses', async () => {
    const { prisma, service } = make();
    const tl = { id: 'tl', agencyId: 'a', role: 'TL' as const };
    prisma.replacementCase.findMany.mockResolvedValue([caseRow(1)]);
    prisma.notification.createMany.mockResolvedValue({ count: 1 });
    await service.raiseFor(tl, NOW);
    const where = prisma.replacementCase.findMany.mock.calls[0]![0].where;
    expect(JSON.stringify(where.originalJoining.AND[0])).toBe(
      JSON.stringify(joiningScope(tl)),
    );
    // A TL's scope is its team, never the whole agency.
    expect(JSON.stringify(joiningScope(tl))).not.toBe(
      JSON.stringify(joiningScope({ ...tl, role: 'BOSS' })),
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
