import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListNotificationEmailsQuery } from './dto/notification-email-log.dto.js';
import {
  CC_EMAILS_MESSAGE,
  NotificationEventsService,
  newCcEmailsValid,
} from './notification-events.service.js';

const caller = { id: 'u1', role: 'BOSS' as const, agencyId: 'agency-1' };

function setup(rows: unknown[] = []) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(rows.length);
  const prisma = {
    notificationEmail: { findMany, count },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  } as unknown as PrismaService;
  const service = new NotificationEventsService(
    prisma,
    {} as unknown as MailService,
  );
  return { service, findMany, count };
}

const query = (
  over: Partial<ListNotificationEmailsQuery> = {},
): ListNotificationEmailsQuery =>
  ({ page: 1, pageSize: 20, ...over }) as ListNotificationEmailsQuery;

describe('NotificationEventsService.emails (T-2168)', () => {
  it("binds the log to the caller's agency and pages it", async () => {
    const { service, findMany, count } = setup();
    await service.emails(caller, query({ page: 3, pageSize: 10 }));
    const args = findMany.mock.calls[0][0] as {
      where: { AND: object[] };
      skip: number;
      take: number;
    };
    expect(args.where.AND[0]).toEqual({ agencyId: 'agency-1' });
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
    expect(count.mock.calls[0][0]).toEqual({ where: args.where });
  });

  it('filters by kind, status and India days, both inclusive', async () => {
    const { service, findMany } = setup();
    await service.emails(
      caller,
      query({
        kind: 'TASK_ASSIGNED',
        status: 'FAILED',
        from: '2026-11-01',
        to: '2026-11-02',
      }),
    );
    const { where } = findMany.mock.calls[0][0] as {
      where: { AND: object[] };
    };
    expect(where.AND).toEqual([
      { agencyId: 'agency-1' },
      { kind: 'TASK_ASSIGNED' },
      { status: 'FAILED' },
      { createdAt: { gte: new Date('2026-10-31T18:30:00.000Z') } },
      { createdAt: { lt: new Date('2026-11-02T18:30:00.000Z') } },
    ]);
  });

  it('refuses a day that does not exist or a to before the from', async () => {
    const { service, findMany } = setup();
    await expect(
      service.emails(caller, query({ from: '2026-02-31' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.emails(caller, query({ from: '2026-11-05', to: '2026-11-04' })),
    ).rejects.toThrow('The to date is before the from date.');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('names a staff or vendor recipient and never returns the text', async () => {
    const at = new Date('2026-11-20T05:00:00.000Z');
    const base = {
      kind: 'TASK_ASSIGNED',
      reminder: false,
      subject: 'A task for you',
      cc: ['desk@example.test'],
      status: 'SENT',
      error: null,
      createdAt: at,
      sentAt: at,
    };
    const { service } = setup([
      {
        ...base,
        id: 'e1',
        user: { name: 'Deepa', email: 'deepa@example.test' },
        vendorUser: null,
      },
      {
        ...base,
        id: 'e2',
        cc: [],
        user: null,
        vendorUser: {
          email: 'vendor@example.test',
          name: null,
          vendor: { name: 'Deepa Staffing' },
        },
      },
    ]);
    const page = await service.emails(caller, query());
    expect(page.items[0]).toMatchObject({
      recipientName: 'Deepa',
      recipientEmail: 'deepa@example.test',
      toVendor: false,
      ccCount: 1,
      sentAt: at.toISOString(),
    });
    expect(page.items[1]).toMatchObject({
      recipientName: 'Deepa Staffing',
      recipientEmail: 'vendor@example.test',
      toVendor: true,
      ccCount: 0,
    });
    expect(page.items[0]).not.toHaveProperty('text');
  });

  it('shows an old FAILED row’s raw relay reason as the plain sentence, keeps SKIPPED reasons and null (T-2398a)', async () => {
    const at = new Date('2026-11-20T05:00:00.000Z');
    const base = {
      kind: 'TASK_ASSIGNED',
      reminder: false,
      subject: 'A task for you',
      cc: [],
      createdAt: at,
      sentAt: null,
      user: { name: 'Deepa', email: 'deepa@example.test' },
      vendorUser: null,
    };
    const { service } = setup([
      {
        ...base,
        id: 'e1',
        status: 'FAILED',
        error: 'Invalid login: 535 smtp.example.com:587 auth failed',
      },
      { ...base, id: 'e2', status: 'SKIPPED', error: MAIL_NOT_SET_UP },
      { ...base, id: 'e3', status: 'SENT', error: null, sentAt: at },
    ]);
    const page = await service.emails(caller, query());
    expect(page.items.map((i) => i.error)).toEqual([
      MAIL_SEND_FAILED,
      MAIL_NOT_SET_UP,
      null,
    ]);
    expect(JSON.stringify(page)).not.toMatch(/smtp\.example\.com|587|535/);
  });
});

describe('NotificationEventsService.list (T-2343, D-22343)', () => {
  it('shows email on for a popup kind with no row, off for any other, and a stored row wins', async () => {
    const stored = {
      kind: 'INCENTIVE_OVERDUE',
      inApp: true,
      email: false,
      recipientRoles: [],
      recipientUserIds: [],
      ccEmails: [],
      reminderAfterHours: null,
    };
    const prisma = {
      notificationEventSetting: {
        findMany: vi.fn().mockResolvedValue([stored]),
      },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    const service = new NotificationEventsService(prisma, {
      isSetUp: () => true,
    } as unknown as MailService);
    const { items } = await service.list(caller);
    const email = (kind: string) => items.find((i) => i.kind === kind)?.email;
    expect(email('INCENTIVE_DUE')).toBe(true);
    expect(email('VENDOR_PORTAL_PAYOUT_PAID')).toBe(true);
    expect(email('TASK_ASSIGNED')).toBe(false);
    expect(email('INCENTIVE_OVERDUE')).toBe(false);
  });
});

describe('NotificationEventsService.set CC addresses (T-2441a, D-22441a)', () => {
  const body = (ccEmails: string[]) => ({
    inApp: true,
    email: true,
    recipientRoles: [],
    recipientUserIds: [],
    ccEmails,
    reminderAfterHours: null,
  });

  function setSetup(storedCc: string[] | null) {
    const findUnique = vi
      .fn()
      .mockResolvedValue(storedCc === null ? null : { ccEmails: storedCc });
    const upsert = vi.fn((args: { update: Record<string, unknown> }) =>
      Promise.resolve({ kind: 'TASK_ASSIGNED', ...args.update }),
    );
    const prisma = {
      notificationEventSetting: { findUnique, upsert },
      platformNotificationEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    const service = new NotificationEventsService(
      prisma,
      {} as unknown as MailService,
    );
    return { service, findUnique, upsert };
  }

  it('keeps a stored address the shared rule refuses and saves', async () => {
    const { service, findUnique, upsert } = setSetup(['dëepa@example.test']);
    const rule = await service.set(
      caller,
      'TASK_ASSIGNED',
      body(['dëepa@example.test', 'deepa@example.test']),
    );
    expect(findUnique).toHaveBeenCalledWith({
      where: { agencyId_kind: { agencyId: 'agency-1', kind: 'TASK_ASSIGNED' } },
      select: { ccEmails: true },
    });
    expect(upsert.mock.calls[0][0].update.ccEmails).toEqual([
      'dëepa@example.test',
      'deepa@example.test',
    ]);
    expect(rule.ccEmails).toEqual(['dëepa@example.test', 'deepa@example.test']);
  });

  it('refuses a new address the shared rule refuses, with no write', async () => {
    const { service, upsert } = setSetup(['deepa@example.test']);
    await expect(
      service.set(caller, 'TASK_ASSIGNED', body(['ops@new_domain.test'])),
    ).rejects.toThrow(new BadRequestException(CC_EMAILS_MESSAGE));
    expect(upsert).not.toHaveBeenCalled();
  });

  it('checks every address when the kind has no stored rule', async () => {
    const { service, upsert } = setSetup(null);
    await expect(
      service.set(caller, 'TASK_ASSIGNED', body(['deepa@example'])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('reads nothing stored for an empty list', async () => {
    const { service, findUnique, upsert } = setSetup(null);
    await service.set(caller, 'TASK_ASSIGNED', body([]));
    expect(findUnique).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledOnce();
  });
});

describe('newCcEmailsValid (T-2441a)', () => {
  it('passes stored and valid new addresses, refuses a bad new one', () => {
    expect(newCcEmailsValid([], [])).toBe(true);
    expect(newCcEmailsValid(['a@b_c.test'], ['a@b_c.test'])).toBe(true);
    expect(newCcEmailsValid(['deepa@example.test'], [])).toBe(true);
    expect(newCcEmailsValid(['a@b_c.test'], [])).toBe(false);
    expect(newCcEmailsValid(['deepa@example.test', 'x@y'], ['x@z'])).toBe(
      false,
    );
  });
});
