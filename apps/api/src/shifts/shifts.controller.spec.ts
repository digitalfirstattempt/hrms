import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { AssignShiftDto } from './dto/assign-shift.dto.js';
import type { CreateShiftDto } from './dto/create-shift.dto.js';
import type { UpdateShiftDto } from './dto/update-shift.dto.js';
import { ShiftsController } from './shifts.controller.js';
import type { ShiftsService } from './shifts.service.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const shiftId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('ShiftsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: ShiftsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: shiftId }),
      update: vi.fn().mockResolvedValue({ id: shiftId, name: 'Morning' }),
      archive: vi.fn().mockResolvedValue({ id: shiftId, archivedAt: 'now' }),
      assign: vi.fn().mockResolvedValue({ assigned: 2 }),
    };
    controller = new ShiftsController(service as unknown as ShiftsService);
  });

  it('list passes only the pagination query, since shifts are agency-wide', async () => {
    const query = { page: 1, pageSize: 20 } as PaginationQuery;
    const page = await controller.list(query);
    expect(service.list).toHaveBeenCalledWith(query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      name: 'Morning',
      start: '09:00',
      end: '18:00',
    } as unknown as CreateShiftDto;
    const result = await controller.create(owner, body);
    expect(service.create).toHaveBeenCalledWith(owner, body);
    expect(result).toEqual({ id: shiftId });
  });

  it('create propagates a name conflict', async () => {
    service.create.mockRejectedValue(new Error('name used'));
    await expect(
      controller.create(owner, {} as unknown as CreateShiftDto),
    ).rejects.toThrow('name used');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { name: 'Morning' } as unknown as UpdateShiftDto;
    const result = await controller.update(owner, shiftId, body);
    expect(service.update).toHaveBeenCalledWith(owner, shiftId, body);
    expect(result).toEqual({ id: shiftId, name: 'Morning' });
  });

  it('archive passes the session user and parsed id to the service', async () => {
    const result = await controller.archive(owner, shiftId);
    expect(service.archive).toHaveBeenCalledWith(owner, shiftId);
    expect(result).toEqual({ id: shiftId, archivedAt: 'now' });
  });

  it('assign passes the session user, id and body to the service', async () => {
    const body = { userIds: ['u-1', 'u-2'] } as unknown as AssignShiftDto;
    const result = await controller.assign(owner, shiftId, body);
    expect(service.assign).toHaveBeenCalledWith(owner, shiftId, body);
    expect(result).toEqual({ assigned: 2 });
  });

  it('assign propagates not found for a person outside the agency', async () => {
    service.assign.mockRejectedValue(new Error('not found'));
    await expect(
      controller.assign(owner, shiftId, {} as unknown as AssignShiftDto),
    ).rejects.toThrow('not found');
  });
});
