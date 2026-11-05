import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { ClientContactsController } from './client-contacts.controller.js';
import type { ClientContactsService } from './client-contacts.service.js';
import type { CreateClientContactDto } from './dto/create-client-contact.dto.js';
import type { UpdateClientContactDto } from './dto/update-client-contact.dto.js';

const manager: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091',
};

const CLIENT_ID = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';
const CONTACT_ID = '8c7b6a59-4e3d-4c2b-9a18-7f6e5d4c3b2a';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof ClientContactsController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    ClientContactsController.prototype[route],
    ClientContactsController,
  ]);
}

function makeService() {
  return {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
  };
}

describe('ClientContactsController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new ClientContactsController(
      service as unknown as ClientContactsService,
    );
  }

  beforeEach(() => {
    service = makeService();
  });

  it('lets Owner, Manager, TL and Accounts read contacts', () => {
    expect(rolesFor('list')).toEqual(['BOSS', 'MANAGER', 'TL', 'ACCOUNTS']);
  });

  it('lets only Owner and Manager change contacts', () => {
    for (const route of ['create', 'update', 'archive'] as const) {
      expect(rolesFor(route)).toEqual(['BOSS', 'MANAGER']);
    }
  });

  it('list passes the caller, the client id and the pagination query', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { page: 1, pageSize: 20 } as PaginationQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(manager, CLIENT_ID, query)).resolves.toBe(
      page,
    );
    expect(service.list).toHaveBeenCalledWith(manager, CLIENT_ID, query);
  });

  it('create passes the caller, the client id and the body', async () => {
    const body = {
      name: 'Deepa',
      isPrimary: true,
    } as unknown as CreateClientContactDto;
    const created = { id: CONTACT_ID, clientId: CLIENT_ID, name: 'Deepa' };
    service.create.mockResolvedValue(created);

    await expect(controller().create(manager, CLIENT_ID, body)).resolves.toBe(
      created,
    );
    expect(service.create).toHaveBeenCalledWith(manager, CLIENT_ID, body);
  });

  it('update passes the caller, the client id, the contact id and the body', async () => {
    const body = {
      phone: '+91 98765 43210',
    } as unknown as UpdateClientContactDto;
    const updated = { id: CONTACT_ID, phone: '+91 98765 43210' };
    service.update.mockResolvedValue(updated);

    await expect(
      controller().update(manager, CLIENT_ID, CONTACT_ID, body),
    ).resolves.toBe(updated);
    expect(service.update).toHaveBeenCalledWith(
      manager,
      CLIENT_ID,
      CONTACT_ID,
      body,
    );
  });

  it('archive passes the caller, the client id and the contact id', async () => {
    const archived = { id: CONTACT_ID, archivedAt: '2026-11-03T00:00:00.000Z' };
    service.archive.mockResolvedValue(archived);

    await expect(
      controller().archive(manager, CLIENT_ID, CONTACT_ID),
    ).resolves.toBe(archived);
    expect(service.archive).toHaveBeenCalledWith(
      manager,
      CLIENT_ID,
      CONTACT_ID,
    );
  });

  it('propagates a 404 when the client is not the caller’s', async () => {
    const missing = new Error('Client not found or not yours.');
    service.list.mockRejectedValue(missing);

    await expect(
      controller().list(manager, CLIENT_ID, {} as PaginationQuery),
    ).rejects.toBe(missing);
  });
});
