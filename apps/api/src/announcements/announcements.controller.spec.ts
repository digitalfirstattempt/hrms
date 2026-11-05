import type { SessionUser } from '../auth/dto/session-user.response.js';
import { AnnouncementsController } from './announcements.controller.js';
import type { AnnouncementsService } from './announcements.service.js';
import type { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import type { ListAnnouncementsQuery } from './dto/list-announcements.query.js';
import type { VoteAnnouncementDto } from './dto/vote-announcement.dto.js';

const tl: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const announcementId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('AnnouncementsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: AnnouncementsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: announcementId }),
      vote: vi.fn().mockResolvedValue({ id: announcementId, voted: true }),
      archive: vi
        .fn()
        .mockResolvedValue({ id: announcementId, archivedAt: 'now' }),
    };
    controller = new AnnouncementsController(
      service as unknown as AnnouncementsService,
    );
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListAnnouncementsQuery;
    const page = await controller.list(tl, query);
    expect(service.list).toHaveBeenCalledWith(tl, query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      title: 'Deepa leave',
      message: 'Office closed',
    } as unknown as CreateAnnouncementDto;
    const result = await controller.create(tl, body);
    expect(service.create).toHaveBeenCalledWith(tl, body);
    expect(result).toEqual({ id: announcementId });
  });

  it('create propagates a validation error from the service', async () => {
    service.create.mockRejectedValue(new Error('title too long'));
    await expect(
      controller.create(tl, {} as unknown as CreateAnnouncementDto),
    ).rejects.toThrow('title too long');
  });

  it('vote passes the session user, parsed id and body to the service', async () => {
    const body = { optionId: 'opt-yes' } as unknown as VoteAnnouncementDto;
    const result = await controller.vote(tl, announcementId, body);
    expect(service.vote).toHaveBeenCalledWith(tl, announcementId, body);
    expect(result).toEqual({ id: announcementId, voted: true });
  });

  it('vote propagates a conflict when the caller already voted', async () => {
    service.vote.mockRejectedValue(new Error('already voted'));
    await expect(
      controller.vote(tl, announcementId, {
        optionId: 'opt-yes',
      } as unknown as VoteAnnouncementDto),
    ).rejects.toThrow('already voted');
  });

  it('archive passes the session user and parsed id to the service', async () => {
    const result = await controller.archive(tl, announcementId);
    expect(service.archive).toHaveBeenCalledWith(tl, announcementId);
    expect(result).toEqual({ id: announcementId, archivedAt: 'now' });
  });

  it('archive propagates not found for an announcement that is not yours', async () => {
    service.archive.mockRejectedValue(new Error('not found'));
    await expect(controller.archive(tl, announcementId)).rejects.toThrow(
      'not found',
    );
  });
});
