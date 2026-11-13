import type { ConfigService } from '@nestjs/config';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_ACCESS_LENGTHS } from './access-rules.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import {
  expiringKind,
  SubscriptionNoticesService,
  subscriptionNoticeKey,
  subscriptionNoticeMessage,
} from './subscription-notices.service.js';

const DAY = 86_400_000;
const NOW = new Date('2026-11-13T06:00:00Z');

describe('expiringKind', () => {
  it('is the day notice inside one day, the week notice inside a week, none otherwise', () => {
    expect(expiringKind(0)).toBeNull();
    expect(expiringKind(-5)).toBeNull();
    expect(expiringKind(DAY / 2)).toBe('EXPIRING_1');
    expect(expiringKind(DAY)).toBe('EXPIRING_1');
    expect(expiringKind(3 * DAY)).toBe('EXPIRING_7');
    expect(expiringKind(7 * DAY)).toBe('EXPIRING_7');
    expect(expiringKind(7 * DAY + 1)).toBeNull();
  });
});

describe('subscriptionNoticeMessage and key', () => {
  const end = new Date('2026-11-20T00:00:00Z');

  it('tells an Owner what to do and a Manager to ask the Owner', () => {
    expect(subscriptionNoticeMessage('EXPIRING_7', true, end, true)).toBe(
      'The trial of your agency ends in a week, on 20 Nov 2026. Choose a plan so the workspace stays fully available.',
    );
    expect(subscriptionNoticeMessage('EXPIRING_1', false, end, false)).toBe(
      'The plan of your agency ends tomorrow, on 20 Nov 2026. Ask the Owner to choose a plan.',
    );
  });

  it('words a lapse for both readers', () => {
    expect(subscriptionNoticeMessage('LAPSED', false, end, true)).toContain(
      'ended on 20 Nov 2026. Choose a plan to keep the workspace open.',
    );
    expect(subscriptionNoticeMessage('LAPSED', true, end, false)).toContain(
      'Ask the Owner to choose a plan.',
    );
  });

  it('makes a new key for a new period end so the next period is told again', () => {
    const a = subscriptionNoticeKey('LAPSED', end);
    const b = subscriptionNoticeKey('LAPSED', new Date('2026-12-20T00:00:00Z'));
    expect(a).not.toBe(b);
    expect(a).toBe('subscription:LAPSED:2026-11-20T00:00:00.000Z');
  });
});

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    agencyId: 'agency-1',
    status: 'TRIALING',
    currentPeriodEnd: new Date('2026-11-14T00:00:00Z'),
    agency: { name: 'Deepa Staffing' },
    ...over,
  };
}

const OWNER = {
  id: 'o1',
  role: 'BOSS',
  name: 'Deepa',
  email: 'deepa@example.com',
};
const MANAGER = {
  id: 'm1',
  role: 'MANAGER',
  name: 'Meera',
  email: 'm@example.com',
};

function setup() {
  const db = {
    agencySubscription: { findMany: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([OWNER, MANAGER]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    subscriptionNotice: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn(),
    },
  };
  db.agencySubscription.findMany
    .mockResolvedValueOnce([row()])
    .mockResolvedValueOnce([]);
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('https://app.example.com'),
  };
  const settings = {
    lengths: vi.fn().mockResolvedValue(DEFAULT_ACCESS_LENGTHS),
  };
  const service = new SubscriptionNoticesService(
    db as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    settings as unknown as PlatformAccessSettingsService,
  );
  return { db, mail, service };
}

describe('SubscriptionNoticesService.sendDue', () => {
  it('rings the bell for Owner and Manager but mails only the Owner, once', async () => {
    const { db, mail, service } = setup();
    await expect(service.sendDue(NOW)).resolves.toEqual({ sent: 1 });
    const notes = (
      db.notification.createMany.mock.calls[0]![0] as {
        data: { userId: string; kind: string }[];
      }
    ).data;
    expect(notes).toEqual([
      expect.objectContaining({ userId: 'o1', kind: 'SUBSCRIPTION_EXPIRY' }),
      expect.objectContaining({
        userId: 'm1',
        kind: 'SUBSCRIPTION_EXPIRY_INFO',
      }),
    ]);
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'deepa@example.com' }),
    );
  });

  it('sends nothing more when the notice row already exists (another run sent it)', async () => {
    const { db, mail, service } = setup();
    db.subscriptionNotice.createMany.mockResolvedValue({ count: 0 });
    await expect(service.sendDue(NOW)).resolves.toEqual({ sent: 0 });
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('takes the claim back when no Owner could be mailed, so the next tick retries', async () => {
    const { db, mail, service } = setup();
    mail.send.mockRejectedValue(new Error('smtp down'));
    await expect(service.sendDue(NOW)).resolves.toEqual({ sent: 0 });
    expect(db.subscriptionNotice.deleteMany).toHaveBeenCalledWith({
      where: {
        subscriptionId: 'sub-1',
        kind: 'EXPIRING_1',
        periodEnd: new Date('2026-11-14T00:00:00Z'),
      },
    });
  });

  it('skips a subscription whose period is outside both notice windows', async () => {
    const { db, mail, service } = setup();
    db.agencySubscription.findMany.mockReset();
    db.agencySubscription.findMany
      .mockResolvedValueOnce([
        row({ currentPeriodEnd: new Date('2026-12-30T00:00:00Z') }),
      ])
      .mockResolvedValueOnce([]);
    await expect(service.sendDue(NOW)).resolves.toEqual({ sent: 0 });
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('tells a lapsed agency once with the grace length, treating an expired trial as a trial', async () => {
    const { db, mail, service } = setup();
    db.agencySubscription.findMany.mockReset();
    db.agencySubscription.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        row({
          status: 'EXPIRED',
          currentPeriodEnd: new Date('2026-11-10T00:00:00Z'),
        }),
      ]);
    await expect(service.sendDue(NOW)).resolves.toEqual({ sent: 1 });
    const message = mail.send.mock.calls[0]![0] as { text: string };
    expect(message.text).toContain(String(DEFAULT_ACCESS_LENGTHS.graceDays));
    expect(
      (
        db.notification.createMany.mock.calls[0]![0] as {
          data: { message: string }[];
        }
      ).data[0]!.message,
    ).toContain('trial');
  });

  it('queries only non-platform agencies in the notice window', async () => {
    const { db, service } = setup();
    await service.sendDue(NOW);
    const where = (
      db.agencySubscription.findMany.mock.calls[0]![0] as {
        where: {
          agencyId: { not: string };
          currentPeriodEnd: { gt: Date; lte: Date };
        };
      }
    ).where;
    expect(where.agencyId.not).toBeDefined();
    expect(where.currentPeriodEnd.gt).toEqual(NOW);
    expect(where.currentPeriodEnd.lte.getTime()).toBe(NOW.getTime() + 7 * DAY);
  });
});
