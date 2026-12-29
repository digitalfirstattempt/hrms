import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toDbDate } from '../common/date-only.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  DEPLOYMENT_END_LEAD_DAYS,
  DueDateNoticesService,
  MEETING_LEAD_MINUTES,
  REPLACEMENT_ENDED_LOOKBACK_DAYS,
  TASK_OVERDUE_LOOKBACK_DAYS,
  contractEndingMessage,
  deploymentEndingMessage,
  depositExpiryMessage,
  dueNoticeKey,
  joiningUpcomingMessage,
  meetingSoonMessage,
  noticeRecipients,
  replacementEndedMessage,
  taskDueMessage,
  taskOverdueMessage,
} from './due-date-notices.service.js';

const written = vi.hoisted(() => ({
  calls: [] as { rows: Record<string, unknown>[]; options: unknown }[],
}));
vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(
    (_db: unknown, rows: Record<string, unknown>[], options: unknown) => {
      written.calls.push({ rows, options });
      return Promise.resolve(rows.length);
    },
  ),
}));

const AGENCY = 'agency-1';
const OWNER = 'owner-1';
const MANAGER = 'manager-1';
// 12 Dec 2026, 10:00 India time.
const NOW = new Date('2026-12-12T04:30:00Z');
const TODAY = '2026-12-12';
const active = (id: string) => ({ id, archivedAt: null });
const gone = (id: string) => ({ id, archivedAt: new Date('2026-01-01') });

function build(windowDays = 30) {
  const prisma = {
    user: {
      findMany: vi.fn().mockResolvedValue([{ id: OWNER, agencyId: AGENCY }]),
    },
    client: { findMany: vi.fn().mockResolvedValue([]) },
    clientDeposit: { findMany: vi.fn().mockResolvedValue([]) },
    employeeDeployment: { findMany: vi.fn().mockResolvedValue([]) },
    task: { findMany: vi.fn().mockResolvedValue([]) },
    joining: { findMany: vi.fn().mockResolvedValue([]) },
    meeting: { findMany: vi.fn().mockResolvedValue([]) },
    vendorPayout: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const settings = { get: vi.fn().mockResolvedValue(windowDays) };
  const service = new DueDateNoticesService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { prisma, settings, service };
}
const owners = new Map([[AGENCY, [OWNER]]]);
const rows = () => written.calls.flatMap((c) => c.rows);

beforeEach(() => {
  written.calls.length = 0;
});

describe('sentences and keys (T-2451)', () => {
  it('words each notice with its record and day', () => {
    expect(contractEndingMessage('Acme Textiles', '2026-12-31')).toBe(
      'The contract with Acme Textiles ends on 31 Dec 2026.',
    );
    expect(depositExpiryMessage('Acme', 'Security deposit', '2027-01-05')).toBe(
      'The deposit "Security deposit" of Acme expires on 5 Jan 2027.',
    );
    expect(deploymentEndingMessage('Deepa', 'Acme', '2026-12-18')).toBe(
      "Deepa's deployment at Acme ends on 18 Dec 2026.",
    );
    expect(taskDueMessage('TASK', 'Call Deepa', TODAY, TODAY)).toBe(
      'Task due today: Call Deepa',
    );
    expect(taskDueMessage('FOLLOW_UP', 'Call Deepa', '2026-12-13', TODAY)).toBe(
      'Follow-up due tomorrow: Call Deepa',
    );
    expect(taskOverdueMessage('TASK', 'Call Deepa', '2026-12-10')).toBe(
      'Task overdue since 10 Dec 2026: Call Deepa',
    );
    expect(joiningUpcomingMessage('Deepa', 'Acme', TODAY, TODAY)).toBe(
      'Deepa is due to join Acme today. Confirm the joining.',
    );
    expect(joiningUpcomingMessage('Deepa', 'Acme', '2026-12-13', TODAY)).toBe(
      'Deepa is due to join Acme tomorrow. Confirm the joining.',
    );
    expect(meetingSoonMessage('Review', new Date('2026-12-12T05:00:00Z'))).toBe(
      'Review starts at 12 Dec, 10:30 am',
    );
  });

  it('keys a notice to its kind, record and moment', () => {
    expect(dueNoticeKey('contract-end', 'c1', '2026-12-31')).toBe(
      'contract-end:c1:2026-12-31',
    );
  });
});

describe('noticeRecipients (T-2451)', () => {
  it('names each active person once', () => {
    expect(
      noticeRecipients(['o'], active('a'), active('a'), active('b')),
    ).toEqual(['a', 'b']);
  });
  it('leaves out an archived, missing or null person', () => {
    expect(
      noticeRecipients(['o'], gone('a'), null, undefined, active('b')),
    ).toEqual(['b']);
  });
  it('falls back to the Owners when nobody is left', () => {
    expect(noticeRecipients(['o1', 'o2'], gone('a'), null)).toEqual([
      'o1',
      'o2',
    ]);
    expect(noticeRecipients(['o1'])).toEqual(['o1']);
  });
  it('is empty when nobody is named and the agency has no Owner', () => {
    expect(noticeRecipients([], null)).toEqual([]);
  });
});

describe('DueDateNoticesService.raiseDue (T-2451)', () => {
  it('reads the active Owners once and adds what every sweep wrote', async () => {
    const { prisma, service } = build();
    prisma.task.findMany.mockResolvedValue([
      {
        id: 't1',
        kind: 'TASK',
        title: 'Call',
        dueDate: toDbDate(TODAY),
        assigneeId: 'a1',
      },
    ]);
    await expect(service.raiseDue(NOW)).resolves.toBe(1);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { role: 'BOSS', archivedAt: null },
      select: { id: true, agencyId: true },
    });
  });

  it('writes with skipDuplicates, so a second tick adds nothing', async () => {
    const { prisma, service } = build();
    prisma.task.findMany.mockResolvedValue([
      {
        id: 't1',
        kind: 'TASK',
        title: 'Call',
        dueDate: toDbDate(TODAY),
        assigneeId: 'a1',
      },
    ]);
    await service.raiseDue(NOW);
    expect(written.calls[0]!.options).toEqual({ skipDuplicates: true });
  });
});

