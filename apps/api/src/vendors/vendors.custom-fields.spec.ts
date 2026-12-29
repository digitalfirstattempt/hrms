import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RegisterVendorDto } from '../vendor-registration/dto/vendor-registration.dto.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import type { VendorCoversService } from './vendor-covers.service.js';
import type { VendorDocumentsService } from './vendor-documents.service.js';
import { VendorsService } from './vendors.service.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = { agencyId: AGENCY, id: 'boss-1', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr-1', role: 'MANAGER' as const };
const accounts = { agencyId: AGENCY, id: 'acc-1', role: 'ACCOUNTS' as const };
const tl = { agencyId: AGENCY, id: 'tl-1', role: 'TL' as const };
const recruiter = { agencyId: AGENCY, id: 'rec-1', role: 'RECRUITER' as const };

/** One live field of each type, as `custom_fields` rows. */
const defs = [
  { id: 'f-text', label: 'Text', type: 'TEXT', options: [] },
  { id: 'f-area', label: 'Notes', type: 'TEXTAREA', options: [] },
  { id: 'f-num', label: 'Number', type: 'NUMBER', options: [] },
  { id: 'f-date', label: 'Date', type: 'DATE', options: [] },
  { id: 'f-bool', label: 'Flag', type: 'BOOLEAN', options: [] },
  { id: 'f-pick', label: 'Pick', type: 'SELECT', options: ['A', 'B'] },
  { id: 'f-multi', label: 'Multi', type: 'MULTISELECT', options: ['A', 'B'] },
  { id: 'f-url', label: 'Site', type: 'URL', options: [] },
  { id: 'f-mail', label: 'Mail', type: 'EMAIL', options: [] },
  { id: 'f-tel', label: 'Tel', type: 'PHONE', options: [] },
];

const row = {
  id: 'v-1',
  code: 7,
  name: 'Deepa Staffing',
  city: 'Pune',
  customFields: { 'f-text': 'Hello', 'f-secret': 'Hidden value' },
  _count: { candidates: 0 },
  statusChanges: [],
  logins: [],
  owner: { id: manager.id, name: 'Deepa', role: 'MANAGER' },
  agreementFileName: null,
  agreementMimeType: null,
  agreementSizeBytes: null,
  agreementUploadedAt: null,
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-10-10T12:30:00.000Z'),
  archivedAt: null,
};

