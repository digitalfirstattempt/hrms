import { Logger } from '@nestjs/common';
import { notificationKindHref } from '@fa/shared';
import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  notificationEmailSubject,
  notificationEmailText,
} from '../common/create-notifications.js';
import {
  NOTIFICATION_EMAIL_TICK_MS,
  NOTIFICATION_REMINDER_BATCH,
  NotificationEmailRunner,
  VENDOR_NOTICE_HREF,
  recipientOf,
} from './notification-email-runner.js';

const RAW = 'connect ECONNREFUSED smtp.example.com:587';

const READ_AT = new Date('2026-12-04T00:00:00.000Z');

const queued = (id: string, archivedAt: Date | null = null) => ({
  id,
  updatedAt: READ_AT,
  kind: 'TASK_ASSIGNED',
  subject: 'A task for you',
  text: 'Deepa gave you a task.',
  cc: [],
  user: { email: 'deepa@example.test', archivedAt },
  vendorUser: null,
});

function setup(rows: unknown[], send: () => Promise<unknown>, setUp = true) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEmail: {
      findMany: vi.fn().mockResolvedValue(rows),
      updateMany,
    },
  } as unknown as PrismaService;
  const mail = {
    isSetUp: () => setUp,
    send: vi.fn(send),
  } as unknown as MailService;
  const config = {
    getOrThrow: () => 'http://localhost:3000/',
  } as unknown as ConfigService;
  return {
    runner: new NotificationEmailRunner(prisma, mail, config),
    updateMany,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('NotificationEmailRunner sending (T-2148, T-2398a)', () => {
  it('settles a refused send as FAILED with the plain sentence and logs the relay reason', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.reject(new MailSendError(RAW)),
    );
    await expect(runner.tick()).resolves.toBe(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: { status: 'FAILED', error: MAIL_SEND_FAILED, sentAt: null },
    });
    const stored = JSON.stringify(updateMany.mock.calls);
    expect(stored).not.toMatch(/smtp\.example\.com|587|ECONNREFUSED/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(RAW));
  });

  it('settles a sent email as SENT with no error', async () => {
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.resolve({ messageId: '<id@x>' }),
    );
    await runner.tick();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'SENT', error: null }),
    });
  });

  it('keeps its own skip sentence for an archived recipient and sends nothing', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const { runner, updateMany } = setup(
      [queued('e1', new Date('2026-11-01T00:00:00Z'))],
      send,
    );
    await runner.tick();
    expect(send).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: {
        status: 'SKIPPED',
        error: 'The person is archived.',
        sentAt: null,
      },
    });
  });

  it('skips every queued email with MAIL_NOT_SET_UP while mail is not set up', async () => {
    const { runner, updateMany } = setup(
      [queued('e1')],
      () => Promise.resolve({}),
      false,
    );
    await runner.tick();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['e1'] }, status: 'PENDING' },
      data: { status: 'SKIPPED', error: MAIL_NOT_SET_UP },
    });
  });

  it('settles nothing and logs only the error name on a non-mail error', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.reject(new TypeError('boom at smtp.example.com')),
    );
    await expect(runner.tick()).resolves.toBe(0);
    expect(updateMany).toHaveBeenCalledTimes(1); // the claim only
    expect(error).toHaveBeenCalledWith(
      'Notification email e1 not settled: TypeError',
    );
  });
});

