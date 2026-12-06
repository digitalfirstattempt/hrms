import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_KINDS,
  isClientFinanceNotificationKind,
  isFinanceNotificationKind,
  isPopupNotificationKind,
  isRequiredNotificationKind,
  type NotificationKind,
  type Role,
} from '@fa/shared';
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

const AGENCY = 'agency-1';
const REQUIRED = NOTIFICATION_KINDS.find((k) => isRequiredNotificationKind(k))!;
const OPTIONAL = NOTIFICATION_KINDS.find(
  (k) => !isRequiredNotificationKind(k) && !isFinanceNotificationKind(k),
)!;
const PAY_KIND = NOTIFICATION_KINDS.find(
  (k) => isFinanceNotificationKind(k) && !isClientFinanceNotificationKind(k),
)!;
const CLIENT_KIND = NOTIFICATION_KINDS.find((k) =>
  isClientFinanceNotificationKind(k),
)!;

const dto = (over: Record<string, unknown> = {}) => ({
  inApp: true,
  email: true,
  recipientRoles: [] as Role[],
  recipientUserIds: [] as string[],
  ccEmails: [] as string[],
  reminderAfterHours: null as number | null,
  ...over,
});

function setupSet(people: { id: string; name: string; role: Role }[] = []) {
  const findUnique = vi.fn().mockResolvedValue(null);
  const upsert = vi.fn((args: { update: Record<string, unknown> }) =>
    Promise.resolve({ kind: OPTIONAL, ...args.update }),
  );
  const userFindMany = vi.fn().mockResolvedValue(people);
  const platformFindFirst = vi.fn().mockResolvedValue(null);
  const prisma = {
    notificationEventSetting: { findUnique, upsert },
    platformNotificationEvent: { findFirst: platformFindFirst },
    user: { findMany: userFindMany },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  } as unknown as PrismaService;
  const service = new NotificationEventsService(
    prisma,
    {} as unknown as MailService,
  );
  return { service, findUnique, upsert, userFindMany, platformFindFirst };
}

