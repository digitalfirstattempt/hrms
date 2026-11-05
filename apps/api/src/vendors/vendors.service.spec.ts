import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '@fa/shared';
import { VENDOR_LOGIN_IS_STAFF_EMAIL } from '../auth/login-identity.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { ListVendorsQuery } from './dto/list-vendors.query.js';
import type {
  CreateVendorLoginDto,
  ResetVendorLoginDto,
} from './dto/vendor-login.dto.js';
import {
  LOGIN_EMAIL_TAKEN,
  LOGIN_EXISTS,
  NO_LOGIN,
  ownerIdFor,
  parseVendorCode,
  vendorListSql,
  vendorListWhere,
  vendorOrderBy,
  VendorsService,
} from './vendors.service.js';

// The argon2 hash is slow and not what these tests are about: a stand-in that never equals the
// plain password lets the tests check that only the hash is stored.
vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn(async (password: string) => `hashed:${password}`),
}));

const boss = { id: 'boss-1', role: 'BOSS' as const };
const manager = { id: 'mgr-1', role: 'MANAGER' as const };
const accounts = { id: 'acc-1', role: 'ACCOUNTS' as const };

const row = {
  id: 'v-1',
  code: 7,
  name: 'Deepa Staffing',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: '9876543210',
  contactEmail: null,
  gstin: null,
  payoutTerms: null,
  status: 'ACTIVE' as const,
  owner: { id: manager.id, name: 'Deepa', role: 'MANAGER' as const },
  _count: { candidates: 3 },
  createdAt: new Date('2026-10-10T12:30:00.000Z'),
  archivedAt: null,
};

describe('parseVendorCode', () => {
  it.each([
    ['VEN-0001', 1],
    ['ven 12', 12],
    ['0007', 7],
    ['42', 42],
  ])('reads %s as %i', (q, code) => {
    expect(parseVendorCode(q)).toBe(code);
  });

  it.each(['Deepa', 'VEN-', '1234567890', 'CLI-0001'])(
    'does not read %s as a code',
    (q) => {
      expect(parseVendorCode(q)).toBeNull();
    },
  );
});

describe('ownerIdFor', () => {
  it('lets the Owner name a manager, keep the current one, or default to themselves', () => {
    expect(ownerIdFor(boss, 'mgr-2')).toBe('mgr-2');
    expect(ownerIdFor(boss, undefined, 'mgr-3')).toBe('mgr-3');
    expect(ownerIdFor(boss, undefined)).toBe(boss.id);
  });

  it('gives a Manager their own vendors and refuses naming someone else', () => {
    expect(ownerIdFor(manager, undefined, 'mgr-9')).toBe(manager.id);
    expect(ownerIdFor(manager, manager.id)).toBe(manager.id);
    expect(() => ownerIdFor(manager, 'mgr-2')).toThrow(ForbiddenException);
  });
});

