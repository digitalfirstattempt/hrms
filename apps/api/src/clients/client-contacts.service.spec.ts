import { NotFoundException } from '@nestjs/common';
import { clientContactScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateClientContactDto } from './dto/create-client-contact.dto.js';
import type { UpdateClientContactDto } from './dto/update-client-contact.dto.js';
import { ClientContactsService } from './client-contacts.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CONTACT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ARCHIVED_AT = new Date('2026-10-14T09:00:00.000Z');
const manager = { id: ME, role: 'MANAGER' as const, reportsToId: null };

const contactRow = {
  id: CONTACT,
  clientId: CLIENT,
  name: 'Deepa',
  designation: 'Procurement head',
  email: 'deepa@client.example',
  phone: '9876543210',
  isPrimary: false,
  archivedAt: null,
  archivedBy: null,
};

/**
 * A prisma whose transaction runs its callback on `tx`. The scope checks run on `client` and
 * `clientContact` directly and again inside `tx`, so each can be set to pass or fail on its own.
 */
function build(
  over: {
    lockedRows?: { id: string }[];
    client?: { id: string } | null | Array<{ id: string } | null>;
    contact?: object | null | Array<object | null>;
    updated?: object;
    list?: object[];
    total?: number;
  } = {},
) {
  const clientFind = over.client;
  const contactFind = over.contact;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(over.lockedRows ?? [{ id: CLIENT }]),
    client: {
      findFirst: vi.fn(),
    },
    clientContact: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue(over.list ?? []),
      count: vi.fn().mockResolvedValue(over.total ?? 0),
      create: vi.fn().mockResolvedValue(contactRow),
      update: vi.fn().mockResolvedValue(over.updated ?? contactRow),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  queue(
    tx.client.findFirst,
    clientFind === undefined ? { id: CLIENT } : clientFind,
  );
  queue(
    tx.clientContact.findFirst,
    contactFind === undefined ? contactRow : contactFind,
  );
  const prisma = {
    client: tx.client,
    clientContact: tx.clientContact,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    prisma,
    tx,
    service: new ClientContactsService(prisma as unknown as PrismaService),
  };
}

/** Each call returns the next value of a list, the last one forever; a list is a sequence. */
function queue(fn: ReturnType<typeof vi.fn>, value: unknown) {
  if (Array.isArray(value)) {
    value.forEach((v) => fn.mockResolvedValueOnce(v));
    fn.mockResolvedValue(value.at(-1) ?? null);
  } else {
    fn.mockResolvedValue(value);
  }
}

const createDto = (over: Partial<CreateClientContactDto> = {}) =>
  ({
    name: 'Deepa',
    email: 'deepa@client.example',
    ...over,
  }) as CreateClientContactDto;
const updateDto = (over: Partial<UpdateClientContactDto> = {}) =>
  over as UpdateClientContactDto;

describe('ClientContactsService.list', () => {
  it('is 404 for a client outside the caller scope, and reads no contacts', async () => {
    const { prisma, service } = build({ client: null });
    await expect(
      service.list(manager, CLIENT, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(prisma.clientContact.findMany).not.toHaveBeenCalled();
  });

  it('reads contacts without requiring the client to be active: the list adds no archive filter', async () => {
    const { prisma, service } = build();
    await service.list(manager, CLIENT, { page: 1, pageSize: 20 });
    expect(prisma.client.findFirst.mock.calls[0][0].where.AND).toEqual([
      { id: CLIENT },
      { managerId: ME },
      {},
    ]);
  });

  it('lists active contacts in scope, primary first, paged', async () => {
    const { tx, service } = build({ list: [contactRow], total: 3 });
    const page = await service.list(manager, CLIENT, {
      page: 2,
      pageSize: 1,
    });
    expect(tx.clientContact.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        AND: [
          clientContactScope(manager),
          { clientId: CLIENT, archivedAt: null },
        ],
      },
      orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      skip: 1,
      take: 1,
    });
    expect(page).toEqual({
      items: [{ ...contactRow, archivedAt: null }],
      total: 3,
      page: 2,
      pageSize: 1,
    });
  });

  it('searches name, designation, email and phone, ignoring case', async () => {
    const { tx, service } = build();
    await service.list(manager, CLIENT, { page: 1, pageSize: 20, q: 'Deepa' });
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    expect(tx.clientContact.findMany.mock.calls[0][0].where.AND[2]).toEqual({
      OR: [
        { name: contains },
        { designation: contains },
        { email: contains },
        { phone: contains },
      ],
    });
  });
});