describe('NotificationEventsService.set rules', () => {
  it('turning in-app off for a required kind is a 400 and nothing is read or written', async () => {
    const { service, upsert, platformFindFirst, userFindMany } = setupSet();
    const err = await service
      .set(caller, REQUIRED, dto({ inApp: false, email: false }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(
      'This notification is required, so its in-app notice stays on.',
    );
    expect(upsert).not.toHaveBeenCalled();
    expect(platformFindFirst).not.toHaveBeenCalled();
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('lets an optional kind turn in-app off', async () => {
    const { service, upsert } = setupSet();
    await service.set(caller, OPTIONAL, dto({ inApp: false, email: false }));
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['email off', { inApp: true, email: false }],
    ['in-app off', { inApp: false, email: true }],
    ['both off', { inApp: false, email: false }],
  ])('a reminder needs both switches on: %s is a 400', async (_n, over) => {
    const { service, upsert } = setupSet();
    const err = await service
      .set(caller, OPTIONAL, dto({ ...over, reminderAfterHours: 24 }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toContain('A reminder emails an unread');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('accepts a reminder with both on, and no reminder with both off', async () => {
    const { service, upsert } = setupSet();
    await service.set(caller, OPTIONAL, dto({ reminderAfterHours: 24 }));
    expect(upsert.mock.calls[0]![0].update.reminderAfterHours).toBe(24);
    await service.set(
      caller,
      OPTIONAL,
      dto({ inApp: false, email: false, reminderAfterHours: null }),
    );
    expect(upsert.mock.calls[1]![0].update.reminderAfterHours).toBeNull();
  });

  it('refuses a recipient who is archived, in another agency or unknown, and asks inside the agency', async () => {
    const { service, upsert, userFindMany } = setupSet([]);
    const err = await service
      .set(caller, OPTIONAL, dto({ recipientUserIds: ['p1', 'p2'] }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(
      'Choose active people of your agency as recipients.',
    );
    expect(userFindMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { agencyId: AGENCY },
          { id: { in: ['p1', 'p2'] }, archivedAt: null },
        ],
      },
      select: { id: true, name: true, role: true },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not query people when no recipient person is named', async () => {
    const { service, userFindMany } = setupSet();
    await service.set(caller, OPTIONAL, dto());
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('refuses a recipient role not allowed for a pay kind with the finance sentence', async () => {
    const { service, upsert } = setupSet();
    const err = await service
      .set(caller, PAY_KIND, dto({ recipientRoles: ['MANAGER'] }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(
      'This notice is about finance or pay, so only Owners and Accounts can get a copy.',
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('uses the Managers sentence for a client billing kind', async () => {
    const { service } = setupSet();
    await expect(
      service.set(caller, CLIENT_KIND, dto({ recipientRoles: ['RECRUITER'] })),
    ).rejects.toThrow(
      "This notice is about a client's billing, so only Owners, Accounts and Managers (for their own clients) can get a copy.",
    );
  });

  it('lets a Manager role take a client billing kind, and Owner and Accounts take a pay kind', async () => {
    const a = setupSet();
    await a.service.set(
      caller,
      CLIENT_KIND,
      dto({ recipientRoles: ['MANAGER'] }),
    );
    expect(a.upsert).toHaveBeenCalledTimes(1);
    const b = setupSet();
    await b.service.set(
      caller,
      PAY_KIND,
      dto({ recipientRoles: ['BOSS', 'ACCOUNTS'] }),
    );
    expect(b.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a person whose role may not get the kind even when the role list is clean', async () => {
    const { service, upsert } = setupSet([
      { id: 'p1', name: 'Deepa', role: 'RECRUITER' },
    ]);
    await expect(
      service.set(caller, PAY_KIND, dto({ recipientUserIds: ['p1'] })),
    ).rejects.toThrow('only Owners and Accounts can get a copy');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('upserts on the caller agency, stamps the editor and reports the platform switch', async () => {
    const { service, upsert, platformFindFirst } = setupSet([
      { id: 'p1', name: 'Deepa', role: 'MANAGER' },
    ]);
    platformFindFirst.mockResolvedValue({ kind: OPTIONAL });
    const body = dto({
      recipientRoles: ['TL'],
      recipientUserIds: ['p1'],
      ccEmails: [],
      reminderAfterHours: 48,
    });
    const res = await service.set(caller, OPTIONAL, body);
    const data = {
      inApp: true,
      email: true,
      recipientRoles: ['TL'],
      recipientUserIds: ['p1'],
      ccEmails: [],
      reminderAfterHours: 48,
      updatedById: 'u1',
    };
    expect(upsert).toHaveBeenCalledWith({
      where: { agencyId_kind: { agencyId: AGENCY, kind: OPTIONAL } },
      create: { agencyId: AGENCY, kind: OPTIONAL, ...data },
      update: data,
      select: expect.any(Object),
    });
    expect(platformFindFirst).toHaveBeenCalledWith({
      where: { kind: OPTIONAL, enabled: false },
      select: { kind: true },
    });
    expect(res.platformEnabled).toBe(false);
    expect(res.recipients).toEqual([
      { id: 'p1', name: 'Deepa', role: 'MANAGER' },
    ]);
  });

  it('reports the platform switch as on when no switched-off row exists', async () => {
    const { service } = setupSet();
    const res = await service.set(caller, OPTIONAL, dto());
    expect(res.platformEnabled).toBe(true);
  });
});

describe('NotificationEventsService.list details', () => {
  function listSetup(
    rules: Record<string, unknown>[],
    off: { kind: NotificationKind }[],
    users: { id: string; name: string; role: Role }[] = [],
  ) {
    const userFindMany = vi.fn().mockResolvedValue(users);
    const settingFindMany = vi.fn().mockResolvedValue(rules);
    const prisma = {
      notificationEventSetting: { findMany: settingFindMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue(off) },
      user: { findMany: userFindMany },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    const service = new NotificationEventsService(prisma, {
      isSetUp: () => false,
    } as unknown as MailService);
    return { service, userFindMany, settingFindMany };
  }

  it('lists every kind with the default rule for kinds never saved', async () => {
    const { service, settingFindMany, userFindMany } = listSetup([], []);
    const res = await service.list(caller);
    expect(settingFindMany.mock.calls[0]![0].where).toEqual({
      agencyId: AGENCY,
    });
    expect(res.items.map((i) => i.kind)).toEqual([...NOTIFICATION_KINDS]);
    for (const item of res.items) {
      expect(item).toMatchObject({
        inApp: true,
        recipientRoles: [],
        recipients: [],
        ccEmails: [],
        reminderAfterHours: null,
        platformEnabled: true,
        email: isPopupNotificationKind(item.kind),
      });
    }
    expect(res.emailSetUp).toBe(false);
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('flags only the kind the platform switched off', async () => {
    const { service } = listSetup([], [{ kind: OPTIONAL }]);
    const res = await service.list(caller);
    expect(
      res.items.filter((i) => !i.platformEnabled).map((i) => i.kind),
    ).toEqual([OPTIONAL]);
  });

  it('omits an archived recipient from the response and queries people inside the agency', async () => {
    const stored = {
      kind: OPTIONAL,
      inApp: true,
      email: true,
      recipientRoles: [],
      recipientUserIds: ['u-archived', 'u-live'],
      ccEmails: [],
      reminderAfterHours: null,
    };
    const { service, userFindMany } = listSetup(
      [stored],
      [],
      [{ id: 'u-live', name: 'Deepa', role: 'MANAGER' }],
    );
    const res = await service.list(caller);
    expect(res.items.find((i) => i.kind === OPTIONAL)!.recipients).toEqual([
      { id: 'u-live', name: 'Deepa', role: 'MANAGER' },
    ]);
    expect(userFindMany.mock.calls[0]![0].where).toEqual({
      AND: [
        { agencyId: AGENCY },
        { id: { in: ['u-archived', 'u-live'] }, archivedAt: null },
      ],
    });
  });
});

describe('NotificationEventsService.emails filters', () => {
  it('treats one day as a single India day (from = to)', async () => {
    const { service, findMany } = setup();
    await service.emails(
      caller,
      query({ from: '2026-12-05', to: '2026-12-05' }),
    );
    const { where } = findMany.mock.calls[0][0] as { where: { AND: object[] } };
    expect(where.AND).toEqual([
      { agencyId: AGENCY },
      { createdAt: { gte: new Date('2026-12-04T18:30:00.000Z') } },
      { createdAt: { lt: new Date('2026-12-05T18:30:00.000Z') } },
    ]);
  });

  it('rolls the to day over a month and year end', async () => {
    const { service, findMany } = setup();
    await service.emails(
      caller,
      query({ from: '2026-12-01', to: '2026-12-31' }),
    );
    const { where } = findMany.mock.calls[0][0] as { where: { AND: object[] } };
    expect(where.AND[1]).toEqual({
      createdAt: { gte: new Date('2026-11-30T18:30:00.000Z') },
    });
    expect(where.AND[2]).toEqual({
      createdAt: { lt: new Date('2026-12-31T18:30:00.000Z') },
    });
  });

  it('refuses an impossible from or to day with its own sentence and no query', async () => {
    const { service, findMany } = setup();
    await expect(
      service.emails(caller, query({ from: '2026-02-30' })),
    ).rejects.toThrow('Enter a real from date.');
    await expect(
      service.emails(caller, query({ to: '2026-13-01' })),
    ).rejects.toThrow('Enter a real to date.');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('refuses a to before the from by one day and accepts equal days', async () => {
    const { service } = setup();
    await expect(
      service.emails(caller, query({ from: '2026-12-05', to: '2026-12-04' })),
    ).rejects.toThrow('The to date is before the from date.');
    await expect(
      service.emails(caller, query({ from: '2026-12-05', to: '2026-12-05' })),
    ).resolves.toBeDefined();
  });

  it('searches subject, staff and vendor names and emails, AND-ed with kind and status', async () => {
    const { service, findMany, count } = setup();
    await service.emails(
      caller,
      query({ q: 'Deepa', kind: 'TASK_ASSIGNED', status: 'FAILED' }),
    );
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    const args = findMany.mock.calls[0][0] as { where: { AND: object[] } };
    expect(args.where.AND).toEqual([
      { agencyId: AGENCY },
      { kind: 'TASK_ASSIGNED' },
      { status: 'FAILED' },
      {
        OR: [
          { subject: contains },
          { user: { email: contains } },
          { user: { name: contains } },
          { vendorUser: { email: contains } },
          { vendorUser: { vendor: { name: contains } } },
        ],
      },
    ]);
    expect(count.mock.calls[0][0]).toEqual({ where: args.where });
  });

  it('with no filters returns only the agency rows, newest first, and a page past the end is empty', async () => {
    const { service, findMany, count } = setup();
    count.mockResolvedValue(4);
    const page = await service.emails(caller, query({ page: 9, pageSize: 20 }));
    const args = findMany.mock.calls[0][0] as {
      where: { AND: object[] };
      orderBy: object;
      skip: number;
      take: number;
    };
    expect(args.where).toEqual({ AND: [{ agencyId: AGENCY }] });
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args.skip).toBe(160);
    expect(args.take).toBe(20);
    expect(page).toMatchObject({ items: [], total: 4, page: 9, pageSize: 20 });
  });

  it('gives empty recipient fields for a row with neither staff nor vendor', async () => {
    const at = new Date('2026-12-05T05:00:00.000Z');
    const { service } = setup([
      {
        id: 'e1',
        kind: 'TASK_ASSIGNED',
        reminder: true,
        subject: 'x',
        cc: [],
        status: 'SKIPPED',
        error: 'The recipient no longer exists.',
        createdAt: at,
        sentAt: null,
        user: null,
        vendorUser: null,
      },
    ]);
    const page = await service.emails(caller, query());
    expect(page.items[0]).toMatchObject({
      recipientName: '',
      recipientEmail: '',
      toVendor: false,
      ccCount: 0,
      reminder: true,
      sentAt: null,
      error: 'The recipient no longer exists.',
    });
  });

  it('uses the vendor login name when set and the vendor name otherwise', async () => {
    const at = new Date('2026-12-05T05:00:00.000Z');
    const base = {
      kind: 'TASK_ASSIGNED',
      reminder: false,
      subject: 'x',
      cc: ['a@example.test', 'b@example.test'],
      status: 'SENT',
      error: null,
      createdAt: at,
      sentAt: at,
      user: null,
    };
    const { service } = setup([
      {
        ...base,
        id: 'e1',
        vendorUser: {
          email: 'v@example.test',
          name: 'Deepa',
          vendor: { name: 'Deepa Staffing' },
        },
      },
      {
        ...base,
        id: 'e2',
        vendorUser: {
          email: 'v@example.test',
          name: null,
          vendor: { name: 'Deepa Staffing' },
        },
      },
    ]);
    const page = await service.emails(caller, query());
    expect(page.items.map((i) => i.recipientName)).toEqual([
      'Deepa',
      'Deepa Staffing',
    ]);
    expect(page.items[0]).toMatchObject({
      toVendor: true,
      ccCount: 2,
      recipientEmail: 'v@example.test',
    });
  });
});
