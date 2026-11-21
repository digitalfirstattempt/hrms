import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { InterviewRemindersService } from './interview-reminders.service.js';
import type { SlaEscalationService } from './sla-escalation.service.js';
import type { VendorDocumentNoticesService } from './vendor-document-notices.service.js';
import type { VendorPayoutNoticesService } from './vendor-payout-notices.service.js';
import type { IncentiveNoticesService } from './incentive-notices.service.js';
import type { ExpectedInvoiceNoticesService } from './expected-invoice-notices.service.js';
import type { OverdueInvoiceNoticesService } from './overdue-invoice-notices.service.js';
import type { PlanLimitNoticesService } from './plan-limit-notices.service.js';
import { NotificationsService } from './notifications.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  role: 'RECRUITER' as const,
};
const NOW = new Date('2026-10-09T04:30:00Z');

const row = (readAt: Date | null = null) => ({
  id: id(20),
  kind: 'TASK_ASSIGNED',
  message: 'Deepa gave you a task: Send the CVs',
  taskId: id(30),
  meetingId: null,
  month: null,
  slaKey: null,
  readAt,
  createdAt: new Date('2026-10-08T10:00:00Z'),
});

const rowWithoutKey = () => {
  const { slaKey: _slaKey, ...rest } = row();
  return rest;
};

