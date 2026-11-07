import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListDataLogQuery } from './dto/list-data-log.query.js';
import {
  DATA_LOG_PHONE_TAKEN,
  DataLogService,
  dataLogSearch,
} from './data-log.service.js';

const id = '00000000-0000-4000-8000-000000000050';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'TL' as const,
  reportsToId: null,
};
const dto = {
  name: 'Deepa',
  phone: '9876543210',
  source: 'NAUKRI' as const,
  nextFollowUpOn: '2026-11-10',
};

function row(overrides: object = {}) {
  return {
    id,
    name: 'Deepa',
    phone: '9876543210',
    source: 'NAUKRI',
    status: 'NEW',
    nextFollowUpOn: new Date('2026-11-10T00:00:00.000Z'),
    remark: null,
    owner: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: caller.id,
      name: 'Deepa',
      role: 'TL',
    },
    createdAt: new Date('2026-11-01T05:00:00.000Z'),
    archivedAt: null,
    ...overrides,
  };
}

function setup() {
  const dataLogEntry = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  };
  const prisma = {
    dataLogEntry,
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const service = new DataLogService(prisma as unknown as PrismaService);
  return { service, dataLogEntry };
}

describe('dataLogSearch', () => {
  it('matches the name and remark, and phone digits for a number', () => {
    expect(dataLogSearch('+91 98765')).toEqual({
      OR: [
        { name: { contains: '+91 98765', mode: 'insensitive' } },
        { remark: { contains: '+91 98765', mode: 'insensitive' } },
        { phone: { contains: '9198765' } },
      ],
    });
  });

  it('leaves the phone out for text and for fewer than 3 digits', () => {
    expect(dataLogSearch('Deepa 98')).toEqual({
      OR: [
        { name: { contains: 'Deepa 98', mode: 'insensitive' } },
        { remark: { contains: 'Deepa 98', mode: 'insensitive' } },
      ],
    });
    expect(dataLogSearch('98').OR).toHaveLength(2);
  });
});

describe('DataLogService', () => {
  describe('list', () => {
    it('scopes to the caller, hides archived rows and pages', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([row()]);
      dataLogEntry.count.mockResolvedValue(1);
      const page = await service.list(caller, {
        page: 1,
        pageSize: 20,
        status: 'CALLBACK',
      } as ListDataLogQuery);
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
      expect(page.items[0]).toMatchObject({
        nextFollowUpOn: '2026-11-10',
        createdAt: '2026-11-01T05:00:00.000Z',
        archivedAt: null,
      });
      const where = dataLogEntry.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [
          { ownerId: caller.id },
          { archivedAt: null },
          { status: 'CALLBACK' },
        ],
      });
      expect(dataLogEntry.count).toHaveBeenCalledWith({ where });
    });
  });

  describe('findOne', () => {
    it('is 404 outside the scope', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      await expect(service.findOne(caller, id)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    it('owns the row by the caller and stores the follow-up as a date', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      dataLogEntry.create.mockResolvedValue(row());
      await service.create(caller, dto);
      expect(dataLogEntry.create.mock.calls[0][0].data).toEqual({
        ...dto,
        nextFollowUpOn: new Date('2026-11-10T00:00:00.000Z'),
        ownerId: caller.id,
      });
    });

    it('checks the phone among the caller’s own rows only (409)', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue({ id });
      await expect(service.create(caller, dto)).rejects.toThrow(
        new ConflictException(DATA_LOG_PHONE_TAKEN),
      );
      expect(dataLogEntry.findFirst.mock.calls[0][0].where).toEqual({
        ownerId: caller.id,
        phone: dto.phone,
      });
      expect(dataLogEntry.create).not.toHaveBeenCalled();
    });

    it('maps a lost race on the unique index to the same 409', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      dataLogEntry.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.create(caller, dto)).rejects.toThrow(
        new ConflictException(DATA_LOG_PHONE_TAKEN),
      );
    });
  });

  describe('update', () => {
    it('is 404 for an archived or out-of-scope row', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      await expect(service.update(caller, id, { remark: 'x' })).rejects.toThrow(
        NotFoundException,
      );
      expect(dataLogEntry.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id }, { ownerId: caller.id }, { archivedAt: null }],
      });
      expect(dataLogEntry.updateMany).not.toHaveBeenCalled();
    });

    it('leaves a field the body omits unchanged and clears one sent as null', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce(row());
      dataLogEntry.updateMany.mockResolvedValue({ count: 1 });
      await service.update(caller, id, { nextFollowUpOn: null });
      expect(dataLogEntry.updateMany).toHaveBeenCalledWith({
        where: { id, archivedAt: null },
        data: { nextFollowUpOn: null },
      });
    });

    it('does not count its own row as a duplicate phone', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(row());
      dataLogEntry.updateMany.mockResolvedValue({ count: 1 });
      await service.update(caller, id, { phone: dto.phone });
      expect(dataLogEntry.findFirst.mock.calls[1][0].where).toEqual({
        ownerId: caller.id,
        phone: dto.phone,
        id: { not: id },
      });
    });

    it('is 404 when the row was archived between the read and the write', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue({ id, ownerId: caller.id });
      dataLogEntry.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.update(caller, id, { remark: 'x' })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('archive', () => {
    it('sets archivedAt and never deletes', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce(row({ archivedAt: new Date() }));
      dataLogEntry.updateMany.mockResolvedValue({ count: 1 });
      const res = await service.archive(caller, id);
      expect(res.archivedAt).not.toBeNull();
      expect(
        dataLogEntry.updateMany.mock.calls[0][0].data.archivedAt,
      ).toBeInstanceOf(Date);
    });

    it('a second archive is 404 and keeps the first time', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
