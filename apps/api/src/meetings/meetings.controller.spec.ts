import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CreateMeetingDto } from './dto/create-meeting.dto.js';
import type { ListMeetingsQuery } from './dto/list-meetings.query.js';
import type { UpdateMeetingDto } from './dto/update-meeting.dto.js';
import { MeetingsController } from './meetings.controller.js';
import type { MeetingsService } from './meetings.service.js';

const manager: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: null,
};

const meetingId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('MeetingsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: MeetingsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: meetingId }),
      update: vi.fn().mockResolvedValue({ id: meetingId, title: 'Standup' }),
      archive: vi.fn().mockResolvedValue({ id: meetingId, archivedAt: 'now' }),
    };
    controller = new MeetingsController(service as unknown as MeetingsService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListMeetingsQuery;
    const page = await controller.list(manager, query);
    expect(service.list).toHaveBeenCalledWith(manager, query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      title: 'Standup',
      inviteeIds: ['u-2'],
    } as unknown as CreateMeetingDto;
    const result = await controller.create(manager, body);
    expect(service.create).toHaveBeenCalledWith(manager, body);
    expect(result).toEqual({ id: meetingId });
  });

  it('create propagates an invitee outside the team', async () => {
    service.create.mockRejectedValue(new Error('invitee outside team'));
    await expect(
      controller.create(manager, {} as unknown as CreateMeetingDto),
    ).rejects.toThrow('invitee outside team');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { title: 'Standup' } as unknown as UpdateMeetingDto;
    const result = await controller.update(manager, meetingId, body);
    expect(service.update).toHaveBeenCalledWith(manager, meetingId, body);
    expect(result).toEqual({ id: meetingId, title: 'Standup' });
  });

  it('update propagates a 403 for a non-organiser', async () => {
    service.update.mockRejectedValue(new Error('only the organiser'));
    await expect(
      controller.update(manager, meetingId, {} as unknown as UpdateMeetingDto),
    ).rejects.toThrow('only the organiser');
  });

  it('archive passes the session user and parsed id (cancels the meeting)', async () => {
    const result = await controller.archive(manager, meetingId);
    expect(service.archive).toHaveBeenCalledWith(manager, meetingId);
    expect(result).toEqual({ id: meetingId, archivedAt: 'now' });
  });
});
