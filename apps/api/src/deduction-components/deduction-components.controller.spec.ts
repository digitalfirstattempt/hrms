import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { DeductionComponentsController } from './deduction-components.controller.js';
import type { DeductionComponentsService } from './deduction-components.service.js';
import type { CreateDeductionComponentDto } from './dto/create-deduction-component.dto.js';
import type { UpdateDeductionComponentDto } from './dto/update-deduction-component.dto.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const componentId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('DeductionComponentsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: DeductionComponentsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      changes: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: componentId }),
      update: vi.fn().mockResolvedValue({ id: componentId, name: 'PF' }),
      archive: vi
        .fn()
        .mockResolvedValue({ id: componentId, archivedAt: 'now' }),
    };
    controller = new DeductionComponentsController(
      service as unknown as DeductionComponentsService,
    );
  });

  it('list passes only the pagination query, since the set is agency-wide', async () => {
    const query = { page: 1, pageSize: 20 } as PaginationQuery;
    const page = await controller.list(query);
    expect(service.list).toHaveBeenCalledWith(query);
    expect(page).toEqual({ items: [] });
  });

  it('changes passes only the pagination query to the change log', async () => {
    const query = { page: 3, pageSize: 5 } as PaginationQuery;
    const page = await controller.changes(query);
    expect(service.changes).toHaveBeenCalledWith(query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      name: 'PF',
      amountPaise: 180000,
    } as unknown as CreateDeductionComponentDto;
    const result = await controller.create(owner, body);
    expect(service.create).toHaveBeenCalledWith(owner, body);
    expect(result).toEqual({ id: componentId });
  });

  it('create propagates a conflict when the name is already used', async () => {
    service.create.mockRejectedValue(new Error('name used'));
    await expect(
      controller.create(owner, {} as unknown as CreateDeductionComponentDto),
    ).rejects.toThrow('name used');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { name: 'PF' } as unknown as UpdateDeductionComponentDto;
    const result = await controller.update(owner, componentId, body);
    expect(service.update).toHaveBeenCalledWith(owner, componentId, body);
    expect(result).toEqual({ id: componentId, name: 'PF' });
  });

  it('update propagates not found', async () => {
    service.update.mockRejectedValue(new Error('not found'));
    await expect(
      controller.update(
        owner,
        componentId,
        {} as unknown as UpdateDeductionComponentDto,
      ),
    ).rejects.toThrow('not found');
  });

  it('archive passes the session user and parsed id to the service', async () => {
    const result = await controller.archive(owner, componentId);
    expect(service.archive).toHaveBeenCalledWith(owner, componentId);
    expect(result).toEqual({ id: componentId, archivedAt: 'now' });
  });
});
