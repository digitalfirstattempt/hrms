import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import {
  SubscriptionNoticesService,
  expiringKind,
  subscriptionNoticeKey,
  subscriptionNoticeMessage,
} from './subscription-notices.service.js';
import { addDays } from './subscription-rules.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));

const NOW = new Date('2026-12-06T10:00:00.000Z');
const DAY = 86_400_000;

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('expiringKind', () => {
  it.each([
    ['nothing left', 0, null],
    ['already past', -1, null],
    ['exactly one day', DAY, 'EXPIRING_1'],
    ['one second', 1000, 'EXPIRING_1'],
    ['one day and a millisecond', DAY + 1, 'EXPIRING_7'],
    ['three days', 3 * DAY, 'EXPIRING_7'],
    ['exactly seven days', 7 * DAY, 'EXPIRING_7'],
    ['seven days and a millisecond', 7 * DAY + 1, null],
    ['thirty days', 30 * DAY, null],
  ])('%s gives %s', (_n, ms, kind) => {
    expect(expiringKind(ms as number)).toBe(kind);
  });
});

describe('subscriptionNoticeMessage', () => {
  const end = new Date('2026-12-10T04:00:00.000Z');

  it('tells an Owner of a trial ending tomorrow what to do', () => {
    expect(subscriptionNoticeMessage('EXPIRING_1', true, end, true)).toBe(
      'The trial of your agency ends tomorrow, on 10 Dec 2026. Choose a plan so the workspace stays fully available.',
    );
  });

  it('asks a non-owner to ask the Owner', () => {
    expect(subscriptionNoticeMessage('EXPIRING_7', false, end, false)).toBe(
      'The plan of your agency ends in a week, on 10 Dec 2026. Ask the Owner to choose a plan.',
    );
  });

  it('words a lapsed trial for the Owner and for others', () => {
    expect(subscriptionNoticeMessage('LAPSED', true, end, true)).toBe(
      'The trial of your agency ended on 10 Dec 2026. Choose a plan to keep the workspace open.',
    );
    expect(subscriptionNoticeMessage('LAPSED', true, end, false)).toBe(
      'The trial of your agency ended on 10 Dec 2026. Ask the Owner to choose a plan.',
    );
  });

  it('words a lapsed plan', () => {
    expect(subscriptionNoticeMessage('LAPSED', false, end, true)).toContain(
      'The plan of your agency ended',
    );
  });

  it('names the India day, not the UTC day', () => {
    // 20:00 UTC on 10 Dec is 01:30 on 11 Dec in India.
    const lateUtc = new Date('2026-12-10T20:00:00.000Z');
    expect(
      subscriptionNoticeMessage('EXPIRING_1', false, lateUtc, true),
    ).toContain('on 11 Dec 2026.');
    // 18:00 UTC on 10 Dec is 23:30 on 10 Dec in India.
    const beforeMidnight = new Date('2026-12-10T18:00:00.000Z');
    expect(
      subscriptionNoticeMessage('EXPIRING_1', false, beforeMidnight, true),
    ).toContain('on 10 Dec 2026.');
  });
});

describe('subscriptionNoticeKey', () => {
  it('joins kind and period end, so a new period is told again', () => {
    const a = subscriptionNoticeKey(
      'EXPIRING_7',
      new Date('2026-12-10T00:00:00.000Z'),
    );
    expect(a).toBe('subscription:EXPIRING_7:2026-12-10T00:00:00.000Z');
    expect(
      subscriptionNoticeKey('EXPIRING_7', new Date('2027-01-10T00:00:00.000Z')),
    ).not.toBe(a);
    expect(
      subscriptionNoticeKey('EXPIRING_1', new Date('2026-12-10T00:00:00.000Z')),
    ).not.toBe(a);
  });
});

type SubRow = {
  id: string;
  agencyId: string;
  status: 'TRIALING' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
  currentPeriodEnd: Date;
  agency: { name: string };
};
const subRow = (over: Partial<SubRow> = {}): SubRow => ({
  id: 's1',
  agencyId: 'a1',
  status: 'TRIALING',
  currentPeriodEnd: addDays(NOW, 3),
  agency: { name: 'Deepa Agency' },
  ...over,
});

