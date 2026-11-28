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
import type { VendorDocumentsService } from './vendor-documents.service.js';
import {
  LOGIN_EMAIL_TAKEN,
  LOGIN_EXISTS,
  NO_LOGIN,
  ownerIdFor,
  parseVendorCode,
  vendorListSql,
  VendorsService,
} from './vendors.service.js';

const boss = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'boss-1',
  role: 'BOSS' as const,
};
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'mgr-1',
  role: 'MANAGER' as const,
};
const accounts = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'acc-1',
  role: 'ACCOUNTS' as const,
};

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
  payoutKind: null,
  payoutBasisPoints: null,
  payoutFlatPaise: null,
  payoutDays: null,
  replacementDays: 90,
  specialties: ['BFSI' as const, 'IT' as const],
  preferredCities: ['Pune', 'Mumbai'],
  sourcingCapacity: 40,
  agreementFileName: null,
  agreementMimeType: null,
  agreementSizeBytes: null,
  agreementUploadedAt: null,
  status: 'ACTIVE' as const,
  owner: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: manager.id,
    name: 'Deepa',
    role: 'MANAGER' as const,
  },
  _count: { candidates: 3 },
  statusChanges: [],
  logins: [],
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

describe('vendorListSql', () => {
  it('builds SQL filters for scope, status, ownerId, and search queries', () => {
    const sql1 = vendorListSql(boss, {
      status: 'ACTIVE',
      ownerId: 'mgr-1',
      q: 'VEN-0005',
    });
    expect(sql1.sql).toContain('"status"::text =');
    expect(sql1.sql).toContain('"ownerId" =');
    expect(sql1.sql).toContain('"code" =');

    const sql2 = vendorListSql(manager, {
      q: '+91 98765-43210',
    });
    expect(sql2.sql).toContain('"contactPhone" LIKE');

    const sql3 = vendorListSql(boss, {});
    expect(sql3.sql).toContain('"archivedAt" IS NULL');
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
  // Custom vendor fields (T-2423): none hidden unless a test says so; see vendors.custom-fields.spec.ts.
  const customField = { findMany: vi.fn() };
  // What is owed and paid to each vendor (T-702): none unless a test says so.
  const vendorPayout = { groupBy: vi.fn() };
  const vendorUser = {
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  };
  const vendorStatusChange = {
    findFirst: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  };
  // How many documents are due per vendor (T-885): none unless a test says so.
  const vendorDocument = { groupBy: vi.fn() };
  // How many requests wait on staff per vendor (T-1011): none unless a test says so.
  const vendorDocumentRequest = { groupBy: vi.fn() };
  // The agreement in force and each vendor's latest acceptance (T-1742): version 1, nobody accepted, unless a test says so.
  const vendorAgreementTerm = { findFirst: vi.fn() };
  const vendorAgreementAcceptance = { groupBy: vi.fn() };
  const documents = {
    ensure: vi.fn().mockResolvedValue(undefined),
    flagChanged: vi.fn().mockResolvedValue(undefined),
  };
  const vendorVerificationEvent = { create: vi.fn() };
  const queryRaw = vi.fn();
  const tx = {
    vendor,
    vendorUser,
    vendorStatusChange,
    vendorVerificationEvent,
    $queryRaw: queryRaw,
  };
  const prisma = {
    vendor,
    customField,
    vendorPayout,
    vendorDocument,
    vendorDocumentRequest,
    vendorAgreementTerm,
    vendorAgreementAcceptance,
    user,
    vendorUser,
    vendorStatusChange,
    // The array form (list: findMany + count) and the callback form (update: lock, then write).
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  } as unknown as PrismaService;
  let service: VendorsService;

  beforeEach(() => {
    vi.clearAllMocks();
    customField.findMany.mockResolvedValue([]);
    vendorPayout.groupBy.mockResolvedValue([]);
    vendorDocument.groupBy.mockResolvedValue([]);
    vendorDocumentRequest.groupBy.mockResolvedValue([]);
    vendorAgreementTerm.findFirst.mockResolvedValue(null);
    vendorAgreementAcceptance.groupBy.mockResolvedValue([]);
    service = new VendorsService(
      prisma,
      documents as unknown as VendorDocumentsService,
    );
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

  it('reviewDue keeps vendors with a document due today and counts them (D-249)', async () => {
    vendor.findMany.mockResolvedValue([row]);
    vendor.count.mockResolvedValue(1);
    vendorDocument.groupBy.mockResolvedValue([
      { vendorId: row.id, _count: { _all: 2 } },
    ]);
    const page = await service.list(boss, query({ reviewDue: true }));
    expect(page.items[0].documentsDueCount).toBe(2);
    const where = vendor.findMany.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({
      documents: { some: { dueOn: { lte: expect.any(Date) } } },
    });
  });

  it('shows the agreement state of each vendor from one grouped query (T-1742)', async () => {
    vendor.findMany.mockResolvedValue([
      row,
      { ...row, id: 'v-2' },
      { ...row, id: 'v-3' },
    ]);
    vendor.count.mockResolvedValue(3);
    vendorAgreementTerm.findFirst.mockResolvedValue({ version: 2 });
    vendorAgreementAcceptance.groupBy.mockResolvedValue([
      { vendorId: row.id, _max: { version: 2 } },
      { vendorId: 'v-2', _max: { version: 1 } },
    ]);
    const page = await service.list(boss, query());
    expect(page.items.map((i) => i.agreementState)).toEqual([
      'ACTIVE',
      'REACCEPTANCE_PENDING',
      'ACCEPTANCE_PENDING',
    ]);
    expect(vendorAgreementAcceptance.groupBy).toHaveBeenCalledTimes(1);
  });

  it('filesWaiting keeps vendors with a Submitted request and counts them in one grouped query (D-571)', async () => {
    vendor.findMany.mockResolvedValue([row]);
    vendor.count.mockResolvedValue(1);
    vendorDocumentRequest.groupBy.mockResolvedValue([
      { vendorId: row.id, _count: { _all: 3 } },
    ]);
    const page = await service.list(boss, query({ filesWaiting: true }));
    expect(page.items[0].filesWaitingCount).toBe(3);
    expect(vendorDocumentRequest.groupBy).toHaveBeenCalledTimes(1);
    expect(vendorDocumentRequest.groupBy.mock.calls[0][0].where).toEqual({
      vendorId: { in: [row.id] },
      status: 'SUBMITTED',
    });
    const where = vendor.findMany.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({
      documentRequests: { some: { status: 'SUBMITTED' } },
    });
  });

  it('the Owner and Accounts list every vendor', async () => {
    vendor.findMany.mockResolvedValue([]);
    vendor.count.mockResolvedValue(0);
    for (const caller of [boss, accounts]) {
      await service.list(caller, query());
      expect(vendor.findMany.mock.calls.at(-1)?.[0].where).toEqual({
        AND: [
          { agencyId: '00000000-0000-4000-8000-000000000001' },
          { archivedAt: null },
        ],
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
    await service.list(boss, query({ q: 'VEN-0007' }));
    const codeMatch = vendor.findMany.mock.calls[2][0].where.AND[2].OR;
    expect(codeMatch).toContainEqual({ code: 7 });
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

    it('makes the GST document due when the GSTIN changes, in the same transaction (D-250)', async () => {
      queryRaw.mockResolvedValue([{ ownerId: manager.id, gstin: null }]);
      await service.update(manager, 'v-1', { gstin: '29ABCDE1234F1Z5' });
      expect(documents.flagChanged).toHaveBeenCalledWith(
        tx,
        'v-1',
        'GST',
        manager.id,
        expect.stringContaining('29ABCDE1234F1Z5'),
      );
    });

    it('leaves the GST document alone when the GSTIN is unchanged or not in the body', async () => {
      queryRaw.mockResolvedValue([
        { ownerId: manager.id, gstin: '29ABCDE1234F1Z5' },
      ]);
      await service.update(manager, 'v-1', { gstin: '29ABCDE1234F1Z5' });
      await service.update(manager, 'v-1', { city: 'Delhi' });
      expect(documents.flagChanged).not.toHaveBeenCalled();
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
          agencyId: boss.agencyId,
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
      registrationSource: 'STAFF',
      verificationStatus: 'PENDING_REVIEW',
    });
    // The submission is logged in the same transaction (T-846, D-295).
    expect(vendorVerificationEvent.create.mock.calls[0][0].data).toMatchObject({
      kind: 'SUBMITTED',
      toStatus: 'PENDING_REVIEW',
      actorId: manager.id,
    });
  });

  describe('createLogin', () => {
    const loginDto = {
      email: 'vendor@agency.example',
      password: 'password123',
    };

    it('refuses to create login if vendor is not found or out of scope (404)', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.createLogin(manager, 'v-missing', loginDto),
      ).rejects.toThrow(NotFoundException);
      expect(vendorUser.create).not.toHaveBeenCalled();
    });

    it('refuses to use a staff email for vendor login with 409', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      // user.findFirst finds a staff member with this email
      user.findFirst.mockResolvedValue({ id: 'staff-1' });

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow(new ConflictException(VENDOR_LOGIN_IS_STAFF_EMAIL));
      expect(vendorUser.create).not.toHaveBeenCalled();
    });

    it('refuses if the vendor already has a portal login (409)', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      user.findFirst.mockResolvedValue(null); // not a staff email
      vendorUser.findFirst.mockResolvedValue({ vendorId: 'v-1', isMain: true }); // existing login for this vendor

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow(new ConflictException(LOGIN_EXISTS));
      expect(vendorUser.create).not.toHaveBeenCalled();
    });

    it('refuses if the email is already used by another vendor (409)', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      user.findFirst.mockResolvedValue(null);
      vendorUser.findFirst.mockResolvedValue({ vendorId: 'v-other' }); // email taken by another vendor

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow(new ConflictException(LOGIN_EMAIL_TAKEN));
      expect(vendorUser.create).not.toHaveBeenCalled();
    });

    it('creates vendor login and returns findOne response on success', async () => {
      vendor.findFirst
        .mockResolvedValueOnce({ id: 'v-1', ownerId: manager.id }) // editable()
        .mockResolvedValueOnce({
          ...row,
          logins: [
            {
              email: 'vendor@agency.example',
              createdAt: new Date('2026-10-15T10:00:00Z'),
            },
          ],
        }); // findOne()
      user.findFirst.mockResolvedValue(null);
      vendorUser.findFirst.mockResolvedValue(null);
      vendorUser.create.mockResolvedValue({ id: 'vu-1' });

      const res = await service.createLogin(manager, 'v-1', loginDto);

      expect(vendorUser.create).toHaveBeenCalledWith({
        data: {
          vendorId: 'v-1',
          email: 'vendor@agency.example',
          passwordHash: expect.any(String),
          isMain: true,
          createdById: manager.id,
        },
        select: { id: true },
      });
      expect(res.login).toEqual({
        email: 'vendor@agency.example',
        createdAt: '2026-10-15T10:00:00.000Z',
      });
    });

    it('handles unique constraint race condition when vendor login is taken (409)', async () => {
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      }); // editable()
      user.findFirst.mockResolvedValue(null);
      vendorUser.findFirst
        .mockResolvedValueOnce(null) // pre-check passes
        .mockResolvedValueOnce({ id: 'vu-existing' }); // race check finds vendor login taken

      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        { code: 'P2002', clientVersion: '5.x' },
      );
      vendorUser.create.mockRejectedValue(p2002Error);

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow(new ConflictException(LOGIN_EXISTS));
    });

    it('handles unique constraint race condition when email is taken by another vendor (409)', async () => {
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      }); // editable()
      user.findFirst.mockResolvedValue(null);
      vendorUser.findFirst
        .mockResolvedValueOnce(null) // pre-check passes
        .mockResolvedValueOnce(null); // race check does NOT find vendor login for this id -> email taken

      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        { code: 'P2002', clientVersion: '5.x' },
      );
      vendorUser.create.mockRejectedValue(p2002Error);

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow(new ConflictException(LOGIN_EMAIL_TAKEN));
    });

    it('rethrows non-unique database errors on vendorUser create', async () => {
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      }); // editable()
      user.findFirst.mockResolvedValue(null);
      vendorUser.findFirst.mockResolvedValue(null);
      vendorUser.create.mockRejectedValue(new Error('Database disk error'));

      await expect(
        service.createLogin(manager, 'v-1', loginDto),
      ).rejects.toThrow('Database disk error');
    });
  });

  describe('resetLogin', () => {
    const resetDto = { password: 'newPassword456' };

    it('refuses reset if vendor is not found or out of scope (404)', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.resetLogin(manager, 'v-missing', resetDto),
      ).rejects.toThrow(NotFoundException);
      expect(vendorUser.updateMany).not.toHaveBeenCalled();
    });

    it('refuses reset if vendor has no login yet (404)', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendorUser.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resetLogin(manager, 'v-1', resetDto),
      ).rejects.toThrow(new NotFoundException(NO_LOGIN));
    });

    it('successfully resets password and returns refreshed vendor', async () => {
      vendor.findFirst
        .mockResolvedValueOnce({ id: 'v-1', ownerId: manager.id }) // editable()
        .mockResolvedValueOnce({
          ...row,
          logins: [
            {
              email: 'vendor@agency.example',
              createdAt: new Date('2026-10-15T10:00:00Z'),
            },
          ],
        }); // findOne()
      vendorUser.updateMany.mockResolvedValue({ count: 1 });

      const res = await service.resetLogin(manager, 'v-1', resetDto);

      expect(vendorUser.updateMany).toHaveBeenCalledWith({
        where: { vendorId: 'v-1', isMain: true },
        data: { passwordHash: expect.any(String) },
      });
      expect(res.login?.email).toBe('vendor@agency.example');
    });
  });

  describe('suspend and reinstate (T-854, D-168)', () => {
    const suspendedRow = {
      ...row,
      status: 'SUSPENDED' as const,
      statusChanges: [
        {
          reason: 'Duplicate submissions.',
          fromStatus: 'ACTIVE' as const,
          createdAt: new Date('2026-11-03T05:00:00.000Z'),
          changedBy: {
            agencyId: '00000000-0000-4000-8000-000000000001',
            id: manager.id,
            name: 'Deepa',
            role: 'MANAGER' as const,
          },
        },
      ],
    };

    beforeEach(() => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
    });

    it('suspends: status, audit row and ended sessions in one transaction', async () => {
      queryRaw.mockResolvedValue([{ status: 'ACTIVE', ownerId: manager.id }]);
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      });
      vendor.findFirst.mockResolvedValueOnce(suspendedRow);
      const res = await service.suspend(manager, 'v-1', {
        reason: 'Duplicate submissions.',
      });
      expect(vendor.update).toHaveBeenCalledWith({
        where: { id: 'v-1' },
        data: { status: 'SUSPENDED' },
      });
      expect(vendorStatusChange.create).toHaveBeenCalledWith({
        data: {
          vendorId: 'v-1',
          fromStatus: 'ACTIVE',
          toStatus: 'SUSPENDED',
          reason: 'Duplicate submissions.',
          changedById: manager.id,
        },
      });
      expect(vendorUser.updateMany).toHaveBeenCalledWith({
        where: { vendorId: 'v-1' },
        data: { updatedAt: expect.any(Date) },
      });
      expect(res.suspension).toEqual({
        reason: 'Duplicate submissions.',
        previousStatus: 'ACTIVE',
        by: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
        at: '2026-11-03T05:00:00.000Z',
      });
    });

    it('refuses a second suspend (409) and writes nothing', async () => {
      queryRaw.mockResolvedValue([
        { status: 'SUSPENDED', ownerId: manager.id },
      ]);
      await expect(
        service.suspend(manager, 'v-1', { reason: 'Again.' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(vendorStatusChange.create).not.toHaveBeenCalled();
    });

    it('reinstates to ACTIVE with a log row and keeps old sessions ended', async () => {
      queryRaw.mockResolvedValue([
        { status: 'SUSPENDED', ownerId: manager.id },
      ]);
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      });
      vendor.findFirst.mockResolvedValueOnce(row);
      const res = await service.reinstate(manager, 'v-1', {
        reason: 'Resolved.',
      });
      expect(vendorStatusChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: 'SUSPENDED',
          toStatus: 'ACTIVE',
          reason: 'Resolved.',
        }),
      });
      expect(vendorUser.updateMany).not.toHaveBeenCalled();
      expect(res.suspension).toBeNull();
    });

    it('reinstates to the status before the suspension, not always Active', async () => {
      queryRaw.mockResolvedValue([
        { status: 'SUSPENDED', ownerId: manager.id },
      ]);
      vendorStatusChange.findFirst.mockResolvedValue({ fromStatus: 'ON_HOLD' });
      vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        ownerId: manager.id,
      });
      vendor.findFirst.mockResolvedValueOnce({ ...row, status: 'ON_HOLD' });
      await service.reinstate(manager, 'v-1', { reason: 'Done.' });
      expect(vendor.update).toHaveBeenCalledWith({
        where: { id: 'v-1' },
        data: { status: 'ON_HOLD' },
      });
      expect(vendorStatusChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: 'SUSPENDED',
          toStatus: 'ON_HOLD',
        }),
      });
    });

    it('is a 409 when the owner moved between the scope check and the lock', async () => {
      queryRaw.mockResolvedValue([
        { status: 'ACTIVE', ownerId: 'someone-else' },
      ]);
      await expect(
        service.suspend(manager, 'v-1', { reason: 'x' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(vendor.update).not.toHaveBeenCalled();
    });

    it('refuses reinstating a vendor that is not suspended (409)', async () => {
      queryRaw.mockResolvedValue([{ status: 'ACTIVE', ownerId: manager.id }]);
      await expect(
        service.reinstate(manager, 'v-1', { reason: 'No.' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('is 404 for a vendor outside the caller scope', async () => {
      vendor.findFirst.mockReset();
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.suspend(manager, 'v-1', { reason: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a status edit on a suspended vendor (409)', async () => {
      queryRaw.mockResolvedValue([
        { ownerId: manager.id, status: 'SUSPENDED' },
      ]);
      await expect(
        service.update(manager, 'v-1', { status: 'ACTIVE' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(vendor.update).not.toHaveBeenCalled();
    });

    it('lets other edits through while suspended', async () => {
      queryRaw.mockResolvedValue([
        { ownerId: manager.id, status: 'SUSPENDED' },
      ]);
      vendor.update.mockResolvedValue(suspendedRow);
      await service.update(manager, 'v-1', { city: 'Pune' });
      expect(vendor.update).toHaveBeenCalled();
    });

    it('lists the log newest first', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      vendorStatusChange.findMany.mockResolvedValue([
        {
          id: 'c-1',
          fromStatus: 'ACTIVE',
          toStatus: 'SUSPENDED',
          reason: 'r',
          createdAt: new Date('2026-11-03T05:00:00.000Z'),
          changedBy: {
            agencyId: '00000000-0000-4000-8000-000000000001',
            id: manager.id,
            name: 'Deepa',
            role: 'MANAGER',
          },
        },
      ]);
      vendorStatusChange.count.mockResolvedValue(1);
      const res = await service.statusChanges(manager, 'v-1', {
        page: 1,
        pageSize: 10,
      });
      expect(res.total).toBe(1);
      expect(res.items[0].createdAt).toBe('2026-11-03T05:00:00.000Z');
    });
  });

  describe('suspension, archiving, and active placements', () => {
    it('suspends vendor by updating status to INACTIVE or ON_HOLD with active placements', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);

      const suspendedRow = {
        ...row,
        status: 'INACTIVE' as const,
        _count: { candidates: 7 }, // 7 active candidates / placements
      };
      vendor.update.mockResolvedValue(suspendedRow);

      const res = await service.update(manager, 'v-1', {
        status: 'INACTIVE',
      });

      expect(res.status).toBe('INACTIVE');
      expect(res.candidatesCount).toBe(7);
      expect(vendor.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'v-1' },
          data: expect.objectContaining({ status: 'INACTIVE' }),
        }),
      );
    });

    it('sets vendor on hold (ON_HOLD) while keeping active placements', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);

      const onHoldRow = {
        ...row,
        status: 'ON_HOLD' as const,
        _count: { candidates: 12 },
      };
      vendor.update.mockResolvedValue(onHoldRow);

      const res = await service.update(manager, 'v-1', {
        status: 'ON_HOLD',
      });

      expect(res.status).toBe('ON_HOLD');
      expect(res.candidatesCount).toBe(12);
    });

    it('archives an active vendor with active placements, preserving candidates', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendor.updateMany.mockResolvedValue({ count: 1 });

      const archivedRow = {
        ...row,
        archivedAt: new Date('2026-10-23T15:00:00Z'),
        _count: { candidates: 15 },
      };
      vendor.findUniqueOrThrow.mockResolvedValue(archivedRow);

      const res = await service.archive(manager, 'v-1');

      expect(res.id).toBe('v-1');
      expect(res.candidatesCount).toBe(15);
      expect(res.archivedAt).toBe('2026-10-23T15:00:00.000Z');
      expect(vendor.updateMany).toHaveBeenCalledWith({
        where: { id: 'v-1', archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe('duplicate PAN / GSTIN / business registration conflicts and filters', () => {
    it('filters vendor list by GSTIN query', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);

      await service.list(boss, query({ q: '27AAPFU0939F1ZV' }));

      const orFilters = vendor.findMany.mock.calls[0][0].where.AND[2].OR;
      expect(orFilters).toContainEqual({
        gstin: { contains: '27AAPFU0939F1ZV', mode: 'insensitive' },
      });
    });

    it('filters vendor list by status and ownerId', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);

      await service.list(
        boss,
        query({ status: 'INACTIVE', ownerId: manager.id }),
      );

      const andFilters = vendor.findMany.mock.calls[0][0].where.AND;
      expect(andFilters).toContainEqual({ status: 'INACTIVE' });
      expect(andFilters).toContainEqual({ ownerId: manager.id });
    });

    it('toResponse maps valid signed agreement details', async () => {
      const rowWithAgreement = {
        ...row,
        agreementFileName: 'signed_contract.pdf',
        agreementMimeType: 'application/pdf',
        agreementSizeBytes: 102400,
        agreementUploadedAt: new Date('2026-10-12T12:00:00Z'),
      };
      vendor.findFirst.mockResolvedValue(rowWithAgreement);

      const res = await service.findOne(manager, 'v-1');

      expect(res.agreement).toEqual({
        fileName: 'signed_contract.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 102400,
        uploadedAt: '2026-10-12T12:00:00.000Z',
      });
    });

    it('toResponse throws error when stored agreement MIME type is unknown', async () => {
      const rowWithBadMime = {
        ...row,
        agreementFileName: 'contract.exe',
        agreementMimeType: 'application/octet-stream',
        agreementSizeBytes: 500,
        agreementUploadedAt: new Date(),
      };
      vendor.findFirst.mockResolvedValue(rowWithBadMime);

      await expect(service.findOne(manager, 'v-1')).rejects.toThrow(
        'Vendor v-1 has an unknown agreement type.',
      );
    });
  });

  describe('payout terms (T-702, D-100)', () => {
    const percent = {
      payoutKind: 'PERCENT_OF_CTC' as const,
      payoutBasisPoints: 833,
      payoutFlatPaise: null,
      payoutDays: 30,
    };
    const create = (terms: Partial<CreateVendorDto>) =>
      Object.assign(
        {
          name: 'Deepa',
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876543210',
        },
        terms,
      ) as CreateVendorDto;

    beforeEach(() => {
      user.findFirst.mockResolvedValue({ id: boss.id });
      vendor.create.mockResolvedValue({ ...row, ...percent });
    });

    it('saves a vendor with complete terms and with none', async () => {
      await service.create(boss, create(percent));
      expect(vendor.create.mock.calls[0][0].data).toMatchObject(percent);
      await service.create(boss, create({}));
      expect(vendor.create).toHaveBeenCalledTimes(2);
    });

    it('refuses a create whose terms do not hold together, with the sentence by field', async () => {
      const bad = create({ payoutKind: 'FLAT', payoutDays: 10 });
      await expect(service.create(boss, bad)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.create(boss, bad)).rejects.toMatchObject({
        response: {
          fields: {
            payoutFlatPaise: ['Enter the flat amount the vendor is paid.'],
          },
        },
      });
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('checks an update against the stored terms, under the lock', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);
      vendor.findUniqueOrThrow.mockResolvedValue(percent);
      vendor.update.mockResolvedValue({ ...row, ...percent, payoutDays: 45 });
      await service.update(manager, 'v-1', { payoutDays: 45 });
      expect(vendor.update).toHaveBeenCalled();
      // Switching to a flat amount without clearing the percentage is refused, not half saved.
      vendor.update.mockClear();
      await expect(
        service.update(manager, 'v-1', {
          payoutKind: 'FLAT',
          payoutFlatPaise: 500_000,
        }),
      ).rejects.toMatchObject({
        response: { fields: { payoutBasisPoints: expect.any(Array) } },
      });
      expect(vendor.update).not.toHaveBeenCalled();
      // The whole switch is accepted.
      vendor.update.mockResolvedValue(row);
      await service.update(manager, 'v-1', {
        payoutKind: 'FLAT',
        payoutFlatPaise: 500_000,
        payoutBasisPoints: null,
      });
      expect(vendor.update).toHaveBeenCalled();
    });

    it('does not read the stored terms when the body names none', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([{ ownerId: manager.id }]);
      vendor.update.mockResolvedValue(row);
      await service.update(manager, 'v-1', { city: 'Mumbai' });
      expect(vendor.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('carries what is owed and paid to the vendor in the response', async () => {
      vendor.findMany.mockResolvedValue([row]);
      vendor.count.mockResolvedValue(1);
      vendorPayout.groupBy.mockResolvedValue([
        {
          vendorId: row.id,
          status: 'DUE',
          _count: { _all: 2 },
          _sum: { amountPaise: 9_996_000, adjustmentPaise: 0, paidPaise: 0 },
        },
        {
          vendorId: row.id,
          status: 'PAID',
          _count: { _all: 1 },
          _sum: {
            amountPaise: 4_998_000,
            adjustmentPaise: 0,
            paidPaise: 4_998_000,
          },
        },
      ]);
      const page = await service.list(boss, query());
      expect(page.items[0]).toMatchObject({
        payoutDuePaise: 9_996_000,
        payoutDueCount: 2,
        payoutPaidPaise: 4_998_000,
      });
      expect(vendorPayout.groupBy.mock.calls[0][0].where).toEqual({
        vendorId: { in: [row.id] },
        status: { in: ['DUE', 'PAID'] },
      });
    });

    it('answers zero for a vendor with no payout', async () => {
      vendor.findFirst.mockResolvedValue(row);
      expect(await service.findOne(boss, row.id)).toMatchObject({
        payoutDuePaise: 0,
        payoutDueCount: 0,
        payoutPaidPaise: 0,
      });
    });
  });
});