// T-2423 (D-22407): custom values on vendors.
describe('VendorsService custom fields', () => {
  const vendor = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const customField = { findMany: vi.fn() };
  const queryRaw = vi.fn();
  const tx = {
    vendor,
    vendorVerificationEvent: { create: vi.fn() },
    $queryRaw: queryRaw,
    $executeRaw: vi.fn(),
  };
  const prisma = {
    vendor,
    customField,
    user: { findFirst: vi.fn() },
    vendorPayout: { groupBy: vi.fn().mockResolvedValue([]) },
    vendorDocument: { groupBy: vi.fn().mockResolvedValue([]) },
    vendorDocumentRequest: { groupBy: vi.fn().mockResolvedValue([]) },
    vendorAgreementTerm: { findFirst: vi.fn().mockResolvedValue(null) },
    vendorAgreementAcceptance: { groupBy: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  const documents = {
    ensure: vi.fn().mockResolvedValue(undefined),
    flagChanged: vi.fn(),
  };
  const service = new VendorsService(
    prisma as unknown as PrismaService,
    documents as unknown as VendorDocumentsService,
    {} as unknown as VendorCoversService,
  );
  const createDto = {
    name: 'Deepa Staffing',
    city: 'Pune',
    contactName: 'Deepa',
    contactPhone: '9876543210',
  } as CreateVendorDto;

  beforeEach(() => {
    vi.clearAllMocks();
    customField.findMany.mockResolvedValue(defs);
    prisma.user.findFirst.mockResolvedValue({ id: boss.id });
    vendor.findMany.mockResolvedValue([row]);
    vendor.count.mockResolvedValue(1);
    vendor.findFirst.mockResolvedValue({ ...row, ownerId: manager.id });
    vendor.create.mockResolvedValue(row);
    vendor.update.mockResolvedValue(row);
    queryRaw.mockResolvedValue([
      {
        ownerId: manager.id,
        status: 'ACTIVE',
        gstin: null,
        customFields: { 'f-pick': 'A' },
      },
    ]);
  });

  describe('create', () => {
    it('stores every type of value, normalised, and reads only live VENDOR fields of the agency', async () => {
      await service.create(boss, {
        ...createDto,
        customFields: {
          'f-text': ' Hi ',
          'f-area': 'Long\ntext',
          'f-num': 12.5,
          'f-date': '2026-11-05',
          'f-bool': true,
          'f-pick': 'B',
          'f-multi': ['A', 'B'],
          'f-url': 'https://example.com/x',
          'f-mail': 'Deepa@Example.com',
          'f-tel': '98765 43210',
        },
      });
      expect(customField.findMany).toHaveBeenCalledWith({
        where: { agencyId: AGENCY, entity: 'VENDOR', archivedAt: null },
        select: {
          id: true,
          label: true,
          type: true,
          options: true,
          required: true,
        },
      });
      const data = vendor.create.mock.calls[0][0].data;
      expect(data.agencyId).toBe(AGENCY);
      expect(data.customFields).toEqual({
        'f-text': 'Hi',
        'f-area': 'Long\ntext',
        'f-num': 12.5,
        'f-date': '2026-11-05',
        'f-bool': true,
        'f-pick': 'B',
        'f-multi': ['A', 'B'],
        'f-url': 'https://example.com/x',
        'f-mail': 'deepa@example.com',
        'f-tel': '9876543210',
      });
    });

    it.each([
      ['TEXTAREA', { 'f-area': 5 }],
      ['NUMBER', { 'f-num': 'x' }],
      ['DATE', { 'f-date': '05-11-2026' }],
      ['BOOLEAN', { 'f-bool': 'yes' }],
      ['SELECT', { 'f-pick': 'C' }],
      ['MULTISELECT', { 'f-multi': ['A', 'Z'] }],
      ['URL', { 'f-url': 'ftp://x' }],
      ['EMAIL', { 'f-mail': 'nope' }],
      ['PHONE', { 'f-tel': '123' }],
    ])('refuses a bad %s value and writes nothing', async (_type, values) => {
      await expect(
        service.create(boss, { ...createDto, customFields: values }),
      ).rejects.toThrow(BadRequestException);
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('an unknown or other-agency field id is a 400 naming customFields.<id>', async () => {
      // Another agency's field never comes back from the agency-scoped lookup.
      const error = await service
        .create(boss, { ...createDto, customFields: { 'other-agency': 'x' } })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(
        JSON.stringify((error as BadRequestException).getResponse()),
      ).toContain('customFields.other-agency');
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('reads no field definitions and writes no column when no values are sent', async () => {
      await service.create(boss, createDto);
      expect(customField.findMany).not.toHaveBeenCalled();
      expect(vendor.create.mock.calls[0][0].data).not.toHaveProperty(
        'customFields',
      );
    });

    it('an empty customFields object writes an empty value when nothing is required', async () => {
      await service.create(boss, { ...createDto, customFields: {} });
      expect(vendor.create.mock.calls[0][0].data.customFields).toEqual({});
    });

    it('a blank value is a clear: the vendor is stored without it', async () => {
      customField.findMany.mockResolvedValue([
        { id: 'f-req', label: 'Code', type: 'TEXT', options: [] },
      ]);
      await service.create(boss, {
        ...createDto,
        customFields: { 'f-req': '   ' },
      });
      expect(vendor.create.mock.calls[0][0].data.customFields).toEqual({});
    });

    it('a Manager cannot write a field hidden from the Manager role', async () => {
      customField.findMany.mockResolvedValue(
        defs.filter((d) => d.id !== 'f-text'),
      );
      await expect(
        service.create(manager, {
          ...createDto,
          customFields: { 'f-text': 'x' },
        }),
      ).rejects.toThrow(BadRequestException);
      expect(customField.findMany.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        entity: 'VENDOR',
        archivedAt: null,
        NOT: { hiddenFromRoles: { has: 'MANAGER' } },
      });
    });
  });

  describe('update', () => {
    it('merges the sent values into the stored ones read under the row lock', async () => {
      await service.update(manager, 'v-1', {
        city: 'Delhi',
        customFields: { 'f-text': 'Marathi', 'f-pick': null },
      });
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const data = vendor.update.mock.calls[0][0].data;
      expect(data.city).toBe('Delhi');
      // `f-pick` was cleared; `f-text` was added to what the locked row held.
      expect(data.customFields).toEqual({ 'f-text': 'Marathi' });
    });

    it('keeps the other stored values when one field is sent', async () => {
      await service.update(boss, 'v-1', { customFields: { 'f-text': 'x' } });
      expect(vendor.update.mock.calls[0][0].data.customFields).toEqual({
        'f-pick': 'A',
        'f-text': 'x',
      });
    });

    it('leaves the column out when the edit carries no custom values', async () => {
      await service.update(manager, 'v-1', { city: 'Delhi' });
      expect(vendor.update.mock.calls[0][0].data).not.toHaveProperty(
        'customFields',
      );
      expect(customField.findMany).toHaveBeenCalledTimes(1); // only the response's hide lookup
    });

    it('an empty customFields object keeps the stored values as they are', async () => {
      await service.update(boss, 'v-1', { customFields: {} });
      expect(queryRaw).toHaveBeenCalledTimes(1);
      expect(vendor.update.mock.calls[0][0].data.customFields).toEqual({
        'f-pick': 'A',
      });
    });

    it('an unknown id is a 400 and nothing is locked or written', async () => {
      await expect(
        service.update(manager, 'v-1', { customFields: { nope: 'x' } }),
      ).rejects.toThrow(BadRequestException);
      expect(vendor.update).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a vendor outside the Manager scope is a 404 before any custom value is read', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.update(manager, 'v-9', { customFields: { 'f-text': 'x' } }),
      ).rejects.toThrow(NotFoundException);
      expect(vendor.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'v-9' }, { archivedAt: null }, { ownerId: manager.id }],
      });
      expect(customField.findMany).not.toHaveBeenCalled();
    });
  });

  describe('the list filter (T-2427)', () => {
    const list = (
      caller: Parameters<VendorsService['list']>[0],
      extra: Record<string, unknown>,
    ) =>
      service.list(caller, {
        page: 1,
        pageSize: 20,
        sort: 'name',
        ...extra,
      } as never);
    const refusal = async (work: Promise<unknown>) => {
      const error = await work.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(vendor.findMany).not.toHaveBeenCalled();
      return (
        (error as BadRequestException).getResponse() as {
          fields: Record<string, string[]>;
        }
      ).fields;
    };

    it.each([
      ['f-text', 'Hel', { string_contains: 'Hel' }],
      ['f-area', 'note', { string_contains: 'note' }],
      ['f-url', 'agency.in', { string_contains: 'agency.in' }],
      ['f-num', '0', { equals: 0 }],
      ['f-date', '2026-12-01', { equals: '2026-12-01' }],
      ['f-bool', 'false', { equals: false }],
      ['f-pick', 'A', { equals: 'A' }],
      ['f-multi', 'B', { array_contains: ['B'] }],
      ['f-mail', 'Deepa@Agency.IN', { equals: 'deepa@agency.in' }],
      ['f-tel', '98765 43210', { equals: '9876543210' }],
      ['f-tel', '987', { string_contains: '987' }],
    ])('%s = %s narrows rows and count alike', async (id, value, match) => {
      await list(boss, { customField: id, customValue: value });
      const { where } = vendor.findMany.mock.calls[0][0];
      expect(where.AND).toContainEqual({
        customFields: { path: [id], ...match },
      });
      expect(vendor.count).toHaveBeenCalledWith({ where });
    });

    it('keeps the caller’s scope, the archive filter and the other filters', async () => {
      await list(manager, { status: 'ACTIVE' });
      const plain = vendor.findMany.mock.calls[0][0].where;
      vendor.findMany.mockClear();
      await list(manager, {
        status: 'ACTIVE',
        specialty: 'IT',
        customField: 'f-pick',
        customValue: 'A',
      });
      const { where } = vendor.findMany.mock.calls[0][0];
      expect(where.AND).toEqual([
        plain,
        { specialties: { has: 'IT' } },
        { customFields: { path: ['f-pick'], equals: 'A' } },
      ]);
      expect(JSON.stringify(plain)).toContain('"ownerId":"mgr-1"');
      expect(JSON.stringify(plain)).toContain('"archivedAt":null');
    });

    it('looks the field up among the live vendor fields of the agency the role may see', async () => {
      await list(manager, { customField: 'f-pick', customValue: 'A' });
      expect(customField.findMany.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        entity: 'VENDOR',
        archivedAt: null,
        NOT: { hiddenFromRoles: { has: 'MANAGER' } },
      });
      customField.findMany.mockClear();
      await list(boss, { customField: 'f-pick', customValue: 'A' });
      expect(customField.findMany.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        entity: 'VENDOR',
        archivedAt: null,
      });
    });

    it('refuses a hidden, archived or foreign field without reading a vendor', async () => {
      expect(
        await refusal(
          list(manager, { customField: 'f-secret', customValue: 'x' }),
        ),
      ).toEqual({ customField: ['This field no longer exists.'] });
    });

    it('refuses a value without a field, and a value of the wrong type', async () => {
      expect(await refusal(list(boss, { customValue: 'x' }))).toEqual({
        customField: ['Choose the field to filter by.'],
      });
      expect(
        await refusal(
          list(boss, { customField: 'f-num', customValue: 'many' }),
        ),
      ).toEqual({ customValue: ['Enter a number to filter Number.'] });
      expect(
        await refusal(list(boss, { customField: 'f-pick', customValue: 'C' })),
      ).toEqual({
        customValue: ['Choose one of the listed options for Pick.'],
      });
    });

    it('a field with no value yet filters nothing and reads no definitions', async () => {
      await list(boss, { customField: 'f-pick', customValue: null });
      expect(customField.findMany).not.toHaveBeenCalled();
      expect(
        JSON.stringify(vendor.findMany.mock.calls[0][0].where),
      ).not.toContain('customFields');
    });
  });

  describe('hidden fields on every response', () => {
    const hide = (roleFields: string[]) =>
      customField.findMany.mockImplementation(
        (args: { where: { hiddenFromRoles?: unknown } }) =>
          Promise.resolve(
            args.where.hiddenFromRoles
              ? roleFields.map((id) => ({ id }))
              : defs,
          ),
      );

    it('the Owner keeps every value and no lookup is made', async () => {
      const page = await service.list(boss, {
        page: 1,
        pageSize: 20,
        sort: 'name',
      } as never);
      expect(page.items[0].customFields).toEqual(row.customFields);
      expect(customField.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ['MANAGER', manager],
      ['ACCOUNTS', accounts],
      ['TL', tl],
      ['RECRUITER', recruiter],
    ])('a %s loses the hidden field on the list', async (role, caller) => {
      hide(['f-secret']);
      vendor.findMany.mockResolvedValue([row]);
      const page = await service.list(caller, {
        page: 1,
        pageSize: 20,
        sort: 'name',
      } as never);
      expect(page.items[0].customFields).toEqual({ 'f-text': 'Hello' });
      expect(customField.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          entity: 'VENDOR',
          hiddenFromRoles: { has: role },
        },
        select: { id: true },
      });
    });

    it('findOne, create, update and archive strip it too', async () => {
      hide(['f-secret']);
      vendor.findFirst.mockResolvedValue(row);
      expect((await service.findOne(accounts, 'v-1')).customFields).toEqual({
        'f-text': 'Hello',
      });
      vendor.findFirst.mockResolvedValue({ ...row, ownerId: manager.id });
      expect(
        (await service.update(manager, 'v-1', { city: 'Delhi' })).customFields,
      ).toEqual({ 'f-text': 'Hello' });
      expect((await service.create(manager, createDto)).customFields).toEqual({
        'f-text': 'Hello',
      });
    });

    it('keeps every value when no field is hidden from the role', async () => {
      hide([]);
      vendor.findFirst.mockResolvedValue(row);
      expect((await service.findOne(accounts, 'v-1')).customFields).toEqual(
        row.customFields,
      );
    });

    it('findOne of a vendor outside the scope is a 404 with the caller scope in the where', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.findOne(manager, 'v-9')).rejects.toThrow(
        NotFoundException,
      );
      expect(vendor.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'v-9' }, { ownerId: manager.id }],
      });
    });
  });

  describe('self-registration never writes custom values', () => {
    it('registerPublicly and registerThroughLink write no customFields and read no definitions', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'mgr-1' });
      vendor.create.mockResolvedValue({ id: 'v-1', code: 7 });
      await service.registerPublicly(
        { agencyId: AGENCY, ownerId: boss.id },
        createDto,
      );
      await service.registerThroughLink(
        {
          id: 'l-1',
          agencyId: AGENCY,
          ownerId: manager.id,
          createdById: boss.id,
        },
        createDto,
      );
      for (const call of vendor.create.mock.calls) {
        expect(call[0].data).not.toHaveProperty('customFields');
        expect(call[0].select).toHaveProperty('customFields'); // staff select; the response is never sent to the vendor
      }
      expect(customField.findMany).not.toHaveBeenCalled();
    });

    it('the public and shared-link form refuses a customFields property', async () => {
      const body = plainToInstance(RegisterVendorDto, {
        vendorType: 'AGENCY',
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        customFields: { 'f-text': 'x' },
      });
      const errors = await validate(body, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(errors.map((e) => e.property)).toContain('customFields');
    });
  });

  describe('DTOs', () => {
    it('customFields must be an object on create and update', async () => {
      for (const Dto of [CreateVendorDto, UpdateVendorDto]) {
        const bad = plainToInstance(Dto, { customFields: 'x' });
        const errors = await validate(bad, { skipMissingProperties: true });
        const own = errors.find((e) => e.property === 'customFields');
        expect(own?.constraints?.isObject).toBe(
          'Custom fields must be an object.',
        );
        const ok = plainToInstance(Dto, { customFields: { a: 'b' } });
        const okErrors = await validate(ok, { skipMissingProperties: true });
        expect(
          okErrors.find((e) => e.property === 'customFields'),
        ).toBeUndefined();
      }
    });
  });

  // T-2425a: a form save (it carries `customFields`, even empty) fills every required field.
  describe('required fields', () => {
    const required = { fields: { 'customFields.f-code': ['Fill in Code.'] } };
    beforeEach(() => {
      customField.findMany.mockResolvedValue([
        ...defs,
        {
          id: 'f-code',
          label: 'Code',
          type: 'TEXT',
          options: [],
          required: true,
        },
      ]);
    });

    it.each([
      ['left out', {}],
      ['blank', { 'f-code': '  ' }],
      ['cleared', { 'f-code': null }],
    ])('an add with the field %s is a 400 on it', async (_n, customFields) => {
      await expect(
        service.create(manager, { ...createDto, customFields }),
      ).rejects.toMatchObject({ response: required });
      expect(vendor.create).not.toHaveBeenCalled();
    });

    it('an add with it filled is saved, and one with no customFields is not stopped', async () => {
      await service.create(boss, {
        ...createDto,
        customFields: { 'f-code': 'A1' },
      });
      await service.create(boss, createDto);
      expect(vendor.create).toHaveBeenCalledTimes(2);
    });

    it('an edit is checked against what the locked row holds after it', async () => {
      await expect(
        service.update(boss, 'v-1', { customFields: { 'f-text': 'x' } }),
      ).rejects.toMatchObject({ response: required });
      expect(vendor.update).not.toHaveBeenCalled();
      queryRaw.mockResolvedValue([
        { ownerId: manager.id, customFields: { 'f-code': 'A1' } },
      ]);
      await service.update(boss, 'v-1', { customFields: {} });
      expect(vendor.update).toHaveBeenCalledOnce();
      await expect(
        service.update(boss, 'v-1', { customFields: { 'f-code': null } }),
      ).rejects.toMatchObject({ response: required });
    });

    it('an edit that carries no customFields (a status change) is not stopped', async () => {
      await service.update(boss, 'v-1', { status: 'INACTIVE' });
      expect(vendor.update).toHaveBeenCalledOnce();
    });
  });
});