const PEOPLE = [
  { id: 'u1', role: 'BOSS', name: 'Deepa', email: 'owner@example.com' },
  { id: 'u2', role: 'MANAGER', name: 'Deepa M', email: 'm@example.com' },
  { id: 'u3', role: 'ACCOUNTS', name: 'Deepa A', email: 'a@example.com' },
];

function make(lengths = { graceDays: 7, restrictedDays: 23 }) {
  const prisma = {
    agencySubscription: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue(PEOPLE) },
    subscriptionNotice: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('https://app.example.com'),
  };
  const settings = { lengths: vi.fn().mockResolvedValue(lengths) };
  const service = new SubscriptionNoticesService(
    prisma as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    settings as unknown as PlatformAccessSettingsService,
  );
  return { service, prisma, mail, config, settings };
}

describe('SubscriptionNoticesService.sendDue queries', () => {
  it('looks for trials and cancelled plans ending inside the first notice window', async () => {
    const { service, prisma } = make();
    await service.sendDue(NOW);
    expect(prisma.agencySubscription.findMany.mock.calls[0][0]).toEqual({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        OR: [{ status: 'TRIALING' }, { cancelAtPeriodEnd: true }],
        status: { in: ['TRIALING', 'ACTIVE'] },
        currentPeriodEnd: { gt: NOW, lte: addDays(NOW, 7) },
      },
      select: expect.anything(),
      orderBy: { currentPeriodEnd: 'asc' },
      take: 200,
    });
  });

  it('looks for lapsed rows inside the grace plus read-only window', async () => {
    const { service, prisma } = make({ graceDays: 7, restrictedDays: 23 });
    await service.sendDue(NOW);
    expect(prisma.agencySubscription.findMany.mock.calls[1][0]).toEqual({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        status: { in: ['EXPIRED', 'CANCELLED'] },
        currentPeriodEnd: { lte: NOW, gt: addDays(NOW, -30) },
      },
      select: expect.anything(),
      orderBy: { currentPeriodEnd: 'desc' },
      take: 200,
    });
  });

  it('answers zero and notifies nobody when nothing is due', async () => {
    const { service, prisma, mail } = make();
    expect(await service.sendDue(NOW)).toEqual({ sent: 0 });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('does not notify a row outside both windows of urgency', async () => {
    const { service, prisma } = make();
    // The query would not return it, but a row a day too far is still dropped by the kind check.
    prisma.agencySubscription.findMany
      .mockResolvedValueOnce([subRow({ currentPeriodEnd: addDays(NOW, 8) })])
      .mockResolvedValueOnce([]);
    expect(await service.sendDue(NOW)).toEqual({ sent: 0 });
    expect(prisma.subscriptionNotice.createMany).not.toHaveBeenCalled();
  });

  it('uses EXPIRING_1 inside a day and EXPIRING_7 otherwise', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.findMany
      .mockResolvedValueOnce([
        subRow({ id: 's1', currentPeriodEnd: new Date(NOW.getTime() + DAY) }),
        subRow({ id: 's2', currentPeriodEnd: addDays(NOW, 5) }),
      ])
      .mockResolvedValueOnce([]);
    const out = await service.sendDue(NOW);
    expect(out).toEqual({ sent: 2 });
    expect(
      prisma.subscriptionNotice.createMany.mock.calls.map(
        (c) => c[0].data[0].kind,
      ),
    ).toEqual(['EXPIRING_1', 'EXPIRING_7']);
  });

  it('notifies lapsed rows with LAPSED and the platform grace days', async () => {
    const { service, prisma, mail } = make({
      graceDays: 7,
      restrictedDays: 23,
    });
    prisma.agencySubscription.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        subRow({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -2) }),
      ]);
    await service.sendDue(NOW);
    expect(
      prisma.subscriptionNotice.createMany.mock.calls[0][0].data[0].kind,
    ).toBe('LAPSED');
    expect(mail.send.mock.calls[0][0].text).toContain('7 days');
  });
});