describe('contracts ending (T-2451)', () => {
  const client = (over: object = {}) => ({
    id: 'c1',
    name: 'Acme Textiles',
    contractEndsOn: toDbDate('2027-01-05'),
    manager: active(MANAGER),
    ...over,
  });

  it('asks for the clients inside the alert window of their agency, with the Owner setting', async () => {
    const { prisma, settings, service } = build(45);
    await service.raiseContractsEnding(NOW, owners);
    expect(settings.get).toHaveBeenCalledWith(
      'clients.contractAlertDays',
      AGENCY,
    );
    expect(prisma.client.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              archivedAt: null,
              status: { not: 'CLOSED' },
              contractEndsOn: {
                gte: toDbDate(TODAY),
                lte: toDbDate('2027-01-26'),
              },
            },
            { agencyId: AGENCY },
          ],
        },
        take: 100,
      }),
    );
  });

  it("tells the client's Manager once per client and end day, stamped with the client", async () => {
    const { prisma, service } = build();
    prisma.client.findMany.mockResolvedValue([client()]);
    await expect(service.raiseContractsEnding(NOW, owners)).resolves.toBe(1);
    expect(rows()).toEqual([
      {
        userId: MANAGER,
        kind: 'CLIENT_CONTRACT_ENDING',
        clientId: 'c1',
        documentKey: 'contract-end:c1:2027-01-05',
        message: 'The contract with Acme Textiles ends on 5 Jan 2027.',
      },
    ]);
  });

  it('tells the Owners when the Manager is archived', async () => {
    const { prisma, service } = build();
    prisma.client.findMany.mockResolvedValue([client({ manager: gone('m') })]);
    await service.raiseContractsEnding(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual([OWNER]);
  });

  it('skips a client with no end day and writes nothing for no clients', async () => {
    const { prisma, service } = build();
    prisma.client.findMany.mockResolvedValue([
      client({ contractEndsOn: null }),
    ]);
    await expect(service.raiseContractsEnding(NOW, owners)).resolves.toBe(0);
    prisma.client.findMany.mockResolvedValue([]);
    await expect(service.raiseContractsEnding(NOW, owners)).resolves.toBe(0);
  });

  it('walks every page with a cursor and stops after a short one', async () => {
    const { prisma, service } = build();
    const page = Array.from({ length: 100 }, (_, i) =>
      client({ id: `c${String(i).padStart(3, '0')}` }),
    );
    prisma.client.findMany
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([client({ id: 'c999' })]);
    await expect(service.raiseContractsEnding(NOW, owners)).resolves.toBe(101);
    expect(prisma.client.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.client.findMany.mock.calls[1]![0]).toEqual(
      expect.objectContaining({ cursor: { id: 'c099' }, skip: 1 }),
    );
  });

  it('keeps each agency apart', async () => {
    const { prisma, settings, service } = build();
    await service.raiseContractsEnding(
      NOW,
      new Map([
        ['a', ['o1']],
        ['b', ['o2']],
      ]),
    );
    expect(settings.get).toHaveBeenCalledTimes(2);
    expect(prisma.client.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('deposits expiring (T-2451)', () => {
  const deposit = (over: object = {}) => ({
    id: 'd1',
    title: 'Security deposit',
    expiresOn: toDbDate('2027-01-02'),
    clientId: 'c1',
    client: { name: 'Acme', manager: active(MANAGER) },
    openedBy: active('opener'),
    ...over,
  });

  it('asks for open deposits that expire inside the window, of live clients of the agency', async () => {
    const { prisma, service } = build(14);
    await service.raiseDepositsExpiring(NOW, owners);
    expect(prisma.clientDeposit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'OPEN',
          expiresOn: { gte: toDbDate(TODAY), lte: toDbDate('2026-12-26') },
          client: { agencyId: AGENCY, archivedAt: null },
        },
      }),
    );
  });

  it('tells the person who opened it and the Manager, never twice', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findMany.mockResolvedValue([
      deposit({ openedBy: active(MANAGER) }),
    ]);
    await service.raiseDepositsExpiring(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual([MANAGER]);
    expect(rows()[0]).toMatchObject({
      kind: 'CLIENT_DEPOSIT_EXPIRY',
      clientId: 'c1',
      documentKey: 'deposit-expiry:d1:2027-01-02',
      message: 'The deposit "Security deposit" of Acme expires on 2 Jan 2027.',
    });
  });

  it('tells both when they differ and the Owners when both are gone', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findMany.mockResolvedValue([deposit()]);
    await service.raiseDepositsExpiring(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual(['opener', MANAGER]);
    written.calls.length = 0;
    prisma.clientDeposit.findMany.mockResolvedValue([
      deposit({
        openedBy: gone('x'),
        client: { name: 'Acme', manager: gone('y') },
      }),
    ]);
    await service.raiseDepositsExpiring(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual([OWNER]);
  });

  it('skips a deposit with no expiry day', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findMany.mockResolvedValue([
      deposit({ expiresOn: null }),
    ]);
    await expect(service.raiseDepositsExpiring(NOW, owners)).resolves.toBe(0);
  });
});

describe('deployments ending (T-2451)', () => {
  it('looks a week ahead at active and on-hold deployments only', async () => {
    const { prisma, service } = build();
    await service.raiseDeploymentsEnding(NOW, owners);
    expect(DEPLOYMENT_END_LEAD_DAYS).toBe(7);
    expect(prisma.employeeDeployment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: { in: ['ACTIVE', 'ON_HOLD'] },
          endsOn: { gte: toDbDate(TODAY), lte: toDbDate('2026-12-19') },
          client: { agencyId: AGENCY, archivedAt: null },
        },
      }),
    );
  });

  it("tells the client's Manager and the person who set it up", async () => {
    const { prisma, service } = build();
    prisma.employeeDeployment.findMany.mockResolvedValue([
      {
        id: 'e1',
        endsOn: toDbDate('2026-12-18'),
        clientId: 'c1',
        user: { name: 'Deepa' },
        client: { name: 'Acme', manager: active(MANAGER) },
        createdBy: active('creator'),
      },
    ]);
    await expect(service.raiseDeploymentsEnding(NOW, owners)).resolves.toBe(2);
    expect(rows()).toEqual([
      expect.objectContaining({
        userId: MANAGER,
        kind: 'DEPLOYMENT_ENDING',
        clientId: 'c1',
        documentKey: 'deployment-end:e1:2026-12-18',
        message: "Deepa's deployment at Acme ends on 18 Dec 2026.",
      }),
      expect.objectContaining({ userId: 'creator' }),
    ]);
  });

  it('skips a deployment with no end day', async () => {
    const { prisma, service } = build();
    prisma.employeeDeployment.findMany.mockResolvedValue([
      {
        id: 'e1',
        endsOn: null,
        clientId: 'c1',
        user: { name: 'Deepa' },
        client: { name: 'Acme', manager: active(MANAGER) },
        createdBy: active('creator'),
      },
    ]);
    await expect(service.raiseDeploymentsEnding(NOW, owners)).resolves.toBe(0);
  });
});

