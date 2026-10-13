import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { ListVendorsQuery } from './dto/list-vendors.query.js';
import {
  ownerIdFor,
  parseVendorCode,
  VendorsService,
} from './vendors.service.js';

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
  };
  const user = { findFirst: vi.fn() };
  const prisma = {
    vendor,
    user,
    $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)),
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