describe('SubscriptionNoticesService.notify (through sendDue)', () => {
  const soon = () =>
    subRow({ status: 'TRIALING', currentPeriodEnd: addDays(NOW, 5) });

  function arrange(ctx = make()) {
    ctx.prisma.agencySubscription.findMany
      .mockResolvedValueOnce([soon()])
      .mockResolvedValueOnce([]);
    return ctx;
  }

  it('reads only the active Owners, Managers and Accountants of the row’s agency', async () => {
    const { service, prisma } = arrange();
    await service.sendDue(NOW);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: 'a1',
        role: { in: ['BOSS', 'MANAGER', 'ACCOUNTS'] },
        archivedAt: null,
      },
      select: { id: true, role: true, name: true, email: true },
    });
  });

  it('writes a bell row per person, of the owner kind for the Owner only', async () => {
    const { service, prisma } = arrange();
    await service.sendDue(NOW);
    expect(createNotifications).toHaveBeenCalledTimes(1);
    const [db, rows, options] = vi.mocked(createNotifications).mock.calls[0];
    expect(db).toBe(prisma);
    expect(options).toEqual({ skipDuplicates: true });
    const key = subscriptionNoticeKey('EXPIRING_7', addDays(NOW, 5));
    expect(rows).toEqual([
      {
        userId: 'u1',
        kind: 'SUBSCRIPTION_EXPIRY',
        documentKey: key,
        message: subscriptionNoticeMessage(
          'EXPIRING_7',
          true,
          addDays(NOW, 5),
          true,
        ),
      },
      {
        userId: 'u2',
        kind: 'SUBSCRIPTION_EXPIRY_INFO',
        documentKey: key,
        message: subscriptionNoticeMessage(
          'EXPIRING_7',
          true,
          addDays(NOW, 5),
          false,
        ),
      },
      {
        userId: 'u3',
        kind: 'SUBSCRIPTION_EXPIRY_INFO',
        documentKey: key,
        message: expect.stringContaining('Ask the Owner'),
      },
    ]);
  });

  it('claims the notice by subscription, kind and period end', async () => {
    const { service, prisma } = arrange();
    await service.sendDue(NOW);
    expect(prisma.subscriptionNotice.createMany).toHaveBeenCalledWith({
      data: [
        {
          subscriptionId: 's1',
          kind: 'EXPIRING_7',
          periodEnd: addDays(NOW, 5),
        },
      ],
      skipDuplicates: true,
    });
  });

  it('sends no mail and keeps the claim when it already exists', async () => {
    const ctx = arrange();
    ctx.prisma.subscriptionNotice.createMany.mockResolvedValue({ count: 0 });
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 0 });
    expect(ctx.mail.send).not.toHaveBeenCalled();
    expect(ctx.prisma.subscriptionNotice.deleteMany).not.toHaveBeenCalled();
  });

  it('mails each Owner with the Subscription link', async () => {
    const ctx = arrange();
    ctx.prisma.user.findMany.mockResolvedValue([
      ...PEOPLE,
      { id: 'u4', role: 'BOSS', name: 'Deepa B', email: 'b@example.com' },
    ]);
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 1 });
    expect(ctx.config.getOrThrow).toHaveBeenCalledWith('WEB_ORIGIN');
    expect(ctx.mail.send).toHaveBeenCalledTimes(2);
    const mails = ctx.mail.send.mock.calls.map((c) => c[0]);
    expect(mails.map((m) => m.to)).toEqual([
      'owner@example.com',
      'b@example.com',
    ]);
    expect(mails[0].text).toContain('https://app.example.com/subscription');
    expect(mails[0].subject).toContain('Deepa Agency');
    expect(ctx.prisma.subscriptionNotice.deleteMany).not.toHaveBeenCalled();
  });

  it('does not mail a Manager or an Accountant', async () => {
    const ctx = arrange();
    await ctx.service.sendDue(NOW);
    expect(ctx.mail.send).toHaveBeenCalledTimes(1);
    expect(ctx.mail.send.mock.calls[0][0].to).toBe('owner@example.com');
  });

  it('survives one failing Owner mail, keeps the claim and counts the notice', async () => {
    const ctx = arrange();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    ctx.prisma.user.findMany.mockResolvedValue([
      PEOPLE[0],
      { id: 'u4', role: 'BOSS', name: 'Deepa B', email: 'b@example.com' },
    ]);
    class SmtpError extends Error {}
    ctx.mail.send
      .mockRejectedValueOnce(new SmtpError('refused'))
      .mockResolvedValueOnce(undefined);
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 1 });
    // The failed Owner is tried again; the Owner already mailed is not.
    expect(ctx.mail.send).toHaveBeenCalledTimes(3);
    const to = ctx.mail.send.mock.calls.map((c) => c[0].to);
    expect(to).toEqual([
      'owner@example.com',
      'b@example.com',
      'owner@example.com',
    ]);
    expect(ctx.prisma.subscriptionNotice.deleteMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Subscription notice EXPIRING_7 for subscription s1 was not sent (attempt 1 of 3): SmtpError.',
    );
  });

  it('gives up on an Owner after three attempts, keeps the claim, and mails the other Owner once', async () => {
    const ctx = arrange();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    ctx.prisma.user.findMany.mockResolvedValue([
      PEOPLE[0],
      { id: 'u4', role: 'BOSS', name: 'Deepa B', email: 'b@example.com' },
    ]);
    ctx.mail.send.mockImplementation((m: { to: string }) =>
      m.to === 'owner@example.com'
        ? Promise.reject(new Error('refused'))
        : Promise.resolve(undefined),
    );
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 1 });
    const to = ctx.mail.send.mock.calls.map((c) => c[0].to);
    expect(to.filter((t: string) => t === 'owner@example.com')).toHaveLength(3);
    expect(to.filter((t: string) => t === 'b@example.com')).toHaveLength(1);
    expect(ctx.prisma.subscriptionNotice.deleteMany).not.toHaveBeenCalled();
  });

  it('names an unknown error when the failure is not an Error', async () => {
    const ctx = arrange();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    ctx.mail.send.mockRejectedValue('nope');
    await ctx.service.sendDue(NOW);
    expect(warn).toHaveBeenCalledWith(
      'Subscription notice EXPIRING_7 for subscription s1 was not sent (attempt 1 of 3): unknown error.',
    );
  });

  it('takes the claim back when every mail fails, so the next tick retries', async () => {
    const ctx = arrange();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    ctx.mail.send.mockRejectedValue(new Error('down'));
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 0 });
    expect(ctx.mail.send).toHaveBeenCalledTimes(3);
    expect(ctx.prisma.subscriptionNotice.deleteMany).toHaveBeenCalledWith({
      where: {
        subscriptionId: 's1',
        kind: 'EXPIRING_7',
        periodEnd: addDays(NOW, 5),
      },
    });
  });

  it('takes the claim back when the agency has no Owner, but still tells the others', async () => {
    const ctx = arrange();
    ctx.prisma.user.findMany.mockResolvedValue(PEOPLE.slice(1));
    const out = await ctx.service.sendDue(NOW);
    expect(out).toEqual({ sent: 0 });
    expect(ctx.mail.send).not.toHaveBeenCalled();
    expect(ctx.prisma.subscriptionNotice.deleteMany).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createNotifications).mock.calls[0][1]).toHaveLength(2);
  });

  it('leaves no claim behind when the web origin is not configured', async () => {
    const ctx = arrange();
    ctx.config.getOrThrow.mockImplementation(() => {
      throw new Error('WEB_ORIGIN is missing');
    });
    await expect(ctx.service.sendDue(NOW)).rejects.toThrow(
      'WEB_ORIGIN is missing',
    );
    expect(ctx.prisma.subscriptionNotice.createMany).not.toHaveBeenCalled();
  });

  it('words only a trialing or expired subscription as a trial', async () => {
    const ctx = make();
    ctx.prisma.agencySubscription.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        subRow({ status: 'CANCELLED', currentPeriodEnd: addDays(NOW, -1) }),
        subRow({
          id: 's2',
          status: 'EXPIRED',
          currentPeriodEnd: addDays(NOW, -1),
        }),
      ]);
    await ctx.service.sendDue(NOW);
    const first = vi.mocked(createNotifications).mock.calls[0][1][0].message;
    const second = vi.mocked(createNotifications).mock.calls[1][1][0].message;
    expect(first).toContain('The plan of your agency');
    expect(second).toContain('The trial of your agency');
  });
});
