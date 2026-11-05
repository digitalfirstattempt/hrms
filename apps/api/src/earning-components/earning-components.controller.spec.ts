import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { EarningComponentsController } from './earning-components.controller.js';
import type { EarningComponentsService } from './earning-components.service.js';
import type { CreateEarningComponentDto } from './dto/create-earning-component.dto.js';
import type { UpdateEarningComponentDto } from './dto/update-earning-component.dto.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const componentId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('EarningComponentsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: EarningComponentsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      changes: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: componentId }),
      update: vi.fn().mockResolvedValue({ id: componentId, name: 'HRA' }),
      archive: vi
        .fn()
        .mockResolvedValue({ id: componentId, archivedAt: 'now' }),
    };
    controller = new EarningComponentsController(
      service as unknown as EarningComponentsService,
    );
  });

  it('list passes only the pagination query, since the set is agency-wide', async () => {
    const query = { page: 1, pageSize: 20 } as PaginationQuery;
    const page = await controller.list(query);
    expect(service.list).toHaveBeenCalledWith(query);
    expect(page).toEqual({ items: [] });
  });

  it('changes passes only the pagination query to the change log', async () => {
    const query = { page: 2, pageSize: 5 } as PaginationQuery;
    const page = await controller.changes(query);
    expect(service.changes).toHaveBeenCalledWith(query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      name: 'HRA',
      amountPaise: 500000,
    } as unknown as CreateEarningComponentDto;
    const result = await controller.create(owner, body);
    expect(service.create).toHaveBeenCalledWith(owner, body);
    expect(result).toEqual({ id: componentId });
  });

  it('create propagates a conflict when the name is already used', async () => {
    service.create.mockRejectedValue(new Error('name used'));
    await expect(
      controller.create(owner, {} as unknown as CreateEarningComponentDto),
    ).rejects.toThrow('name used');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { name: 'HRA' } as unknown as UpdateEarningComponentDto;
    const result = await controller.update(owner, componentId, body);
    expect(service.update).toHaveBeenCalledWith(owner, componentId, body);
    expect(result).toEqual({ id: componentId, name: 'HRA' });
  });

  it('update propagates not found', async () => {
    service.update.mockRejectedValue(new Error('not found'));
    await expect(
      controller.update(
        owner,
        componentId,
        {} as unknown as UpdateEarningComponentDto,
      ),
    ).rejects.toThrow('not found');
  });

  it('archive passes the session user and parsed id to the service', async () => {
    const result = await controller.archive(owner, componentId);
    expect(service.archive).toHaveBeenCalledWith(owner, componentId);
    expect(result).toEqual({ id: componentId, archivedAt: 'now' });
  });
});
