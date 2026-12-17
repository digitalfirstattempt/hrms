import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '@fa/shared';
import { vendorScope } from '../common/data-scope.js';
import { VENDOR_LOGIN_IS_STAFF_EMAIL } from '../auth/login-identity.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { ListVendorsQuery } from './dto/list-vendors.query.js';
import type { VendorCoversService } from './vendor-covers.service.js';
import type { VendorDocumentsService } from './vendor-documents.service.js';
import {
  LOGIN_EMAIL_TAKEN,
  LOGIN_EXISTS,
  NO_LOGIN,
  ownerIdFor,
  parseVendorCode,
  vendorListSql,
  vendorListWhere,
  VendorsService,
} from './vendors.service.js';
import { notifyActivity } from '../common/activity-notice.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));

const caps = vi.hoisted(() => ({ vendorCaps: vi.fn() }));
vi.mock('./vendor-caps.js', () => ({ vendorCaps: caps.vendorCaps }));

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
  const executeRaw = vi.fn();
  const vendorWorkingLocation = { deleteMany: vi.fn(), createMany: vi.fn() };
  const tx = {
    vendor,
    vendorUser,
    vendorStatusChange,
    vendorVerificationEvent,
    vendorWorkingLocation,
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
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
  const covers = { endAllForArchive: vi.fn() };
  let service: VendorsService;

  beforeEach(() => {
    vi.clearAllMocks();
    customField.findMany.mockResolvedValue([]);
    vendorPayout.groupBy.mockResolvedValue([]);
    vendorDocument.groupBy.mockResolvedValue([]);
    vendorDocumentRequest.groupBy.mockResolvedValue([]);
    vendorAgreementTerm.findFirst.mockResolvedValue(null);
    vendorAgreementAcceptance.groupBy.mockResolvedValue([]);
    covers.endAllForArchive.mockResolvedValue(undefined);
    service = new VendorsService(
      prisma,
      documents as unknown as VendorDocumentsService,
      covers as unknown as VendorCoversService,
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
      // Its covers end in the same transaction (the callback form, handed the tx).
      expect(covers.endAllForArchive).toHaveBeenCalledWith(
        expect.objectContaining({ vendor: expect.anything() }),
        'v-1',
      );
    });

    it('a vendor archived in between (a second archive at once) is a 404 and is not re-read', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendor.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(manager, 'v-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(vendor.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(covers.endAllForArchive).not.toHaveBeenCalled();
    });

    it('a cover that cannot end rolls the archive back: the error reaches the caller and nothing is re-read', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      vendor.updateMany.mockResolvedValue({ count: 1 });
      covers.endAllForArchive.mockRejectedValue(new Error('boom'));
      await expect(service.archive(manager, 'v-1')).rejects.toThrow('boom');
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
  // Audit additions: filters, self-registration, insert order, update edges and response edges.
  describe('list filters and empty pages', () => {
    it('adds the specialty and verification filters to the base where with AND, scope first', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.list(
        manager,
        query({ specialty: 'IT', verification: 'PENDING_REVIEW' }),
      );
      const where = vendor.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [
          { AND: [{ ownerId: manager.id }, { archivedAt: null }] },
          { specialties: { has: 'IT' } },
          { verificationStatus: 'PENDING_REVIEW' },
        ],
      });
      expect(vendor.count).toHaveBeenCalledWith({ where });
    });

    it('all four optional filters land in one AND list in a fixed order', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.list(
        boss,
        query({
          specialty: 'BFSI',
          verification: 'APPROVED',
          reviewDue: true,
          filesWaiting: true,
        }),
      );
      const and = vendor.findMany.mock.calls[0][0].where.AND;
      expect(and).toHaveLength(5);
      expect(and.slice(1)).toEqual([
        { specialties: { has: 'BFSI' } },
        { verificationStatus: 'APPROVED' },
        { documents: { some: { dueOn: { lte: expect.any(Date) } } } },
        { documentRequests: { some: { status: 'SUBMITTED' } } },
      ]);
    });

    it('without extra filters the where is the base where, unchanged', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.list(boss, query());
      expect(vendor.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ agencyId: boss.agencyId }, { archivedAt: null }],
      });
    });

    it('an empty page runs no per-vendor grouped query and answers no items', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      const res = await service.list(boss, query({ page: 9 }));
      expect(res).toEqual({ items: [], total: 0, page: 9, pageSize: 20 });
      expect(vendorPayout.groupBy).not.toHaveBeenCalled();
      expect(vendorDocument.groupBy).not.toHaveBeenCalled();
      expect(vendorDocumentRequest.groupBy).not.toHaveBeenCalled();
      expect(vendor.findMany.mock.calls[0][0].skip).toBe(160);
    });

    it('orders by the allow-listed sort, then id, so pages never overlap', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.list(boss, query({ sort: '-createdAt' }));
      expect(vendor.findMany.mock.calls[0][0].orderBy).toEqual([
        { createdAt: 'desc' },
        { id: 'asc' },
      ]);
    });

    it.each([
      ['ab 12', false, null],
      ['12', false, 12],
      ['123', true, 123],
      ['ABC123', false, null],
      ['+91 98765-43210', true, null],
      ['(022) 555.0101', true, null],
    ])('search %j: phone term %s, code term %s', async (q, hasPhone, code) => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.list(boss, query({ q }));
      const or = vendor.findMany.mock.calls[0][0].where.AND[2].OR;
      const text = JSON.stringify(or);
      expect(text.includes('contactPhone')).toBe(hasPhone);
      expect(text.includes('"code"')).toBe(code !== null);
      if (code !== null) expect(or).toContainEqual({ code });
    });
  });

  describe('parseVendorCode boundaries', () => {
    it.each([
      ['123456789', 123456789],
      ['ven12', 12],
      ['VEN 0001', 1],
      ['VEN-0000', 0],
    ])('reads %s as %i', (q, code) => {
      expect(parseVendorCode(q)).toBe(code);
    });

    it.each(['VEN', 'VEN-', '', ' 12', '12 ', 'VEN--1', '1e3'])(
      'does not read %j as a code',
      (q) => {
        expect(parseVendorCode(q)).toBeNull();
      },
    );
  });

  describe('caps', () => {
    it('is 404 for a vendor outside the scope and counts nothing', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.caps(manager, 'v-9')).rejects.toThrow(
        new NotFoundException('This vendor was not found.'),
      );
      expect(vendor.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: 'v-9' }, vendorScope(manager)] },
        select: { id: true },
      });
      expect(caps.vendorCaps).not.toHaveBeenCalled();
    });

    it('hands a vendor in scope to vendorCaps and returns its answer as is', async () => {
      const answer = { sentinel: true };
      vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      caps.vendorCaps.mockResolvedValue(answer);
      expect(await service.caps(boss, 'v-1')).toBe(answer);
      expect(caps.vendorCaps).toHaveBeenCalledWith(prisma, 'v-1');
    });
  });

  describe('statusChanges', () => {
    it('is 404 outside the scope and reads no log', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.statusChanges(manager, 'v-9', { page: 1, pageSize: 10 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(vendorStatusChange.findMany).not.toHaveBeenCalled();
    });

    it('pages newest first for this vendor, with the same where for the count', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      vendorStatusChange.findMany.mockResolvedValue([]);
      vendorStatusChange.count.mockResolvedValue(0);
      const res = await service.statusChanges(manager, 'v-1', {
        page: 3,
        pageSize: 10,
      });
      const args = vendorStatusChange.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ vendorId: 'v-1' });
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.skip).toBe(20);
      expect(args.take).toBe(10);
      expect(vendorStatusChange.count).toHaveBeenCalledWith({
        where: args.where,
      });
      expect(res).toEqual({ items: [], total: 0, page: 3, pageSize: 10 });
    });

    it('reads an archived vendor log too (no archivedAt term)', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      vendorStatusChange.findMany.mockResolvedValue([]);
      vendorStatusChange.count.mockResolvedValue(0);
      await service.statusChanges(boss, 'v-1', { page: 1, pageSize: 10 });
      expect(vendor.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'v-1' }, { agencyId: boss.agencyId }],
      });
    });
  });

  describe('self-registration (T-1905, T-2049, T-2067, D-2290)', () => {
    const dto = {
      name: 'Deepa Staffing',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: '9876543210',
    } as CreateVendorDto;
    const link = {
      id: 'l-1',
      agencyId: 'ag-link',
      ownerId: 'mgr-1',
      createdById: 'own-1',
    };

    beforeEach(() => {
      vendor.create.mockResolvedValue({ ...row, code: 12 });
      user.findFirst.mockResolvedValue({ id: 'mgr-1' });
    });

    it('a shared link stores its source, link, agency and owner, starts Not submitted, logs no review event and returns only the code', async () => {
      const res = await service.registerThroughLink(link, dto);
      expect(res).toEqual({ code: 12 });
      expect(user.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'mgr-1',
          agencyId: 'ag-link',
          role: { in: [...MANAGEMENT_ROLES] },
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(vendor.create.mock.calls[0][0].data).toMatchObject({
        agencyId: 'ag-link',
        ownerId: 'mgr-1',
        createdById: 'own-1',
        registrationSource: 'SHARED_LINK',
        registrationLinkId: 'l-1',
        verificationStatus: 'NOT_SUBMITTED',
      });
      expect(vendorVerificationEvent.create).not.toHaveBeenCalled();
    });

    it('a shared link whose owner is not an active manager of its agency is 400 and writes nothing', async () => {
      user.findFirst.mockResolvedValue(null);
      await expect(service.registerThroughLink(link, dto)).rejects.toThrow(
        new BadRequestException(
          'Choose an active manager or the Owner to manage this vendor.',
        ),
      );
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('the public page makes the agency Owner owner and actor, with no link', async () => {
      const res = await service.registerPublicly(
        { agencyId: 'ag-pub', ownerId: 'own-1' },
        dto,
      );
      expect(res).toEqual({ code: 12 });
      expect(vendor.create.mock.calls[0][0].data).toMatchObject({
        agencyId: 'ag-pub',
        ownerId: 'own-1',
        createdById: 'own-1',
        registrationSource: 'PUBLIC_LINK',
        registrationLinkId: null,
        verificationStatus: 'NOT_SUBMITTED',
      });
      expect(vendorVerificationEvent.create).not.toHaveBeenCalled();
    });

    it('the agency comes from the link, never from the body', async () => {
      await service.registerPublicly({ agencyId: 'ag-pub', ownerId: 'own-1' }, {
        ...dto,
        agencyId: 'ag-evil',
      } as unknown as CreateVendorDto);
      expect(vendor.create.mock.calls[0][0].data.agencyId).toBe('ag-pub');
    });
  });

  describe('duplicate contact email (D-reject-duplicate-vendors)', () => {
    const withEmail = {
      name: 'Deepa Staffing',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: '9876543210',
      contactEmail: ' Deepa@Example.com ',
    } as CreateVendorDto;
    const taken = new ConflictException(
      'A vendor with this email is already registered.',
    );

    beforeEach(() => {
      vendor.create.mockResolvedValue({ ...row, code: 12 });
      user.findFirst.mockResolvedValue({ id: 'mgr-1' });
      vendor.findFirst.mockResolvedValue(null);
    });

    it('a public registration whose email a live vendor of the agency has is 409 and writes nothing', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-other' });
      await expect(
        service.registerPublicly(
          { agencyId: 'ag-pub', ownerId: 'own-1' },
          withEmail,
        ),
      ).rejects.toThrow(taken);
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('matches trimmed and case-insensitively, among live vendors of the same agency only', async () => {
      await service.registerPublicly(
        { agencyId: 'ag-pub', ownerId: 'own-1' },
        withEmail,
      );
      expect(vendor.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: 'ag-pub',
          archivedAt: null,
          contactEmail: { equals: 'Deepa@Example.com', mode: 'insensitive' },
        },
        select: { id: true },
      });
      expect(vendor.create).toHaveBeenCalled();
    });

    it('takes the per-agency advisory lock before the check and the insert', async () => {
      await service.registerPublicly(
        { agencyId: 'ag-pub', ownerId: 'own-1' },
        withEmail,
      );
      expect(executeRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = executeRaw.mock.calls[0];
      expect(strings.join('?')).toContain(
        "pg_advisory_xact_lock(hashtext('vendor_email'), hashtext(?))",
      );
      expect(values).toEqual(['ag-pub']);
      expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        vendor.findFirst.mock.invocationCallOrder[0],
      );
      expect(vendor.findFirst.mock.invocationCallOrder[0]).toBeLessThan(
        vendor.create.mock.invocationCallOrder[0],
      );
    });

    it('a shared link and a staff add refuse the same email', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-other' });
      await expect(
        service.registerThroughLink(
          {
            id: 'l-1',
            agencyId: 'ag-link',
            ownerId: 'mgr-1',
            createdById: 'o',
          },
          withEmail,
        ),
      ).rejects.toThrow(taken);
      await expect(service.create(boss, withEmail)).rejects.toThrow(taken);
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('no email, a blank email or null skips the lock and the check', async () => {
      for (const contactEmail of [undefined, null, '  ']) {
        await service.registerPublicly(
          { agencyId: 'ag-pub', ownerId: 'own-1' },
          { ...withEmail, contactEmail },
        );
      }
      expect(executeRaw).not.toHaveBeenCalled();
      expect(vendor.findFirst).not.toHaveBeenCalled();
      expect(vendor.create).toHaveBeenCalledTimes(3);
    });

    describe('staff update', () => {
      beforeEach(() => {
        vendor.findFirst.mockResolvedValueOnce({
          id: 'v-1',
          ownerId: manager.id,
        });
        queryRaw.mockResolvedValue([
          { ownerId: manager.id, contactEmail: 'old@example.com' },
        ]);
      });

      it('a new email that another live vendor has is 409, excluding this vendor, and nothing is written', async () => {
        vendor.findFirst.mockResolvedValueOnce({ id: 'v-other' });
        await expect(
          service.update(manager, 'v-1', { contactEmail: 'Dup@example.com' }),
        ).rejects.toThrow(taken);
        expect(vendor.findFirst.mock.calls[1][0].where).toEqual({
          agencyId: manager.agencyId,
          archivedAt: null,
          contactEmail: { equals: 'Dup@example.com', mode: 'insensitive' },
          id: { not: 'v-1' },
        });
        expect(executeRaw).toHaveBeenCalledTimes(1);
        expect(vendor.update).not.toHaveBeenCalled();
      });

      it('a free new email is written', async () => {
        vendor.findFirst.mockResolvedValueOnce(null);
        vendor.update.mockResolvedValue(row);
        await service.update(manager, 'v-1', {
          contactEmail: 'new@example.com',
        });
        expect(vendor.update).toHaveBeenCalled();
      });

      it('the same email in other case, no email in the body or a cleared email is not checked', async () => {
        vendor.update.mockResolvedValue(row);
        vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
        await service.update(manager, 'v-1', {
          contactEmail: 'OLD@example.com',
        });
        await service.update(manager, 'v-1', { city: 'Delhi' });
        await service.update(manager, 'v-1', { contactEmail: null });
        expect(executeRaw).not.toHaveBeenCalled();
      });
    });
  });

  describe('insert order and working locations', () => {
    const dto = (extra: Partial<CreateVendorDto> = {}) =>
      ({
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        ...extra,
      }) as CreateVendorDto;

    beforeEach(() => {
      user.findFirst.mockResolvedValue({ id: boss.id });
      vendor.create.mockResolvedValue({ ...row, id: 'v-new' });
    });

    it('creates the row, then its documents, then the caller callback, all in one transaction', async () => {
      const inTransaction = vi.fn().mockResolvedValue(undefined);
      await service.create(boss, dto(), inTransaction);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(inTransaction).toHaveBeenCalledWith(tx, 'v-new');
      expect(documents.ensure).toHaveBeenCalledWith(tx, 'v-new');
      expect(vendor.create.mock.invocationCallOrder[0]).toBeLessThan(
        documents.ensure.mock.invocationCallOrder[0],
      );
      expect(documents.ensure.mock.invocationCallOrder[0]).toBeLessThan(
        inTransaction.mock.invocationCallOrder[0],
      );
    });

    it('tells the Owners and the vendor manager of a staff add, in the same transaction (T-2452)', async () => {
      vi.mocked(notifyActivity).mockClear();
      await service.create(boss, dto());
      expect(notifyActivity).toHaveBeenCalledTimes(1);
      const [db, actor, notice] = vi.mocked(notifyActivity).mock.calls[0]!;
      expect(db).toBe(tx);
      expect(actor).toBe(boss);
      expect(notice).toMatchObject({
        kind: 'VENDOR_CREATED',
        userIds: [expect.any(String)],
      });
      expect(notice.message('Tina')).toMatch(/^Tina added the vendor /);
    });

    it('a failing callback rejects the whole create', async () => {
      const inTransaction = vi.fn().mockRejectedValue(new Error('draft gone'));
      await expect(service.create(boss, dto(), inTransaction)).rejects.toThrow(
        'draft gone',
      );
    });

    it('stores no nested locations for an empty list and nested rows for a given one', async () => {
      await service.create(boss, dto({ workingLocations: [] }));
      expect(
        vendor.create.mock.calls[0][0].data.workingLocations,
      ).toBeUndefined();
      await service.create(
        boss,
        dto({ workingLocations: [{ city: 'Pune', state: 'MH' }] }),
      );
      expect(vendor.create.mock.calls[1][0].data.workingLocations).toEqual({
        create: [{ city: 'Pune', state: 'MH' }],
      });
    });

    it('a staff add is created in the caller agency', async () => {
      await service.create(manager, dto());
      expect(vendor.create.mock.calls[0][0].data.agencyId).toBe(
        manager.agencyId,
      );
    });
  });

  describe('update edges', () => {
    beforeEach(() => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([
        { ownerId: manager.id, status: 'ACTIVE', gstin: '29ABCDE1234F1Z5' },
      ]);
      vendor.update.mockResolvedValue(row);
    });

    it('words the GST document change as removed or changed to the new number', async () => {
      await service.update(manager, 'v-1', { gstin: null });
      expect(documents.flagChanged).toHaveBeenLastCalledWith(
        tx,
        'v-1',
        'GST',
        manager.id,
        'GSTIN removed.',
      );
      await service.update(manager, 'v-1', { gstin: '27AAPFU0939F1ZV' });
      expect(documents.flagChanged).toHaveBeenLastCalledWith(
        tx,
        'v-1',
        'GST',
        manager.id,
        'GSTIN changed to 27AAPFU0939F1ZV.',
      );
    });

    it('flags the GST document after the vendor row is written, in the same transaction', async () => {
      await service.update(manager, 'v-1', { gstin: null });
      expect(vendor.update.mock.invocationCallOrder[0]).toBeLessThan(
        documents.flagChanged.mock.invocationCallOrder[0],
      );
    });

    it('replaces the working locations only when the body carries them, and keeps them out of the column data', async () => {
      await service.update(manager, 'v-1', {
        workingLocations: [{ city: 'Pune', state: 'MH' }],
      });
      expect(vendorWorkingLocation.deleteMany).toHaveBeenCalledWith({
        where: { vendorId: 'v-1' },
      });
      expect(vendorWorkingLocation.createMany).toHaveBeenCalledWith({
        data: [{ vendorId: 'v-1', city: 'Pune', state: 'MH' }],
      });
      expect(vendor.update.mock.calls[0][0].data).not.toHaveProperty(
        'workingLocations',
      );
    });

    it('an empty list clears the locations; a body without them leaves them alone', async () => {
      await service.update(manager, 'v-1', { workingLocations: [] });
      expect(vendorWorkingLocation.deleteMany).toHaveBeenCalledTimes(1);
      expect(vendorWorkingLocation.createMany).toHaveBeenCalledWith({
        data: [],
      });
      vendorWorkingLocation.deleteMany.mockClear();
      vendorWorkingLocation.createMany.mockClear();
      await service.update(manager, 'v-1', { city: 'Delhi' });
      expect(vendorWorkingLocation.deleteMany).not.toHaveBeenCalled();
      expect(vendorWorkingLocation.createMany).not.toHaveBeenCalled();
    });

    it('the Owner naming the current manager needs no manager lookup', async () => {
      await service.update(boss, 'v-1', { ownerId: manager.id });
      expect(user.findFirst).not.toHaveBeenCalled();
      expect(vendor.update.mock.calls[0][0].data.ownerId).toBe(manager.id);
    });

    it('a Manager naming another manager is 403 before anything is locked', async () => {
      await expect(
        service.update(manager, 'v-1', { ownerId: 'mgr-2' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(queryRaw).not.toHaveBeenCalled();
      expect(vendor.update).not.toHaveBeenCalled();
    });

    it('the Owner moving a vendor to someone who is not an active manager is 400', async () => {
      user.findFirst.mockResolvedValue(null);
      await expect(
        service.update(boss, 'v-1', { ownerId: 'tl-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(queryRaw).not.toHaveBeenCalled();
    });

    it('the lock reads only a live vendor of this id', async () => {
      await service.update(manager, 'v-1', { city: 'Delhi' });
      const [strings, ...values] = queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('"archivedAt" IS NULL');
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual(['v-1']);
    });
  });

  describe('response edges', () => {
    const suspension = {
      reason: 'Duplicate submissions.',
      fromStatus: 'ACTIVE' as const,
      createdAt: new Date('2026-11-03T05:00:00.000Z'),
      changedBy: row.owner,
    };

    it('shows a suspension only while the vendor is suspended', async () => {
      vendor.findFirst.mockResolvedValue({
        ...row,
        status: 'ACTIVE',
        statusChanges: [suspension],
      });
      expect((await service.findOne(boss, 'v-1')).suspension).toBeNull();
    });

    it('a suspended vendor with no log row has no suspension detail', async () => {
      vendor.findFirst.mockResolvedValue({
        ...row,
        status: 'SUSPENDED',
        statusChanges: [],
      });
      expect((await service.findOne(boss, 'v-1')).suspension).toBeNull();
    });

    it('a half-set agreement (no upload time) reads as no agreement', async () => {
      vendor.findFirst.mockResolvedValue({
        ...row,
        agreementFileName: 'signed.pdf',
        agreementMimeType: 'application/pdf',
        agreementSizeBytes: 10,
        agreementUploadedAt: null,
      });
      expect((await service.findOne(boss, 'v-1')).agreement).toBeNull();
    });

    it('a zero-byte agreement size still counts as an agreement', async () => {
      vendor.findFirst.mockResolvedValue({
        ...row,
        agreementFileName: 'signed.pdf',
        agreementMimeType: 'application/pdf',
        agreementSizeBytes: 0,
        agreementUploadedAt: new Date('2026-10-12T12:00:00.000Z'),
      });
      expect((await service.findOne(boss, 'v-1')).agreement).toMatchObject({
        sizeBytes: 0,
      });
    });

    it('answers the main login only, with an ISO time', async () => {
      vendor.findFirst.mockResolvedValue({
        ...row,
        logins: [
          {
            email: 'v@agency.example',
            createdAt: new Date('2026-10-15T10:00:00Z'),
          },
        ],
      });
      const res = await service.findOne(boss, 'v-1');
      expect(res.login).toEqual({
        email: 'v@agency.example',
        createdAt: '2026-10-15T10:00:00.000Z',
      });
      expect(vendor.findFirst.mock.calls[0][0].select.logins).toEqual({
        where: { isMain: true },
        take: 1,
        select: { email: true, createdAt: true },
      });
    });
  });
  describe('recruiter and unmapped filters, and a lock that finds no row', () => {
    it('vendorListWhere adds the recruiter term after scope, archive and owner terms', () => {
      const where = vendorListWhere(manager, {
        ownerId: 'mgr-1',
        recruiterId: 'R1',
      });
      expect(where).toEqual({
        AND: [
          vendorScope(manager),
          { archivedAt: null },
          { ownerId: 'mgr-1' },
          { recruiterId: 'R1' },
        ],
      });
    });

    it('vendorListWhere builds unmapped and recruiterId together as written, after status', () => {
      const where = vendorListWhere(boss, {
        status: 'ACTIVE',
        recruiterId: 'R1',
        unmapped: true,
      });
      expect(where).toEqual({
        AND: [
          vendorScope(boss),
          { archivedAt: null },
          { status: 'ACTIVE' },
          { recruiterId: 'R1' },
          { recruiterId: null },
        ],
      });
    });

    it('vendorListWhere leaves unmapped false out', () => {
      expect(vendorListWhere(boss, { unmapped: false })).toEqual({
        AND: [vendorScope(boss), { archivedAt: null }],
      });
    });

    it('vendorListSql binds the recruiter id as a parameter, never in the text', () => {
      const sql = vendorListSql(boss, { recruiterId: 'R1-secret' });
      expect(sql.sql).toContain('"recruiterId" =');
      expect(sql.sql).not.toContain('R1-secret');
      expect(sql.values).toContain('R1-secret');
    });

    it('vendorListSql unmapped adds IS NULL with no bound value, in the same order as the where', () => {
      const sql = vendorListSql(boss, {
        status: 'ACTIVE',
        recruiterId: 'R1',
        unmapped: true,
        q: 'Deepa',
      });
      expect(sql.sql).toContain('"recruiterId" IS NULL');
      const text = sql.sql;
      expect(text.indexOf('"status"::text')).toBeLessThan(
        text.indexOf('"recruiterId" ='),
      );
      expect(text.indexOf('"recruiterId" =')).toBeLessThan(
        text.indexOf('"recruiterId" IS NULL'),
      );
      expect(text.indexOf('"recruiterId" IS NULL')).toBeLessThan(
        text.indexOf('ILIKE'),
      );
      expect(sql.values.filter((v) => v === null)).toHaveLength(0);
    });

    it('vendorListSql scopes a Manager to their own vendors and a TL to none', () => {
      expect(vendorListSql(manager, {}).values).toContain(manager.id);
      expect(vendorListSql({ ...manager, role: 'TL' }, {}).sql).toContain(
        'FALSE',
      );
    });

    it('suspend is a 404 when the vendor was archived between the scope check and the lock', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([]);
      await expect(
        service.suspend(manager, 'v-1', { reason: 'Duplicate submissions.' }),
      ).rejects.toThrow(NotFoundException);
      expect(vendor.update).not.toHaveBeenCalled();
      expect(vendorStatusChange.create).not.toHaveBeenCalled();
      expect(vendorUser.updateMany).not.toHaveBeenCalled();
    });

    it('reinstate is a 404 when the lock finds no row, writing nothing', async () => {
      vendor.findFirst.mockResolvedValue({ id: 'v-1', ownerId: manager.id });
      queryRaw.mockResolvedValue([]);
      await expect(
        service.reinstate(manager, 'v-1', { reason: 'Resolved.' }),
      ).rejects.toThrow(NotFoundException);
      expect(vendorStatusChange.create).not.toHaveBeenCalled();
    });
  });
});