describe('NotificationsService', () => {
  let notification: Record<
    'findMany' | 'count' | 'findFirst' | 'update' | 'updateMany',
    ReturnType<typeof vi.fn>
  >;
  let user: Record<'findUniqueOrThrow' | 'update', ReturnType<typeof vi.fn>>;
  let raiseFor: ReturnType<typeof vi.fn>;
  let service: NotificationsService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    notification = {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    user = {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ mutedNotificationKinds: ['MEETING_INVITED'] }),
      update: vi.fn().mockResolvedValue({}),
    };
    const prisma = {
      notification,
      user,
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    raiseFor = vi.fn().mockResolvedValue(undefined);
    service = new NotificationsService(
      prisma,
      { raiseFor } as unknown as InterviewRemindersService,
      { raiseFor } as unknown as SlaEscalationService,
      { raiseFor } as unknown as OverdueInvoiceNoticesService,
      { raiseFor } as unknown as ExpectedInvoiceNoticesService,
      { raiseFor } as unknown as VendorDocumentNoticesService,
      { raiseFor } as unknown as VendorPayoutNoticesService,
      { raiseFor } as unknown as IncentiveNoticesService,
      { raiseFor } as unknown as PlanLimitNoticesService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('list', () => {
    it("pages only the caller's own notifications, newest first", async () => {
      const page = await service.list(ME, { page: 2, pageSize: 10 });
      const where = { userId: ME.id, hidden: false };
      expect(notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(notification.count).toHaveBeenCalledWith({ where });
      expect(page).toEqual({
        items: [
          {
            ...rowWithoutKey(),
            slaClock: null,
            readAt: null,
            createdAt: '2026-10-08T10:00:00.000Z',
          },
        ],
        total: 1,
        page: 2,
        pageSize: 10,
      });
    });

    it('answers the clock of an SLA notice and never the key', async () => {
      notification.findMany.mockResolvedValue([
        { ...row(), kind: 'SLA_BREACHED', slaKey: '1:JOINING:abc:start' },
      ]);
      const page = await service.list(ME, { page: 1, pageSize: 10 });
      expect(page.items[0]).toMatchObject({ slaClock: 'JOINING' });
      expect(page.items[0]).not.toHaveProperty('slaKey');
    });

    it('filters unread and read', async () => {
      await service.list(ME, { page: 1, pageSize: 10, unread: true });
      expect(notification.count).toHaveBeenLastCalledWith({
        where: { userId: ME.id, hidden: false, readAt: null },
      });
      await service.list(ME, { page: 1, pageSize: 10, unread: false });
      expect(notification.count).toHaveBeenLastCalledWith({
        where: { userId: ME.id, hidden: false, readAt: { not: null } },
      });
    });

    it('carries the month of a reward notice, and selects the column (T-436)', async () => {
      notification.findMany.mockResolvedValueOnce([
        { ...row(), kind: 'REWARD_GIVEN', month: '2026-08' },
      ]);
      const page = await service.list(ME, { page: 1, pageSize: 10 });
      expect(page.items[0]).toMatchObject({ month: '2026-08' });
      expect(notification.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({ month: true }),
        }),
      );
    });

    it('filters one kind', async () => {
      await service.list(ME, {
        page: 1,
        pageSize: 10,
        unread: true,
        kind: 'INTERVIEW_REMINDER',
      });
      expect(notification.count).toHaveBeenLastCalledWith({
        where: {
          userId: ME.id,
          hidden: false,
          kind: 'INTERVIEW_REMINDER',
          readAt: null,
        },
      });
    });

    it('raises the due reminders before it reads (T-770)', async () => {
      await service.list(ME, { page: 1, pageSize: 10 });
      expect(raiseFor).toHaveBeenCalledWith(ME);
      expect(raiseFor.mock.invocationCallOrder[0]).toBeLessThan(
        notification.findMany.mock.invocationCallOrder[0],
      );
    });

    it('shows a read time as ISO', async () => {
      notification.findMany.mockResolvedValueOnce([row(NOW)]);
      const page = await service.list(ME, { page: 1, pageSize: 10 });
      expect(page.items[0].readAt).toBe(NOW.toISOString());
    });
  });

  it("counts the caller's unread notifications", async () => {
    notification.count.mockResolvedValueOnce(3);
    await expect(service.unreadCount(ME)).resolves.toEqual({ count: 3 });
    expect(notification.count).toHaveBeenCalledWith({
      where: { userId: ME.id, hidden: false, readAt: null },
    });
  });

  it('raises the due reminders before it counts (T-770)', async () => {
    await service.unreadCount(ME);
    expect(raiseFor).toHaveBeenCalledWith(ME);
    expect(raiseFor.mock.invocationCallOrder[0]).toBeLessThan(
      notification.count.mock.invocationCallOrder[0],
    );
  });

  describe('markRead', () => {
    it("someone else's notification is a 404", async () => {
      notification.findFirst.mockResolvedValueOnce(null);
      await expect(service.markRead(ME, id(20))).rejects.toThrow(
        new NotFoundException('This notification was not found.'),
      );
      expect(notification.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: id(20), userId: ME.id, hidden: false },
        }),
      );
      expect(notification.update).not.toHaveBeenCalled();
    });

    it('stamps an unread notification with now', async () => {
      notification.findFirst.mockResolvedValueOnce({ readAt: null });
      notification.update.mockResolvedValueOnce(row(NOW));
      const res = await service.markRead(ME, id(20));
      expect(notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: id(20) },
          data: { readAt: NOW },
        }),
      );
      expect(res.readAt).toBe(NOW.toISOString());
    });

    it('keeps the first read time when marked again', async () => {
      const earlier = new Date('2026-10-01T00:00:00Z');
      notification.findFirst.mockResolvedValueOnce({ readAt: earlier });
      notification.update.mockResolvedValueOnce(row(earlier));
      await service.markRead(ME, id(20));
      expect(notification.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { readAt: earlier } }),
      );
    });
  });

  it("marks all of the caller's unread notifications read", async () => {
    notification.updateMany.mockResolvedValueOnce({ count: 4 });
    await expect(service.markAllRead(ME)).resolves.toEqual({ count: 4 });
    expect(notification.updateMany).toHaveBeenCalledWith({
      where: { userId: ME.id, hidden: false, readAt: null },
      data: { readAt: NOW },
    });
  });

  describe('preferences (T-788, D-124)', () => {
    it("reads only the caller's own muted kinds", async () => {
      await expect(service.preferences(ME)).resolves.toEqual({
        muted: ['MEETING_INVITED'],
      });
      expect(user.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: ME.id },
        select: { mutedNotificationKinds: true },
      });
    });

    it("replaces the caller's muted kinds, in the shared order and without a user id from the client", async () => {
      await expect(
        service.setPreferences(ME, {
          muted: ['INTERVIEW_REMINDER', 'TASK_ASSIGNED'],
        }),
      ).resolves.toEqual({ muted: ['TASK_ASSIGNED', 'INTERVIEW_REMINDER'] });
      expect(user.update).toHaveBeenCalledWith({
        where: { id: ME.id },
        data: {
          mutedNotificationKinds: ['TASK_ASSIGNED', 'INTERVIEW_REMINDER'],
        },
      });
    });

    it('clears every mute with an empty list', async () => {
      await service.setPreferences(ME, { muted: [] });
      expect(user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { mutedNotificationKinds: [] } }),
      );
    });

    it('refuses a required kind with 400 and stores nothing', async () => {
      await expect(
        service.setPreferences(ME, { muted: ['TASK_ASSIGNED', 'LEAVE_ASKED'] }),
      ).rejects.toThrow(BadRequestException);
      expect(user.update).not.toHaveBeenCalled();
    });
  });
});
