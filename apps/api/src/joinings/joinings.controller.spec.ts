import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateJoiningDto } from './dto/create-joining.dto.js';
import type { ListJoiningsQuery } from './dto/list-joinings.query.js';
import type { UpdateJoiningDto } from './dto/update-joining.dto.js';
import { JoiningsController } from './joinings.controller.js';
import type { JoiningsService } from './joinings.service.js';

const tl: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const joiningId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('JoiningsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: JoiningsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      findOne: vi.fn().mockResolvedValue({ id: joiningId }),
      changes: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: joiningId }),
      update: vi
        .fn()
        .mockResolvedValue({ id: joiningId, joiningDate: '2026-11-10' }),
    };
    controller = new JoiningsController(service as unknown as JoiningsService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;
    const page = await controller.list(tl, query);
    expect(service.list).toHaveBeenCalledWith(tl, query);
    expect(page).toEqual({ items: [] });
  });

  it('findOne passes the session user and parsed id', async () => {
    const result = await controller.findOne(tl, joiningId);
    expect(service.findOne).toHaveBeenCalledWith(tl, joiningId);
    expect(result).toEqual({ id: joiningId });
  });

  it('findOne propagates not found for a joining out of scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(tl, joiningId)).rejects.toThrow(
      'not found',
    );
  });

  it('changes passes the session user, id and pagination query to the service', async () => {
    const query = { page: 2, pageSize: 10 } as PaginationQuery;
    const page = await controller.changes(tl, joiningId, query);
    expect(service.changes).toHaveBeenCalledWith(tl, joiningId, query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      candidateId: 'cand-1',
      joiningDate: '2026-11-10',
    } as unknown as CreateJoiningDto;
    const result = await controller.create(tl, body);
    expect(service.create).toHaveBeenCalledWith(tl, body);
    expect(result).toEqual({ id: joiningId });
  });

  it('create propagates a conflict when the candidate already has a date', async () => {
    service.create.mockRejectedValue(new Error('already has a date'));
    await expect(
      controller.create(tl, {} as unknown as CreateJoiningDto),
    ).rejects.toThrow('already has a date');
  });

  it('update passes the session user, id and body to the service', async () => {
    const body = {
      joiningDate: '2026-11-10',
      version: 3,
    } as unknown as UpdateJoiningDto;
    const result = await controller.update(tl, joiningId, body);
    expect(service.update).toHaveBeenCalledWith(tl, joiningId, body);
    expect(result).toEqual({ id: joiningId, joiningDate: '2026-11-10' });
  });

  it('update propagates a conflict when someone changed it meanwhile', async () => {
    service.update.mockRejectedValue(new Error('changed meanwhile'));
    await expect(
      controller.update(tl, joiningId, {} as unknown as UpdateJoiningDto),
    ).rejects.toThrow('changed meanwhile');
  });
});
