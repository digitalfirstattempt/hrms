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

describe('DataLogService filters, scope and races (r2-23)', () => {
  const owner = { ...caller, role: 'BOSS' as const };
  const unique = () =>
    new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });

  describe('list', () => {
    it('adds source and status terms after the scope and archive terms, sharing the where with the count', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([]);
      dataLogEntry.count.mockResolvedValue(0);
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        source: 'NAUKRI',
        status: 'NEW',
      } as ListDataLogQuery);
      const where = dataLogEntry.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [
          { ownerId: caller.id },
          { archivedAt: null },
          { source: 'NAUKRI' },
          { status: 'NEW' },
        ],
      });
      expect(dataLogEntry.count).toHaveBeenCalledWith({ where });
    });

    it('has only the scope and archive terms with no filters, newest first', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([]);
      dataLogEntry.count.mockResolvedValue(0);
      await service.list(caller, { page: 3, pageSize: 10 } as ListDataLogQuery);
      const args = dataLogEntry.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        AND: [{ ownerId: caller.id }, { archivedAt: null }],
      });
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.skip).toBe(20);
      expect(args.take).toBe(10);
    });

    it('adds the search term, and the Owner is bound to their agency', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([]);
      dataLogEntry.count.mockResolvedValue(0);
      await service.list(owner, {
        page: 1,
        pageSize: 20,
        q: 'Deepa',
      } as ListDataLogQuery);
      const and = dataLogEntry.findMany.mock.calls[0][0].where.AND;
      expect(and).toContainEqual({ owner: { agencyId: owner.agencyId } });
      expect(and).toContainEqual(dataLogSearch('Deepa'));
    });

    it('returns an empty page past the end with the total', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([]);
      dataLogEntry.count.mockResolvedValue(3);
      const page = await service.list(caller, {
        page: 5,
        pageSize: 20,
      } as ListDataLogQuery);
      expect(page).toEqual({ items: [], total: 3, page: 5, pageSize: 20 });
    });

    it('gives a Recruiter nothing to read', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findMany.mockResolvedValue([]);
      dataLogEntry.count.mockResolvedValue(0);
      await service.list({ ...caller, role: 'RECRUITER' }, {
        page: 1,
        pageSize: 20,
      } as ListDataLogQuery);
      const and = dataLogEntry.findMany.mock.calls[0][0].where.AND;
      expect(and[0]).toEqual({ id: { in: [] } });
    });
  });

  describe('dataLogSearch', () => {
    it('leaves the phone out for text mixed with digits', () => {
      expect(dataLogSearch('abc123')).toEqual({
        OR: [
          { name: { contains: 'abc123', mode: 'insensitive' } },
          { remark: { contains: 'abc123', mode: 'insensitive' } },
        ],
      });
    });

    it('adds the phone term from three digits, not from two', () => {
      expect(dataLogSearch('12').OR).toHaveLength(2);
      expect(dataLogSearch('123').OR).toContainEqual({
        phone: { contains: '123' },
      });
    });
  });

  describe('findOne', () => {
    it('reads the row by id inside the scope, archived or not, with ISO timestamps and a date-only follow-up', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(
        row({ archivedAt: new Date('2026-11-05T06:00:00.000Z') }),
      );
      const res = await service.findOne(caller, id);
      expect(dataLogEntry.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id }, { ownerId: caller.id }],
      });
      expect(res).toMatchObject({
        createdAt: '2026-11-01T05:00:00.000Z',
        archivedAt: '2026-11-05T06:00:00.000Z',
        nextFollowUpOn: '2026-11-10',
      });
    });

    it('answers a missing follow-up date as null', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(row({ nextFollowUpOn: null }));
      expect((await service.findOne(caller, id)).nextFollowUpOn).toBeNull();
    });
  });

  describe('create', () => {
    it('rethrows an error that is not a unique violation unchanged', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      const boom = new Error('db down');
      dataLogEntry.create.mockRejectedValue(boom);
      await expect(service.create(caller, dto)).rejects.toBe(boom);
    });

    it('stores a null follow-up as null and leaves an omitted one to the default', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      dataLogEntry.create.mockResolvedValue(row());
      await service.create(caller, { ...dto, nextFollowUpOn: null });
      expect(
        dataLogEntry.create.mock.calls[0][0].data.nextFollowUpOn,
      ).toBeNull();
      const { nextFollowUpOn: _omitted, ...without } = dto;
      await service.create(caller, without);
      expect(
        dataLogEntry.create.mock.calls[1][0].data.nextFollowUpOn,
      ).toBeUndefined();
    });

    it('takes the owner from the session, not from the body', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      dataLogEntry.create.mockResolvedValue(row());
      await service.create(caller, {
        ...dto,
        ownerId: 'someone-else',
      } as never);
      expect(dataLogEntry.create.mock.calls[0][0].data.ownerId).toBe(caller.id);
    });
  });

  describe('update', () => {
    it('refuses a phone another of the owner’s rows has (409) and writes nothing', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.update(caller, id, { phone: '+919876543210' }),
      ).rejects.toThrow(new ConflictException(DATA_LOG_PHONE_TAKEN));
      expect(dataLogEntry.findFirst.mock.calls[1][0].where).toEqual({
        ownerId: caller.id,
        phone: '+919876543210',
        id: { not: id },
      });
      expect(dataLogEntry.updateMany).not.toHaveBeenCalled();
    });

    it('checks the phone against the row’s owner, so a Manager editing is not mixed up with the owner', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: 'tl-owner' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(row());
      dataLogEntry.updateMany.mockResolvedValue({ count: 1 });
      await service.update(owner, id, { phone: dto.phone });
      expect(dataLogEntry.findFirst.mock.calls[1][0].where.ownerId).toBe(
        'tl-owner',
      );
    });

    it('skips the phone check when the body has no phone', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce(row({ remark: 'call later' }));
      dataLogEntry.updateMany.mockResolvedValue({ count: 1 });
      const res = await service.update(caller, id, { remark: 'call later' });
      // the active read and the final re-read only: no uniqueness query between them
      expect(dataLogEntry.findFirst).toHaveBeenCalledTimes(2);
      const data = dataLogEntry.updateMany.mock.calls[0][0].data;
      expect(data.remark).toBe('call later');
      expect(data.nextFollowUpOn).toBeUndefined();
      expect(res.remark).toBe('call later');
    });

    it('maps a lost race on the phone index to the 409 sentence', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst
        .mockResolvedValueOnce({ id, ownerId: caller.id })
        .mockResolvedValueOnce(null);
      dataLogEntry.updateMany.mockRejectedValue(unique());
      await expect(
        service.update(caller, id, { phone: '9000000000' }),
      ).rejects.toThrow(new ConflictException(DATA_LOG_PHONE_TAKEN));
    });

    it('rethrows another error from the write unchanged', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValueOnce({ id, ownerId: caller.id });
      const boom = new Error('db down');
      dataLogEntry.updateMany.mockRejectedValue(boom);
      await expect(service.update(caller, id, { remark: 'x' })).rejects.toBe(
        boom,
      );
    });

    it('is 404 without a second read when the archive raced the write', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValueOnce({ id, ownerId: caller.id });
      dataLogEntry.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.update(caller, id, { remark: 'x' })).rejects.toThrow(
        new NotFoundException('This data log row was not found.'),
      );
      expect(dataLogEntry.findFirst).toHaveBeenCalledTimes(1);
    });
  });

  describe('archive', () => {
    it('is 404 and never writes for a row outside the scope', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValue(null);
      await expect(
        service.archive({ ...caller, role: 'RECRUITER' }, id),
      ).rejects.toThrow(NotFoundException);
      expect(dataLogEntry.updateMany).not.toHaveBeenCalled();
    });

    it('guards the write by archivedAt null, so a racing second archive is 404', async () => {
      const { service, dataLogEntry } = setup();
      dataLogEntry.findFirst.mockResolvedValueOnce({ id, ownerId: caller.id });
      dataLogEntry.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(dataLogEntry.updateMany.mock.calls[0][0].where).toEqual({
        id,
        archivedAt: null,
      });
    });
  });
});