describe('recipientOf', () => {
  it('sends a staff email to the page of the notice kind', () => {
    expect(
      recipientOf({
        kind: 'TASK_ASSIGNED',
        user: { email: 'deepa@example.test', archivedAt: null },
        vendorUser: null,
      }),
    ).toEqual({
      email: 'deepa@example.test',
      href: notificationKindHref('TASK_ASSIGNED'),
    });
  });

  it('says the recipient no longer exists when neither a staff user nor a vendor login is set', () => {
    expect(
      recipientOf({ kind: 'TASK_ASSIGNED', user: null, vendorUser: null }),
    ).toBe('The recipient no longer exists.');
  });

  it('links a vendor login to the portal notices page and gives each skip its own sentence', () => {
    const vendorUser = (disabledAt: Date | null, archivedAt: Date | null) => ({
      kind: 'TASK_ASSIGNED' as const,
      user: null,
      vendorUser: {
        email: 'vendor@example.test',
        disabledAt,
        vendor: { archivedAt },
      },
    });
    expect(recipientOf(vendorUser(null, null))).toEqual({
      email: 'vendor@example.test',
      href: VENDOR_NOTICE_HREF,
    });
    expect(recipientOf(vendorUser(new Date(), null))).toBe(
      'The vendor login is switched off.',
    );
    expect(recipientOf(vendorUser(null, new Date()))).toBe(
      'The vendor is archived.',
    );
  });
});