describe('ClientContactsService.create', () => {
  it('is 404 for a client outside scope or archived, before any transaction', async () => {
    const { prisma, service } = build({ client: null });
    await expect(service.create(manager, CLIENT, createDto())).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.client.findFirst.mock.calls[0][0].where.AND[2]).toEqual({
      archivedAt: null,
    });
  });

  it('is 404 and creates nothing when the client is archived under the lock', async () => {
    const { tx, service } = build({ lockedRows: [] });
    await expect(service.create(manager, CLIENT, createDto())).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(tx.clientContact.create).not.toHaveBeenCalled();
  });

  it('is 404 and creates nothing when the client moved out of scope after the first check', async () => {
    const { tx, service } = build({ client: [{ id: CLIENT }, null] });
    await expect(service.create(manager, CLIENT, createDto())).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(tx.clientContact.create).not.toHaveBeenCalled();
  });

  it('creates a contact under the client and leaves the primary alone when not asked', async () => {
    const { tx, service } = build();
    const created = await service.create(manager, CLIENT, createDto());
    expect(tx.clientContact.updateMany).not.toHaveBeenCalled();
    expect(tx.clientContact.create.mock.calls[0][0].data).toEqual({
      name: 'Deepa',
      email: 'deepa@client.example',
      clientId: CLIENT,
    });
    expect(created).toEqual({ ...contactRow, archivedAt: null });
  });

  it('clears the current primary before creating a new one', async () => {
    const { tx, service } = build();
    await service.create(manager, CLIENT, createDto({ isPrimary: true }));
    expect(tx.clientContact.updateMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, isPrimary: true, archivedAt: null },
      data: { isPrimary: false },
    });
    expect(
      tx.clientContact.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.clientContact.create.mock.invocationCallOrder[0]);
    expect(tx.clientContact.create.mock.calls[0][0].data).toMatchObject({
      isPrimary: true,
    });
  });
});

describe('ClientContactsService.update', () => {
  it('is 404 for a contact outside the scope, and opens no transaction', async () => {
    const { prisma, service } = build({ contact: null });
    await expect(
      service.update(manager, CLIENT, CONTACT, updateDto({ name: 'Asha' })),
    ).rejects.toThrow(new NotFoundException('This contact was not found.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('applies the scope and the live-contact rule on the contact read', async () => {
    const { prisma, service } = build();
    await service.update(manager, CLIENT, CONTACT, updateDto({ name: 'Asha' }));
    expect(prisma.clientContact.findFirst.mock.calls[0][0].where).toEqual({
      AND: [
        { id: CONTACT, clientId: CLIENT, archivedAt: null },
        { client: { archivedAt: null } },
        clientContactScope(manager),
      ],
    });
  });

  it('is 404 and writes nothing when the contact is archived under the lock', async () => {
    const { tx, service } = build({ contact: [contactRow, null] });
    await expect(
      service.update(manager, CLIENT, CONTACT, updateDto({ name: 'Asha' })),
    ).rejects.toThrow(new NotFoundException('This contact was not found.'));
    expect(tx.clientContact.update).not.toHaveBeenCalled();
  });

  it('makes a contact primary by clearing the others first, in the same transaction', async () => {
    const { tx, service } = build();
    await service.update(
      manager,
      CLIENT,
      CONTACT,
      updateDto({ isPrimary: true }),
    );
    expect(tx.clientContact.updateMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, isPrimary: true, archivedAt: null },
      data: { isPrimary: false },
    });
    expect(tx.clientContact.update.mock.calls[0][0]).toMatchObject({
      where: { id: CONTACT },
      data: { isPrimary: true },
    });
    expect(
      tx.clientContact.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.clientContact.update.mock.invocationCallOrder[0]);
  });

  it('leaves the primary alone for an edit that does not set it', async () => {
    const { tx, service } = build();
    const saved = await service.update(
      manager,
      CLIENT,
      CONTACT,
      updateDto({ designation: 'CFO', isPrimary: false }),
    );
    expect(tx.clientContact.updateMany).not.toHaveBeenCalled();
    expect(tx.clientContact.update.mock.calls[0][0].data).toEqual({
      designation: 'CFO',
      isPrimary: false,
    });
    expect(saved.archivedAt).toBeNull();
  });

  it('is 404 when the client is archived under the lock', async () => {
    const { tx, service } = build({ lockedRows: [] });
    await expect(
      service.update(manager, CLIENT, CONTACT, updateDto({ name: 'Asha' })),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(tx.clientContact.update).not.toHaveBeenCalled();
  });
});

describe('ClientContactsService.archive', () => {
  const archivedRow = {
    ...contactRow,
    isPrimary: false,
    archivedAt: ARCHIVED_AT,
    archivedBy: { id: ME, name: 'Deepa' },
  };

  it('is 404 for a contact outside the scope, and archives nothing', async () => {
    const { prisma, service } = build({ contact: null });
    await expect(service.archive(manager, CLIENT, CONTACT)).rejects.toThrow(
      new NotFoundException('This contact was not found.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('archives the contact with the time and who did it, and drops primary', async () => {
    const { tx, service } = build({ updated: archivedRow });
    const res = await service.archive(manager, CLIENT, CONTACT);
    const data = tx.clientContact.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      archivedById: ME,
      isPrimary: false,
    });
    expect(data.archivedAt).toBeInstanceOf(Date);
    expect(res.archivedAt).toBe('2026-10-14T09:00:00.000Z');
    expect(res.archivedBy).toEqual({ id: ME, name: 'Deepa' });
  });

  it('is 404 and archives nothing when the contact was archived under the lock', async () => {
    const { tx, service } = build({ contact: [contactRow, null] });
    await expect(service.archive(manager, CLIENT, CONTACT)).rejects.toThrow(
      new NotFoundException('This contact was not found.'),
    );
    expect(tx.clientContact.update).not.toHaveBeenCalled();
  });

  it('is 404 when the client is archived under the lock', async () => {
    const { tx, service } = build({ lockedRows: [] });
    await expect(service.archive(manager, CLIENT, CONTACT)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(tx.clientContact.update).not.toHaveBeenCalled();
  });
});
