import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { ClientsController } from './clients.controller.js';
import type { ClientsService } from './clients.service.js';
import type { CreateClientDto } from './dto/create-client.dto.js';
import type { ListClientsQuery } from './dto/list-clients.query.js';
import type { UpdateClientDto } from './dto/update-client.dto.js';

const manager: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091',
};

const CLIENT_ID = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof ClientsController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    ClientsController.prototype[route],
    ClientsController,
  ]);
}

function makeService() {
  return {
    list: vi.fn(),
    findOne: vi.fn(),
    changes: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
  };
}

describe('ClientsController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new ClientsController(service as unknown as ClientsService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('lets Owner, Manager, TL and Accounts read clients', () => {
    for (const route of ['list', 'findOne', 'changes'] as const) {
      expect(rolesFor(route)).toEqual(['BOSS', 'MANAGER', 'TL', 'ACCOUNTS']);
    }
  });

  it('lets only Owner and Manager write clients', () => {
    for (const route of ['create', 'update', 'archive'] as const) {
      expect(rolesFor(route)).toEqual(['BOSS', 'MANAGER']);
    }
  });

  it('list passes the caller and the query and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { status: 'ACTIVE', sort: 'name' } as ListClientsQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(manager, query)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(manager, query);
  });

  it('findOne passes the caller and the parsed id', async () => {
    const client = { id: CLIENT_ID, name: 'Deepa Textiles' };
    service.findOne.mockResolvedValue(client);

    await expect(controller().findOne(manager, CLIENT_ID)).resolves.toBe(
      client,
    );
    expect(service.findOne).toHaveBeenCalledWith(manager, CLIENT_ID);
  });

  it('changes passes the caller, the id and the pagination query', async () => {
    const page = { items: [], total: 0, page: 2, pageSize: 10 };
    const query = { page: 2, pageSize: 10 } as PaginationQuery;
    service.changes.mockResolvedValue(page);

    await expect(controller().changes(manager, CLIENT_ID, query)).resolves.toBe(
      page,
    );
    expect(service.changes).toHaveBeenCalledWith(manager, CLIENT_ID, query);
  });

  it('create passes the caller and the body', async () => {
    const body = {
      name: 'Deepa Textiles',
      managerId: manager.id,
    } as unknown as CreateClientDto;
    const created = { id: CLIENT_ID, name: 'Deepa Textiles' };
    service.create.mockResolvedValue(created);

    await expect(controller().create(manager, body)).resolves.toBe(created);
    expect(service.create).toHaveBeenCalledWith(manager, body);
  });

  it('create propagates a 403 when a Manager names another manager', async () => {
    const forbidden = new Error('A Manager named another manager.');
    service.create.mockRejectedValue(forbidden);

    await expect(
      controller().create(manager, {
        name: 'Deepa Textiles',
      } as unknown as CreateClientDto),
    ).rejects.toBe(forbidden);
  });

  it('update passes the caller, the id and the body', async () => {
    const body = { city: 'Pune' } as unknown as UpdateClientDto;
    const updated = { id: CLIENT_ID, city: 'Pune' };
    service.update.mockResolvedValue(updated);

    await expect(controller().update(manager, CLIENT_ID, body)).resolves.toBe(
      updated,
    );
    expect(service.update).toHaveBeenCalledWith(manager, CLIENT_ID, body);
  });

  it('archive passes the caller and the id and returns the archived client', async () => {
    const archived = { id: CLIENT_ID, archivedAt: '2026-11-03T00:00:00.000Z' };
    service.archive.mockResolvedValue(archived);

    await expect(controller().archive(manager, CLIENT_ID)).resolves.toBe(
      archived,
    );
    expect(service.archive).toHaveBeenCalledWith(manager, CLIENT_ID);
  });
});