describe('tasks due and overdue (T-2451)', () => {
  const task = (over: object = {}) => ({
    id: 't1',
    kind: 'TASK',
    title: 'Call Deepa',
    dueDate: toDbDate(TODAY),
    assigneeId: 'a1',
    ...over,
  });

  it('reads open tasks of active assignees from a week ago to tomorrow', async () => {
    const { prisma, service } = build();
    await service.raiseTasksDue(NOW);
    expect(TASK_OVERDUE_LOOKBACK_DAYS).toBe(7);
    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          archivedAt: null,
          status: { not: 'DONE' },
          assignee: { archivedAt: null },
          dueDate: { gte: toDbDate('2026-12-05'), lte: toDbDate('2026-12-13') },
        },
      }),
    );
  });

  it('says due for today and tomorrow, overdue for an earlier day, each to the assignee only', async () => {
    const { prisma, service } = build();
    prisma.task.findMany.mockResolvedValue([
      task(),
      task({ id: 't2', dueDate: toDbDate('2026-12-13'), kind: 'FOLLOW_UP' }),
      task({ id: 't3', dueDate: toDbDate('2026-12-11') }),
    ]);
    await expect(service.raiseTasksDue(NOW)).resolves.toBe(3);
    expect(rows()).toEqual([
      expect.objectContaining({
        userId: 'a1',
        kind: 'TASK_DUE',
        taskId: 't1',
        documentKey: 'task-due:t1:2026-12-12',
        message: 'Task due today: Call Deepa',
      }),
      expect.objectContaining({
        kind: 'TASK_DUE',
        documentKey: 'task-due:t2:2026-12-13',
        message: 'Follow-up due tomorrow: Call Deepa',
      }),
      expect.objectContaining({
        kind: 'TASK_OVERDUE',
        taskId: 't3',
        documentKey: 'task-overdue:t3:2026-12-11',
        message: 'Task overdue since 11 Dec 2026: Call Deepa',
      }),
    ]);
  });

  it('skips a task with no due day, and an empty list writes nothing', async () => {
    const { prisma, service } = build();
    prisma.task.findMany.mockResolvedValue([task({ dueDate: null })]);
    await expect(service.raiseTasksDue(NOW)).resolves.toBe(0);
  });

  it('uses the India day: 01:30 IST on the 12th is still the 12th, not the 11th in UTC', async () => {
    const { prisma, service } = build();
    prisma.task.findMany.mockResolvedValue([
      task({ dueDate: toDbDate('2026-12-12') }),
    ]);
    await service.raiseTasksDue(new Date('2026-12-11T20:00:00Z'));
    expect(rows()[0]).toMatchObject({ kind: 'TASK_DUE' });
  });

  it('pages with a cursor', async () => {
    const { prisma, service } = build();
    const page = Array.from({ length: 100 }, (_, i) =>
      task({ id: `t${String(i).padStart(3, '0')}` }),
    );
    prisma.task.findMany
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([task({ id: 't999' })]);
    await expect(service.raiseTasksDue(NOW)).resolves.toBe(101);
    expect(prisma.task.findMany.mock.calls[1]![0]).toEqual(
      expect.objectContaining({ cursor: { id: 't099' }, skip: 1 }),
    );
  });
});

