import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { ListNotificationsQuery } from './dto/list-notifications.query.js';
import { NotificationsController } from './notifications.controller.js';
import type { NotificationsService } from './notifications.service.js';

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const notificationId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('NotificationsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: NotificationsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      unreadCount: vi.fn().mockResolvedValue({ count: 3 }),
      markAllRead: vi.fn().mockResolvedValue({ count: 3 }),
      markRead: vi
        .fn()
        .mockResolvedValue({ id: notificationId, readAt: 'now' }),
    };
    controller = new NotificationsController(
      service as unknown as NotificationsService,
    );
  });

  it('list passes the session user and query, so only the caller rows are read', async () => {
    const query = { page: 1, pageSize: 20 } as ListNotificationsQuery;
    const page = await controller.list(recruiter, query);
    expect(service.list).toHaveBeenCalledWith(recruiter, query);
    expect(page).toEqual({ items: [] });
  });

  it('unreadCount passes the session user and returns the count', async () => {
    const result = await controller.unreadCount(recruiter);
    expect(service.unreadCount).toHaveBeenCalledWith(recruiter);
    expect(result).toEqual({ count: 3 });
  });

  it('markAllRead passes the session user and returns how many changed', async () => {
    const result = await controller.markAllRead(recruiter);
    expect(service.markAllRead).toHaveBeenCalledWith(recruiter);
    expect(result).toEqual({ count: 3 });
  });

  it('markRead passes the session user and parsed id', async () => {
    const result = await controller.markRead(recruiter, notificationId);
    expect(service.markRead).toHaveBeenCalledWith(recruiter, notificationId);
    expect(result).toEqual({ id: notificationId, readAt: 'now' });
  });

  it('markRead propagates not found for someone else notification', async () => {
    service.markRead.mockRejectedValue(new Error('not found'));
    await expect(
      controller.markRead(recruiter, notificationId),
    ).rejects.toThrow('not found');
  });
});