describe('NotificationEmailRunner timer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('start runs one tick at once, schedules one interval and ignores a second start', () => {
    vi.useFakeTimers();
    const { runner } = setup([], () => Promise.resolve({}));
    const tick = vi.spyOn(runner, 'tick').mockResolvedValue(0);
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    expect(tick).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      NOTIFICATION_EMAIL_TICK_MS,
    );
    runner.start();
    expect(tick).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(NOTIFICATION_EMAIL_TICK_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('onModuleDestroy clears the interval, stops further ticks and is safe twice', () => {
    vi.useFakeTimers();
    const { runner } = setup([], () => Promise.resolve({}));
    const tick = vi.spyOn(runner, 'tick').mockResolvedValue(0);
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    runner.start();
    runner.onModuleDestroy();
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(NOTIFICATION_EMAIL_TICK_MS * 3);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('onModuleDestroy before start does nothing', () => {
    const { runner } = setup([], () => Promise.resolve({}));
    expect(() => runner.onModuleDestroy()).not.toThrow();
  });
});

describe('NotificationEmailRunner tick guards', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a tick while another is running returns 0 and queries nothing', async () => {
    let release: (v: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const prisma = {
      notificationEventSetting: {
        findMany: vi.fn().mockReturnValue(gate),
      },
      notificationEmail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const runner = new NotificationEmailRunner(
      prisma as unknown as PrismaService,
      { isSetUp: () => true, send: vi.fn() } as unknown as MailService,
      { getOrThrow: () => 'http://localhost:3000' } as unknown as ConfigService,
    );
    const first = runner.tick();
    await expect(runner.tick()).resolves.toBe(0);
    expect(prisma.notificationEventSetting.findMany).toHaveBeenCalledTimes(1);
    release([]);
    await first;
    // The flag is released: the next tick runs again.
    prisma.notificationEventSetting.findMany.mockResolvedValue([]);
    await runner.tick();
    expect(prisma.notificationEventSetting.findMany).toHaveBeenCalledTimes(2);
  });

  it('logs "unknown error" for a non-Error throw, returns 0 and releases the flag', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const prisma = {
      notificationEventSetting: {
        findMany: vi.fn().mockRejectedValueOnce('boom').mockResolvedValue([]),
      },
      notificationEmail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const runner = new NotificationEmailRunner(
      prisma as unknown as PrismaService,
      { isSetUp: () => true, send: vi.fn() } as unknown as MailService,
      { getOrThrow: () => 'http://localhost:3000' } as unknown as ConfigService,
    );
    await expect(runner.tick()).resolves.toBe(0);
    expect(error).toHaveBeenCalledWith(
      'Notification reminders failed: unknown error',
    );
    await expect(runner.tick()).resolves.toBe(0);
    expect(prisma.notificationEventSetting.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('NotificationEmailRunner sending, other branches', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns 0 and touches neither mail nor rows when nothing is queued', async () => {
    const isSetUp = vi.fn(() => true);
    const send = vi.fn();
    const updateMany = vi.fn();
    const prisma = {
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEmail: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany,
      },
    };
    const runner = new NotificationEmailRunner(
      prisma as unknown as PrismaService,
      { isSetUp, send } as unknown as MailService,
      { getOrThrow: () => 'http://localhost:3000' } as unknown as ConfigService,
    );
    await expect(runner.tick()).resolves.toBe(0);
    expect(isSetUp).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(prisma.notificationEmail.findMany.mock.calls[0]![0]).toMatchObject({
      where: { status: 'PENDING' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
  });

  it('returns the updated count when mail is not set up', async () => {
    const { runner, updateMany } = setup(
      [queued('e1'), queued('e2')],
      () => Promise.resolve({}),
      false,
    );
    updateMany.mockResolvedValue({ count: 2 });
    await expect(runner.tick()).resolves.toBe(2);
  });

  it('sends with the CC, the subject and the app link (trailing slash trimmed)', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const row = { ...queued('e1'), cc: ['boss@example.test'] };
    const { runner } = setup([row], send);
    await runner.tick();
    expect(send).toHaveBeenCalledWith({
      to: 'deepa@example.test',
      cc: ['boss@example.test'],
      subject: 'A task for you',
      text: `Deepa gave you a task.\n\nOpen it in the app: http://localhost:3000${notificationKindHref('TASK_ASSIGNED')}`,
    });
  });

  it('sends a vendor row to the portal notices page', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const row = {
      ...queued('e1'),
      user: null,
      vendorUser: {
        email: 'vendor@example.test',
        disabledAt: null,
        vendor: { archivedAt: null },
      },
    };
    const { runner } = setup([row], send);
    await runner.tick();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'vendor@example.test',
        text: expect.stringContaining(
          `http://localhost:3000${VENDOR_NOTICE_HREF}`,
        ),
      }),
    );
  });

  it('a non-mail error from one send leaves that row PENDING and the batch goes on', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('disk'))
      .mockResolvedValueOnce({});
    const { runner, updateMany } = setup([queued('e1'), queued('e2')], send);
    await expect(runner.tick()).resolves.toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(updateMany).not.toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: expect.anything(),
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e2', status: 'PENDING' },
      data: expect.objectContaining({ status: 'SENT' }),
    });
  });

  it('claims each row with a guarded update on the updatedAt it read before sending', async () => {
    const order: string[] = [];
    const { runner, updateMany } = setup([queued('e1')], () => {
      order.push('send');
      return Promise.resolve({});
    });
    updateMany.mockImplementation(() => {
      order.push('update');
      return Promise.resolve({ count: 1 });
    });
    await runner.tick();
    expect(updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'e1', status: 'PENDING', updatedAt: READ_AT },
      data: { updatedAt: expect.any(Date) },
    });
    expect(order).toEqual(['update', 'send', 'update']);
  });

  it('sends nothing for a row another instance claimed first, and does not count it', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const { runner, updateMany } = setup([queued('e1'), queued('e2')], send);
    updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValue({ count: 1 });
    await expect(runner.tick()).resolves.toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: expect.anything(),
    });
  });

  it('settles an unsendable row as SKIPPED only after claiming it', async () => {
    const { runner, updateMany } = setup([queued('e1', new Date())], vi.fn());
    await expect(runner.tick()).resolves.toBe(1);
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it('settles a row with neither staff nor vendor as SKIPPED with its own sentence', async () => {
    const send = vi.fn();
    const row = { ...queued('e1'), user: null };
    const { runner, updateMany } = setup([row], send);
    await runner.tick();
    expect(send).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: {
        status: 'SKIPPED',
        error: 'The recipient no longer exists.',
        sentAt: null,
      },
    });
  });
});