describe('VendorsService', () => {
  const vendor = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  };
  const user = { findFirst: vi.fn() };
  const queryRaw = vi.fn();
  const tx = { vendor, $queryRaw: queryRaw };
  const prisma = {
    vendor,
    user,
    // The array form (list: findMany + count) and the callback form (update: lock, then write).
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  } as unknown as PrismaService;
  let service: VendorsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VendorsService(prisma);
  });

  const query = (extra: Partial<ListVendorsQuery> = {}) =>
    Object.assign(
      { page: 1, pageSize: 20, sort: 'name' as const },
      extra,
    ) as ListVendorsQuery;

  it('lists with the caller’s scope, hides archived and counts non-archived candidates', async () => {
    vendor.findMany.mockResolvedValue([row]);
    vendor.count.mockResolvedValue(1);
    const page = await service.list(manager, query());
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(page.items[0]).toMatchObject({
      code: 7,
      candidatesCount: 3,
      createdAt: '2026-10-10T12:30:00.000Z',
      archivedAt: null,
    });
    const args = vendor.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [{ ownerId: manager.id }, { archivedAt: null }],
    });
    expect(args.take).toBe(20);
    // The count and the page use the same filter.
    expect(vendor.count).toHaveBeenCalledWith({ where: args.where });
    expect(args.select._count).toEqual({
      select: { candidates: { where: { archivedAt: null } } },
    });
  });

  it('the Owner and Accounts list every vendor', async () => {
    vendor.findMany.mockResolvedValue([]);
    vendor.count.mockResolvedValue(0);
    for (const caller of [boss, accounts]) {
      await service.list(caller, query());
      expect(vendor.findMany.mock.calls.at(-1)?.[0].where).toEqual({
        AND: [{}, { archivedAt: null }],
      });
    }
  });

  it('searches phone digits only when q looks like a number', async () => {
    vendor.findMany.mockResolvedValue([]);
    vendor.count.mockResolvedValue(0);
    await service.list(boss, query({ q: '+91 98765-43210' }));
    const or = vendor.findMany.mock.calls[0][0].where.AND[2].OR;
    expect(or).toContainEqual({ contactPhone: { contains: '9876543210' } });
    await service.list(boss, query({ q: 'Deepa' }));
    const text = vendor.findMany.mock.calls[1][0].where.AND[2].OR;
    expect(JSON.stringify(text)).not.toContain('contactPhone');
  });

  it('a record outside the scope is a 404, for reads and for writes', async () => {
    vendor.findFirst.mockResolvedValue(null);
    await expect(service.findOne(manager, 'v-9')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.update(manager, 'v-9', { city: 'X' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.archive(manager, 'v-9')).rejects.toThrow(
      NotFoundException,
    );
    // Writes look for an active vendor inside the scope.
    expect(vendor.findFirst.mock.calls[1][0].where).toEqual({
      AND: [{ id: 'v-9' }, { archivedAt: null }, { ownerId: manager.id }],
    });
  });

  describe('archive', () => {
    it('archives only a vendor still active and returns the re-read row', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendor.updateMany.mockResolvedValue({ count: 1 });
      vendor.findUniqueOrThrow.mockResolvedValue(row);
      const res = await service.archive(manager, 'v-1');
      expect(res.id).toBe('v-1');
      expect(vendor.updateMany).toHaveBeenCalledWith({
        where: { id: 'v-1', archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(vendor.update).not.toHaveBeenCalled();
    });

    it('a vendor archived in between (a second archive at once) is a 404 and is not re-read', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendor.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(manager, 'v-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(vendor.findUniqueOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    beforeEach(() => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);
      vendor.update.mockResolvedValue(row);
    });

    it('a Manager edit leaves ownerId out of the write unless the body names it', async () => {
      await service.update(manager, 'v-1', { city: 'Delhi' });
      const data = vendor.update.mock.calls[0][0].data;
      expect(data).toEqual({ city: 'Delhi', ownerId: undefined });
      expect(user.findFirst).not.toHaveBeenCalled();
    });

    it('the Owner moves a vendor only when the body names a manager', async () => {
      user.findFirst.mockResolvedValue({ id: 'mgr-2' });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);
      await service.update(boss, 'v-1', { ownerId: 'mgr-2' });
      expect(vendor.update.mock.calls[0][0].data).toMatchObject({
        ownerId: 'mgr-2',
      });
    });

    it('locks the vendor row before it writes', async () => {
      await service.update(manager, 'v-1', { city: 'Delhi' });
      expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        vendor.update.mock.invocationCallOrder[0],
      );
    });

    it('a vendor archived before the lock is a 404 and nothing is written', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(
        service.update(manager, 'v-1', { city: 'Delhi' }),
      ).rejects.toThrow(NotFoundException);
      expect(vendor.update).not.toHaveBeenCalled();
    });

    it('a vendor given to another manager after the scope check is a 409 and nothing is written', async () => {
      queryRaw.mockResolvedValue([{ ownerId: 'mgr-2' }]);
      await expect(
        service.update(manager, 'v-1', { ownerId: manager.id }),
      ).rejects.toThrow(ConflictException);
      expect(vendor.update).not.toHaveBeenCalled();
    });
  });

  it('create refuses an owner who is not an active Manager or the Owner (400)', async () => {
    user.findFirst.mockResolvedValue(null);
    const dto = {
      name: 'Deepa Staffing',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: '9876543210',
      ownerId: 'tl-1',
    } as CreateVendorDto;
    await expect(service.create(boss, dto)).rejects.toThrow(
      BadRequestException,
    );
    expect(user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'tl-1',
          role: { in: [...MANAGEMENT_ROLES] },
          archivedAt: null,
        },
      }),
    );
    expect(vendor.create).not.toHaveBeenCalled();
  });

  it('create stores the manager from the caller and the creator from the session', async () => {
    user.findFirst.mockResolvedValue({ id: manager.id });
    vendor.create.mockResolvedValue(row);
    await service.create(manager, {
      name: 'Deepa Staffing',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: '9876543210',
    } as CreateVendorDto);
    expect(vendor.create.mock.calls[0][0].data).toMatchObject({
      ownerId: manager.id,
      createdById: manager.id,
    });
  });
});