describe('joinings upcoming (T-2451)', () => {
  const joining = (over: object = {}) => ({
    id: 'j1',
    joiningDate: toDbDate('2026-12-13'),
    submission: {
      owner: active('recruiter'),
      candidate: { name: 'Deepa' },
      requirement: {
        client: {
          name: 'Acme',
          managerId: MANAGER,
          manager: active(MANAGER),
          onboardingOwner: null,
          agency: { onboardingOwner: null },
        },
      },
    },
    ...over,
  });

  it('asks for today and tomorrow, still Selected, not dropped, live, in the agency', async () => {
    const { prisma, service } = build();
    await service.raiseJoiningsUpcoming(NOW, owners);
    const where = prisma.joining.findMany.mock.calls[0]![0].where;
    expect(where.joiningDate).toEqual({
      gte: toDbDate(TODAY),
      lte: toDbDate('2026-12-13'),
    });
    expect(where.droppedOn).toBeNull();
    expect(where.submission.AND).toEqual([
      expect.objectContaining({ archivedAt: null }),
      { stage: 'SELECTED' },
      { requirement: { client: { agencyId: AGENCY, archivedAt: null } } },
    ]);
  });

  it("tells the recruiter and the client's Manager once per joining and day", async () => {
    const { prisma, service } = build();
    prisma.joining.findMany.mockResolvedValue([joining()]);
    await expect(service.raiseJoiningsUpcoming(NOW, owners)).resolves.toBe(2);
    expect(rows()).toEqual([
      {
        userId: 'recruiter',
        kind: 'JOINING_UPCOMING',
        documentKey: 'joining-due:j1:2026-12-13',
        message: 'Deepa is due to join Acme tomorrow. Confirm the joining.',
      },
      expect.objectContaining({ userId: MANAGER }),
    ]);
  });

  it('adds the onboarding owner when it is somebody else', async () => {
    const { prisma, service } = build();
    const base = joining();
    prisma.joining.findMany.mockResolvedValue([
      {
        ...base,
        submission: {
          ...base.submission,
          requirement: {
            client: {
              ...base.submission.requirement.client,
              onboardingOwner: {
                id: 'onboarding',
                role: 'BOSS',
                reportsToId: null,
                archivedAt: null,
              },
            },
          },
        },
      },
    ]);
    await service.raiseJoiningsUpcoming(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual([
      'recruiter',
      MANAGER,
      'onboarding',
    ]);
  });

  it('falls back to the Owners when the recruiter and the Manager are archived', async () => {
    const { prisma, service } = build();
    const base = joining();
    prisma.joining.findMany.mockResolvedValue([
      {
        ...base,
        submission: {
          ...base.submission,
          owner: gone('r'),
          requirement: {
            client: {
              ...base.submission.requirement.client,
              manager: gone(MANAGER),
            },
          },
        },
      },
    ]);
    await service.raiseJoiningsUpcoming(NOW, owners);
    expect(rows().map((r) => r.userId)).toEqual([OWNER]);
  });

  it('says today for a joining today', async () => {
    const { prisma, service } = build();
    prisma.joining.findMany.mockResolvedValue([
      joining({ joiningDate: toDbDate(TODAY) }),
    ]);
    await service.raiseJoiningsUpcoming(NOW, owners);
    expect(rows()[0]!.message).toBe(
      'Deepa is due to join Acme today. Confirm the joining.',
    );
  });
});

describe('meetings soon (T-2451)', () => {
  const meeting = (over: object = {}) => ({
    id: 'm1',
    title: 'Review',
    startsAt: new Date('2026-12-12T05:00:00Z'),
    organizer: active('org'),
    attendees: [
      { user: active('a1') },
      { user: gone('a2') },
      { user: active('org') },
    ],
    ...over,
  });

  it('asks for live meetings that start within the hour from now', async () => {
    const { prisma, service } = build();
    await service.raiseMeetingsSoon(NOW);
    expect(MEETING_LEAD_MINUTES).toBe(60);
    expect(prisma.meeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          archivedAt: null,
          startsAt: { gte: NOW, lt: new Date('2026-12-12T05:30:00Z') },
        },
      }),
    );
  });

  it('tells the organiser and each active attendee once, keyed by the start time', async () => {
    const { prisma, service } = build();
    prisma.meeting.findMany.mockResolvedValue([meeting()]);
    await expect(service.raiseMeetingsSoon(NOW)).resolves.toBe(2);
    expect(rows()).toEqual([
      {
        userId: 'org',
        kind: 'MEETING_SOON',
        meetingId: 'm1',
        documentKey: 'meeting-soon:m1:2026-12-12T05:00:00.000Z',
        message: 'Review starts at 12 Dec, 10:30 am',
      },
      expect.objectContaining({ userId: 'a1' }),
    ]);
  });

  it('tells nobody for an archived organiser with no other attendee', async () => {
    const { prisma, service } = build();
    prisma.meeting.findMany.mockResolvedValue([
      meeting({ organizer: gone('org'), attendees: [] }),
    ]);
    await expect(service.raiseMeetingsSoon(NOW)).resolves.toBe(0);
  });
});

