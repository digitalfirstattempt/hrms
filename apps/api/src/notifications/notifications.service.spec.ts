import { ROLES } from '@fa/shared';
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
  let user: Record<'findFirstOrThrow' | 'update', ReturnType<typeof vi.fn>>;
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
    user = { findFirstOrThrow: vi.fn(), update: vi.fn() };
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

    it('filters a list of kinds for the reminder popup (T-2343)', async () => {
      await service.list(ME, {
        page: 1,
        pageSize: 10,
        unread: true,
        kinds: ['INCENTIVE_DUE', 'JOINING_HANDOFF'],
      });
      expect(notification.count).toHaveBeenLastCalledWith({
        where: {
          userId: ME.id,
          hidden: false,
          AND: [{ kind: { in: ['INCENTIVE_DUE', 'JOINING_HANDOFF'] } }],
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

  describe('sweep throttle', () => {
    it('runs the sweeps once per 30 s per person but always reads fresh rows', async () => {
      await service.unreadCount(ME);
      await service.list(ME, { page: 1, pageSize: 20 } as never);
      expect(raiseFor).toHaveBeenCalledTimes(8);
      expect(notification.count).toHaveBeenCalledTimes(2);
      expect(notification.findMany).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(29_999);
      await service.unreadCount(ME);
      expect(raiseFor).toHaveBeenCalledTimes(8);
      vi.advanceTimersByTime(1);
      await service.unreadCount(ME);
      expect(raiseFor).toHaveBeenCalledTimes(16);
    });

    it('throttles each person on their own', async () => {
      await service.unreadCount(ME);
      await service.unreadCount({ ...ME, id: id(2) });
      expect(raiseFor).toHaveBeenCalledTimes(16);
    });

    it('runs one sweep for two polls at once', async () => {
      await Promise.all([service.unreadCount(ME), service.unreadCount(ME)]);
      expect(raiseFor).toHaveBeenCalledTimes(8);
    });

    it('retries on the next poll after a failed sweep', async () => {
      raiseFor.mockRejectedValueOnce(new Error('boom'));
      await service.unreadCount(ME);
      await service.unreadCount(ME);
      expect(raiseFor).toHaveBeenCalledTimes(16);
    });

    it('keeps the tracking map bounded', async () => {
      for (let i = 0; i < 5002; i++) {
        await service.unreadCount({ ...ME, id: `user-${i}` });
      }
      const map = (service as unknown as { raisedAt: Map<string, number> })
        .raisedAt;
      expect(map.size).toBe(5000);
      expect(map.has('user-0')).toBe(false);
      expect(map.has('user-5001')).toBe(true);
    });
  });

  describe('a failing sweep', () => {
    it('does not 500 the list: every sweep still runs and the page is answered', async () => {
      raiseFor
        .mockRejectedValueOnce(new Error('boom'))
        .mockRejectedValueOnce(new Error('boom'));
      const page = await service.list(ME, { page: 1, pageSize: 10 });
      expect(raiseFor).toHaveBeenCalledTimes(8);
      expect(page.total).toBe(1);
    });

    it('does not 500 the unread count either', async () => {
      notification.count.mockResolvedValueOnce(2);
      raiseFor.mockRejectedValue(new Error('boom'));
      await expect(service.unreadCount(ME)).resolves.toEqual({ count: 2 });
      expect(raiseFor).toHaveBeenCalledTimes(8);
    });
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
  describe('preferences (T-2433, D-22433)', () => {
    it('reads only the caller own row, in the caller agency, and defaults to sound on', async () => {
      user.findFirstOrThrow.mockResolvedValueOnce({
        notificationSoundMuted: false,
      });
      await expect(service.preferences(ME)).resolves.toEqual({
        soundMuted: false,
      });
      expect(user.findFirstOrThrow).toHaveBeenCalledWith({
        where: { id: ME.id, agencyId: ME.agencyId },
        select: { notificationSoundMuted: true },
      });
    });

    it('returns a stored mute', async () => {
      user.findFirstOrThrow.mockResolvedValueOnce({
        notificationSoundMuted: true,
      });
      await expect(service.preferences(ME)).resolves.toEqual({
        soundMuted: true,
      });
    });

    it('lets every role set its own mute, writing only its own row', async () => {
      for (const role of ROLES) {
        user.update.mockResolvedValueOnce({ notificationSoundMuted: true });
        const caller = { ...ME, role };
        await expect(
          service.setPreferences(caller, { soundMuted: true }),
        ).resolves.toEqual({ soundMuted: true });
        expect(user.update).toHaveBeenLastCalledWith({
          where: { id: ME.id },
          data: { notificationSoundMuted: true },
          select: { notificationSoundMuted: true },
        });
      }
      expect(user.update).toHaveBeenCalledTimes(5);
    });

    it('turns the sound back on', async () => {
      user.update.mockResolvedValueOnce({ notificationSoundMuted: false });
      await expect(
        service.setPreferences(ME, { soundMuted: false }),
      ).resolves.toEqual({ soundMuted: false });
      expect(user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { notificationSoundMuted: false } }),
      );
    });
  });
});