/** A service over its own Prisma mocks, so each test sets exactly the rows it needs. */
function makeService() {
  const db = {
    vendor: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
    vendorUser: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ ownerId: manager.id }]),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (t: typeof db) => unknown)(db)
      : Promise.all(arg as unknown[]),
  );
  return {
    db,
    service: new VendorsService(db as unknown as PrismaService),
  };
}

const editable = { id: 'v-1', ownerId: manager.id };
const loginDto = {
  email: 'contact@agency.example',
  password: 'agency-pass-1',
} as CreateVendorLoginDto;

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });
}

describe('VendorsService: portal login (T-701)', () => {
  describe('createLogin', () => {
    it('refuses an email that belongs to a staff member, before looking at vendor logins', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.user.findFirst.mockResolvedValueOnce({ id: 'staff-1' });
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        new ConflictException(VENDOR_LOGIN_IS_STAFF_EMAIL),
      );
      expect(db.vendorUser.findFirst).not.toHaveBeenCalled();
      expect(db.vendorUser.create).not.toHaveBeenCalled();
    });

    it('a vendor that already has a login gets the one-login sentence and no second login', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.vendorUser.findFirst.mockResolvedValueOnce({ vendorId: 'v-1' });
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        new ConflictException(LOGIN_EXISTS),
      );
      expect(db.vendorUser.create).not.toHaveBeenCalled();
    });

    it('an email another vendor already signs in with is a 409 for this vendor', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.vendorUser.findFirst.mockResolvedValueOnce({ vendorId: 'v-2' });
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        new ConflictException(LOGIN_EMAIL_TAKEN),
      );
      expect(db.vendorUser.create).not.toHaveBeenCalled();
    });

    it('stores only the password hash, with the creator from the session, then returns the vendor', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst
        .mockResolvedValueOnce(editable)
        .mockResolvedValueOnce(row);
      db.vendorUser.create.mockResolvedValue({ id: 'vu-1' });
      const res = await service.createLogin(boss, 'v-1', loginDto);
      expect(db.vendorUser.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [{ vendorId: 'v-1' }, { email: 'contact@agency.example' }],
          },
        }),
      );
      const data = db.vendorUser.create.mock.calls[0][0].data;
      expect(data).toEqual({
        vendorId: 'v-1',
        email: 'contact@agency.example',
        passwordHash: 'hashed:agency-pass-1',
        createdById: boss.id,
      });
      expect(JSON.stringify(data)).not.toContain('"password":');
      expect(res.id).toBe('v-1');
    });

    it('a lost race for the vendor’s one login gets the one-login sentence', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst
        .mockResolvedValueOnce(editable)
        .mockResolvedValueOnce(row);
      db.vendorUser.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'vu-1' });
      db.vendorUser.create.mockRejectedValue(uniqueViolation());
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        new ConflictException(LOGIN_EXISTS),
      );
    });

    it('a lost race for the email (not the vendor) gets the email sentence', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.vendorUser.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      db.vendorUser.create.mockRejectedValue(uniqueViolation());
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        new ConflictException(LOGIN_EMAIL_TAKEN),
      );
    });

    it('rethrows a database error that is not a unique violation', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.vendorUser.create.mockRejectedValue(new Error('connection lost'));
      await expect(service.createLogin(boss, 'v-1', loginDto)).rejects.toThrow(
        'connection lost',
      );
    });

    it('a vendor out of the caller’s scope is a 404 and no login is checked or made', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.createLogin(manager, 'v-9', loginDto),
      ).rejects.toThrow(NotFoundException);
      expect(db.user.findFirst).not.toHaveBeenCalled();
      expect(db.vendorUser.create).not.toHaveBeenCalled();
    });
  });

  describe('resetLogin', () => {
    it('sets the new hash on the vendor’s login and returns the vendor', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst
        .mockResolvedValueOnce(editable)
        .mockResolvedValueOnce(row);
      db.vendorUser.updateMany.mockResolvedValue({ count: 1 });
      const dto = { password: 'new-password-9' } as ResetVendorLoginDto;
      const res = await service.resetLogin(manager, 'v-1', dto);
      expect(db.vendorUser.updateMany).toHaveBeenCalledWith({
        where: { vendorId: 'v-1' },
        data: { passwordHash: 'hashed:new-password-9' },
      });
      expect(res.id).toBe('v-1');
    });

    it('a vendor with no login is a 404 with the no-login sentence', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(editable);
      db.vendorUser.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.resetLogin(manager, 'v-1', {
          password: 'new-password-9',
        } as ResetVendorLoginDto),
      ).rejects.toThrow(new NotFoundException(NO_LOGIN));
    });

    it('a vendor out of scope is a 404 and no password is written', async () => {
      const { db, service } = makeService();
      db.vendor.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.resetLogin(manager, 'v-9', {
          password: 'new-password-9',
        } as ResetVendorLoginDto),
      ).rejects.toThrow(NotFoundException);
      expect(db.vendorUser.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('VendorsService: ownership on create and update', () => {
  it('the Owner creating a vendor with no manager named makes themselves the manager', async () => {
    const { db, service } = makeService();
    db.user.findFirst.mockResolvedValue({ id: boss.id });
    db.vendor.create.mockResolvedValue(row);
    await service.create(boss, {
      name: 'Deepa Staffing',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: '9876543210',
    } as CreateVendorDto);
    expect(db.vendor.create.mock.calls[0][0].data).toMatchObject({
      ownerId: boss.id,
      createdById: boss.id,
    });
  });

  it('a Manager may not give a new vendor to another manager (403) and nothing is written', async () => {
    const { db, service } = makeService();
    await expect(
      service.create(manager, {
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        ownerId: 'mgr-2',
      } as CreateVendorDto),
    ).rejects.toThrow(ForbiddenException);
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.vendor.create).not.toHaveBeenCalled();
  });

  it('the Owner moving a vendor to a manager who is not active is a 400 and nothing is written', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValueOnce(editable);
    db.user.findFirst.mockResolvedValue(null);
    await expect(
      service.update(boss, 'v-1', { ownerId: 'tl-1' }),
    ).rejects.toThrow(BadRequestException);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.vendor.update).not.toHaveBeenCalled();
  });

  it('the Owner editing without naming a manager keeps the stored one', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValueOnce({ id: 'v-1', ownerId: 'mgr-7' });
    db.$queryRaw.mockResolvedValue([{ ownerId: 'mgr-7' }]);
    db.vendor.update.mockResolvedValue(row);
    await service.update(boss, 'v-1', { city: 'Pune' });
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.vendor.update.mock.calls[0][0].data.ownerId).toBeUndefined();
  });

  it('a Manager naming another manager on edit is a 403 before the row lock', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValueOnce(editable);
    await expect(
      service.update(manager, 'v-1', { ownerId: 'mgr-2' }),
    ).rejects.toThrow(ForbiddenException);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('the row lock finds the vendor archived in between and answers 404', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValueOnce(editable);
    db.$queryRaw.mockResolvedValue([]);
    await expect(
      service.update(manager, 'v-1', { city: 'Delhi' }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('VendorsService: list filters, sort and paging', () => {
  it.each([
    ['name', { name: 'asc' }],
    ['-name', { name: 'desc' }],
    ['code', { code: 'asc' }],
    ['-code', { code: 'desc' }],
    ['createdAt', { createdAt: 'asc' }],
    ['-createdAt', { createdAt: 'desc' }],
  ] as const)('sort %s orders by the allow-listed column', (sort, expected) => {
    expect(vendorOrderBy(sort)).toEqual(expected);
  });

  it('list orders by the sort then id, and pages by skip and take', async () => {
    const { db, service } = makeService();
    const findMany = vi.fn().mockResolvedValue([]);
    const count = vi.fn().mockResolvedValue(0);
    Object.assign(db.vendor, { findMany, count });
    await service.list(boss, {
      page: 3,
      pageSize: 10,
      sort: '-createdAt',
    } as ListVendorsQuery);
    const args = findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
  });

  it('applies the status and owner filters on top of the scope', () => {
    const where = vendorListWhere(boss, {
      status: 'ACTIVE',
      ownerId: 'mgr-2',
    } as Parameters<typeof vendorListWhere>[1]);
    expect(where).toEqual({
      AND: [
        {},
        { archivedAt: null },
        { status: 'ACTIVE' },
        { ownerId: 'mgr-2' },
      ],
    });
  });

  it('a code search matches the number and the name, and does not read a code as a phone', () => {
    const where = vendorListWhere(boss, {
      q: 'VEN-0001',
    } as Parameters<typeof vendorListWhere>[1]);
    const or = (where as { AND: unknown[] }).AND[2] as { OR: unknown[] };
    expect(or.OR).toContainEqual({ code: 1 });
    expect(or.OR).toContainEqual({
      name: { contains: 'VEN-0001', mode: 'insensitive' },
    });
    expect(JSON.stringify(or.OR)).not.toContain('contactPhone');
  });

  it('a Team Lead or Recruiter sees no vendors at all', () => {
    const where = vendorListWhere({ id: 'tl-1', role: 'TL' }, {
      q: undefined,
    } as Parameters<typeof vendorListWhere>[1]);
    expect((where as { AND: unknown[] }).AND[0]).toEqual({
      id: { in: [] },
    });
  });
});

describe('VendorsService: reads and response shape', () => {
  it('findOne reads with the caller’s scope and selects no password hash', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValue(row);
    await service.findOne(manager, 'v-1');
    const args = db.vendor.findFirst.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [{ id: 'v-1' }, { ownerId: manager.id }],
    });
    expect(JSON.stringify(args.select)).not.toContain('passwordHash');
    expect(args.select.login).toEqual({
      select: { email: true, createdAt: true },
    });
  });

  it('maps the login and a set agreement into the response, and an archived vendor keeps archivedAt', async () => {
    const { db, service } = makeService();
    const archivedAt = new Date('2026-10-20T08:00:00.000Z');
    db.vendor.findFirst.mockResolvedValue({
      ...row,
      login: {
        email: 'contact@agency.example',
        createdAt: new Date('2026-10-11T09:00:00.000Z'),
      },
      agreementFileName: 'Deepa-agreement.pdf',
      agreementMimeType: 'application/pdf',
      agreementSizeBytes: 2048,
      agreementUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
      archivedAt,
    });
    const res = await service.findOne(boss, 'v-1');
    expect(res.login).toEqual({
      email: 'contact@agency.example',
      createdAt: '2026-10-11T09:00:00.000Z',
    });
    expect(res.agreement).toEqual({
      fileName: 'Deepa-agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      uploadedAt: '2026-10-12T10:00:00.000Z',
    });
    expect(res.archivedAt).toBe('2026-10-20T08:00:00.000Z');
  });

  it('a stored agreement type the code does not know is a server error, not a silent null', async () => {
    const { db, service } = makeService();
    db.vendor.findFirst.mockResolvedValue({
      ...row,
      agreementFileName: 'Deepa-agreement.docx',
      agreementMimeType: 'application/msword',
      agreementSizeBytes: 2048,
      agreementUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
    });
    await expect(service.findOne(boss, 'v-1')).rejects.toThrow(
      'unknown agreement type',
    );
  });
});

describe('vendorListSql: the SQL twin of vendorListWhere (T-707)', () => {
  it('writes the same filters as SQL with the search values bound, not inlined', () => {
    const sql = vendorListSql(boss, {
      status: 'ACTIVE',
      ownerId: 'mgr-2',
      q: 'VEN-0001',
    } as Parameters<typeof vendorListSql>[1]);
    expect(sql.sql).toContain('"archivedAt" IS NULL');
    expect(sql.sql).toContain('"status"::text =');
    expect(sql.sql).toContain('"ownerId" =');
    expect(sql.sql).toContain('"name" ILIKE');
    expect(sql.sql).toContain('"code" =');
    expect(sql.sql).not.toContain('contactPhone');
    expect(sql.values).toEqual(
      expect.arrayContaining(['ACTIVE', 'mgr-2', '%VEN-0001%', 1]),
    );
  });

  it('a Manager is scoped to their own vendors and a Recruiter matches nothing', () => {
    const mine = vendorListSql(
      manager,
      {} as Parameters<typeof vendorListSql>[1],
    );
    expect(mine.sql).toContain('"ownerId" =');
    expect(mine.values).toContain(manager.id);
    const none = vendorListSql(
      { id: 'rec-1', role: 'RECRUITER' },
      {} as Parameters<typeof vendorListSql>[1],
    );
    expect(none.sql).toContain('FALSE');
  });

  it('a phone-like search adds the digits LIKE match', () => {
    const sql = vendorListSql(boss, {
      q: '+91 98765-43210',
    } as Parameters<typeof vendorListSql>[1]);
    expect(sql.sql).toContain('"contactPhone" LIKE');
    expect(sql.values).toContain('%9876543210%');
  });
});