describe('replacement periods ended (T-2435a, D-22435a)', () => {
  const ACCOUNTS = 'accounts-1';
  const payout = (over: object = {}) => ({
    id: 'p1',
    code: 7,
    joiningId: 'j1',
    amountPaise: 500_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: toDbDate('2026-11-01'),
    seatEligibleOn: null,
    replacementEndsOn: toDbDate('2026-12-11'),
    needsClientPaid: true,
    vendor: {
      name: 'Deepa Staffing',
      owner: { ...active(MANAGER), role: 'MANAGER' },
    },
    joining: { submission: { candidate: { name: 'Deepa' } } },
    ...over,
  });
  function setup(payouts: object[], accounts = [active(ACCOUNTS)]) {
    const built = build();
    built.prisma.vendorPayout.findMany.mockResolvedValue(payouts);
    built.prisma.user.findMany.mockResolvedValue(accounts);
    return built;
  }

  it('asks for the unpaid, unheld payouts of the agency whose period ended in the last week, with no drop or liability', async () => {
    const { prisma, service } = setup([]);
    await expect(
      service.raiseReplacementPeriodsEnded(NOW, owners),
    ).resolves.toBe(0);
    expect(REPLACEMENT_ENDED_LOOKBACK_DAYS).toBe(7);
    expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.vendorPayout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'DUE',
          heldAt: null,
          // The end day itself is inside the period (D-22439): today's end day is not over, yesterday's is.
          replacementEndsOn: {
            gte: toDbDate('2026-12-05'),
            lt: toDbDate(TODAY),
          },
          droppedInPeriodOn: null,
          liabilities: { none: { status: { not: 'REJECTED' } } },
          vendor: { agencyId: AGENCY },
        },
        orderBy: { id: 'asc' },
        take: 100,
      }),
    );
    // Nothing ended: no staff is read.
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('moves to the next day at India midnight, not UTC midnight', async () => {
    const { prisma, service } = setup([]);
    const endBound = async (now: string) => {
      prisma.vendorPayout.findMany.mockClear();
      await service.raiseReplacementPeriodsEnded(new Date(now), owners);
      return prisma.vendorPayout.findMany.mock.calls[0]![0].where
        .replacementEndsOn.lt;
    };
    expect(await endBound('2026-12-12T18:29:59Z')).toEqual(
      toDbDate('2026-12-12'),
    );
    expect(await endBound('2026-12-12T18:30:00Z')).toEqual(
      toDbDate('2026-12-13'),
    );
  });

  it("tells the agency's active Accounts and the vendor's Manager, keyed by the placement only", async () => {
    const { prisma, service } = setup([payout()]);
    await expect(
      service.raiseReplacementPeriodsEnded(NOW, owners),
    ).resolves.toBe(2);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, role: 'ACCOUNTS', archivedAt: null },
      select: { id: true, archivedAt: true },
    });
    const notice = {
      kind: 'REPLACEMENT_PERIOD_ENDED',
      documentKey: 'replacement-ended:j1',
      message:
        'The replacement period of Deepa ended on 11 Dec 2026. Payout VPY-0007 to Deepa Staffing is now eligible for payment, once the client has paid.',
    };
    expect(rows()).toEqual([
      { userId: ACCOUNTS, ...notice },
      { userId: MANAGER, ...notice },
    ]);
  });

  it('writes the same keys with skipDuplicates on every run, so a second run or instance adds nothing', async () => {
    const { service } = setup([payout()]);
    await service.raiseReplacementPeriodsEnded(NOW, owners);
    await service.raiseReplacementPeriodsEnded(
      new Date('2026-12-14T04:30:00Z'),
      owners,
    );
    const [first, second] = written.calls;
    expect(second!.rows.map((r) => [r.userId, r.documentKey])).toEqual(
      first!.rows.map((r) => [r.userId, r.documentKey]),
    );
    expect(first!.options).toEqual({ skipDuplicates: true });
    expect(second!.options).toEqual({ skipDuplicates: true });
  });

  it('names the later day the payout can be paid from, and leaves the client out when the terms do not wait', () => {
    const terms = { code: 7, vendor: 'V', needsClientPaid: false };
    const said = (from: string) =>
      replacementEndedMessage('Deepa', terms, '2026-12-11', from, TODAY);
    const start =
      'The replacement period of Deepa ended on 11 Dec 2026. Payout VPY-0007 to V is';
    expect(said(TODAY)).toBe(`${start} now eligible for payment.`);
    expect(said('2026-12-13')).toBe(
      `${start} eligible for payment from 13 Dec 2026.`,
    );
  });

  it.each([
    ['due day', { dueOn: toDbDate('2026-12-20') }],
    ['seat minimum', { seatEligibleOn: toDbDate('2026-12-20') }],
  ])('waits for a later %s in the sentence', async (_name, over) => {
    const { service } = setup([payout(over)]);
    await service.raiseReplacementPeriodsEnded(NOW, owners);
    expect(rows()[0]!.message).toContain(
      'is eligible for payment from 20 Dec 2026, once the client has paid.',
    );
  });

  it('skips a payout with nothing left to pay and one with no end day', async () => {
    const { service } = setup([
      payout({ amountPaise: 0 }),
      payout({ adjustmentPaise: -200_000, paidPaise: 300_000 }),
      payout({ replacementEndsOn: null }),
    ]);
    await expect(
      service.raiseReplacementPeriodsEnded(NOW, owners),
    ).resolves.toBe(0);
    const one = setup([payout({ paidPaise: 499_999 })]);
    await expect(
      one.service.raiseReplacementPeriodsEnded(NOW, owners),
    ).resolves.toBe(2);
  });

  it('leaves out an archived vendor owner and one whose role opens no payouts, and falls back to the Owners', async () => {
    const owner = (o: object) => ({ vendor: { name: 'V', owner: o } });
    const told = async (
      over: object,
      accounts?: ReturnType<typeof active>[],
    ) => {
      written.calls.length = 0;
      const { service } = setup([payout(over)], accounts);
      await service.raiseReplacementPeriodsEnded(NOW, owners);
      return rows().map((r) => r.userId);
    };
    expect(await told(owner({ ...gone('m'), role: 'MANAGER' }))).toEqual([
      ACCOUNTS,
    ]);
    expect(await told(owner({ ...active('t'), role: 'TL' }))).toEqual([
      ACCOUNTS,
    ]);
    expect(await told(owner({ ...active('b'), role: 'BOSS' }))).toEqual([
      ACCOUNTS,
      'b',
    ]);
    expect(await told(owner({ ...gone('m'), role: 'MANAGER' }), [])).toEqual([
      OWNER,
    ]);
  });

  it('keeps each agency apart and reads each one its own Accounts', async () => {
    const { prisma, service } = setup([payout()]);
    await service.raiseReplacementPeriodsEnded(
      NOW,
      new Map([
        [AGENCY, [OWNER]],
        ['agency-2', ['owner-2']],
      ]),
    );
    expect(
      prisma.vendorPayout.findMany.mock.calls.map((c) => c[0].where.vendor),
    ).toEqual([{ agencyId: AGENCY }, { agencyId: 'agency-2' }]);
    expect(
      prisma.user.findMany.mock.calls.map((c) => c[0].where.agencyId),
    ).toEqual([AGENCY, 'agency-2']);
  });

  it('pages with a cursor and reads the Accounts once', async () => {
    const { prisma, service } = setup([]);
    prisma.vendorPayout.findMany
      .mockResolvedValueOnce(
        Array.from({ length: 100 }, (_, i) =>
          payout({ id: `p${i}`, joiningId: `j${i}` }),
        ),
      )
      .mockResolvedValueOnce([payout({ id: 'last', joiningId: 'last' })]);
    await expect(
      service.raiseReplacementPeriodsEnded(NOW, owners),
    ).resolves.toBe(202);
    expect(prisma.vendorPayout.findMany.mock.calls[1]![0]).toMatchObject({
      cursor: { id: 'p99' },
      skip: 1,
    });
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('is part of the hourly job', async () => {
    const { prisma, service } = build();
    prisma.vendorPayout.findMany.mockResolvedValue([payout()]);
    prisma.user.findMany
      .mockResolvedValueOnce([{ id: OWNER, agencyId: AGENCY }])
      .mockResolvedValueOnce([active(ACCOUNTS)]);
    await expect(service.raiseDue(NOW)).resolves.toBe(2);
  });
});