describe('NotificationEmailRunner reminders (T-2148, T-2200)', () => {
  const UPDATED = new Date('2026-12-01T00:00:00.000Z');
  const NOW = new Date('2026-12-04T00:00:00.000Z');
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const rule = (over: Record<string, unknown> = {}) => ({
    agencyId: AGENCY,
    kind: 'TASK_ASSIGNED',
    ccEmails: [] as string[],
    reminderAfterHours: 24,
    updatedAt: UPDATED,
    ...over,
  });

  function reminders(opts: {
    rules?: unknown[];
    due?: unknown[];
    claimed?: { id: string }[];
    vendorDue?: unknown[];
    vendorClaimed?: { id: string }[];
  }) {
    const tx = {
      notification: {
        updateManyAndReturn: vi.fn().mockResolvedValue(opts.claimed ?? []),
      },
      vendorNotification: {
        updateManyAndReturn: vi
          .fn()
          .mockResolvedValue(opts.vendorClaimed ?? []),
      },
      notificationEmail: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      notificationEventSetting: {
        findMany: vi.fn().mockResolvedValue(opts.rules ?? [rule()]),
      },
      notification: { findMany: vi.fn().mockResolvedValue(opts.due ?? []) },
      vendorNotification: {
        findMany: vi.fn().mockResolvedValue(opts.vendorDue ?? []),
      },
      notificationEmail: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const runner = new NotificationEmailRunner(
      prisma as unknown as PrismaService,
      { isSetUp: () => true, send: vi.fn() } as unknown as MailService,
      { getOrThrow: () => 'http://localhost:3000' } as unknown as ConfigService,
    );
    return { runner, prisma, tx };
  }

  it('reads only rules with in-app and email on and a reminder set', async () => {
    const { runner, prisma } = reminders({});
    await runner.tick(NOW);
    expect(
      prisma.notificationEventSetting.findMany.mock.calls[0]![0].where,
    ).toEqual({
      reminderAfterHours: { not: null },
      inApp: true,
      email: true,
    });
  });

  it('asks for unread, shown, unreminded notices created between the rule save and now minus the hours', async () => {
    const { runner, prisma } = reminders({});
    await runner.tick(NOW);
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: {
        kind: 'TASK_ASSIGNED',
        readAt: null,
        hidden: false,
        remindedAt: null,
        createdAt: { gte: UPDATED, lte: new Date('2026-12-03T00:00:00.000Z') },
        user: { agencyId: AGENCY, archivedAt: null },
      },
      select: { id: true, userId: true, message: true },
      orderBy: { createdAt: 'asc' },
      take: NOTIFICATION_REMINDER_BATCH,
    });
  });

  it('treats a rule with null hours as zero hours (upper bound is now)', async () => {
    const { runner, prisma } = reminders({
      rules: [rule({ reminderAfterHours: null })],
    });
    await runner.tick(NOW);
    expect(
      prisma.notification.findMany.mock.calls[0]![0].where.createdAt.lte,
    ).toEqual(NOW);
  });

  it('skips the claim transaction when no staff notice is due and goes on to the next rule', async () => {
    const { runner, prisma } = reminders({
      rules: [rule(), rule({ kind: 'LEAVE_DECIDED' })],
    });
    await runner.tick(NOW);
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claims the due notices and mails only the ones this run claimed', async () => {
    const { runner, prisma, tx } = reminders({
      rules: [rule({ ccEmails: ['boss@example.test'] })],
      due: [
        { id: 'a', userId: 'u1', message: 'Pay Rs 5,000 now' },
        { id: 'b', userId: 'u2', message: 'Other' },
      ],
      claimed: [{ id: 'a' }],
    });
    await runner.tick(NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.notification.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, remindedAt: null },
      data: { remindedAt: NOW },
      select: { id: true },
    });
    expect(tx.notificationEmail.createMany).toHaveBeenCalledWith({
      data: [
        {
          agencyId: AGENCY,
          userId: 'u1',
          kind: 'TASK_ASSIGNED',
          notificationId: 'a',
          reminder: true,
          subject: notificationEmailSubject('TASK_ASSIGNED', true),
          text: notificationEmailText('Pay Rs 5,000 now', [
            'boss@example.test',
          ]),
          cc: ['boss@example.test'],
        },
      ],
    });
  });

  it('writes no email row when another run claimed every due notice', async () => {
    const { runner, tx } = reminders({
      due: [{ id: 'a', userId: 'u1', message: 'x' }],
      claimed: [],
    });
    await runner.tick(NOW);
    expect(tx.notificationEmail.createMany).toHaveBeenCalledWith({ data: [] });
  });

  it('returns before any transaction when no vendor notice is due', async () => {
    const { runner, prisma } = reminders({});
    await runner.tick(NOW);
    expect(prisma.vendorNotification.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('asks for the vendor notices of the rule agency, not archived vendors, with the same window', async () => {
    const { runner, prisma } = reminders({});
    await runner.tick(NOW);
    const arg = prisma.vendorNotification.findMany.mock.calls[0]![0];
    expect(arg.where).toEqual({
      kind: 'TASK_ASSIGNED',
      readAt: null,
      hidden: false,
      remindedAt: null,
      createdAt: { gte: UPDATED, lte: new Date('2026-12-03T00:00:00.000Z') },
      vendor: { agencyId: AGENCY, archivedAt: null },
    });
    expect(arg.take).toBe(NOTIFICATION_REMINDER_BATCH);
    expect(arg.select.vendor.select.logins.where).toEqual({
      isMain: true,
      disabledAt: null,
    });
  });

  it('mails a vendor reminder to the main login with the notice text and no CC, even when the rule has one', async () => {
    const { runner, tx } = reminders({
      rules: [rule({ ccEmails: ['boss@example.test'] })],
      vendorDue: [
        {
          id: 'v1',
          message: 'Your payout is due',
          vendor: { logins: [{ id: 'L1' }] },
        },
      ],
      vendorClaimed: [{ id: 'v1' }],
    });
    await runner.tick(NOW);
    expect(tx.vendorNotification.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: ['v1'] }, remindedAt: null },
      data: { remindedAt: NOW },
      select: { id: true },
    });
    expect(tx.notificationEmail.createMany).toHaveBeenCalledWith({
      data: [
        {
          agencyId: AGENCY,
          vendorUserId: 'L1',
          kind: 'TASK_ASSIGNED',
          notificationId: 'v1',
          reminder: true,
          subject: notificationEmailSubject('TASK_ASSIGNED', true),
          text: 'Your payout is due',
          cc: [],
        },
      ],
    });
  });

  it('writes no vendor email row when the vendor has no enabled main login, or the notice was claimed elsewhere', async () => {
    const { runner, tx } = reminders({
      vendorDue: [
        { id: 'v1', message: 'x', vendor: { logins: [] } },
        { id: 'v2', message: 'y', vendor: { logins: [{ id: 'L2' }] } },
      ],
      vendorClaimed: [{ id: 'v1' }],
    });
    await runner.tick(NOW);
    expect(tx.vendorNotification.updateManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.notificationEmail.createMany).not.toHaveBeenCalled();
  });

  it('one rule failing does not skip the next rule', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { runner, prisma } = reminders({
      rules: [rule({ kind: 'TASK_ASSIGNED' }), rule({ kind: 'TASK_DUE' })],
    });
    prisma.vendorNotification.findMany
      .mockRejectedValueOnce(new RangeError('x'))
      .mockResolvedValue([]);
    await runner.tick(NOW);
    expect(prisma.vendorNotification.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'Notification reminders for TASK_ASSIGNED failed: RangeError',
    );
  });

  it('still sends queued emails when the reminder rules cannot be read', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { runner, prisma } = reminders({});
    prisma.notificationEventSetting.findMany.mockRejectedValue(
      new TypeError('db'),
    );
    await expect(runner.tick(NOW)).resolves.toBe(0);
    expect(prisma.notificationEmail.findMany).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'Notification reminders failed: TypeError',
    );
  });
});
