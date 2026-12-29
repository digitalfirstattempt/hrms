import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RequirementsService } from './requirements.service.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));
vi.mock('../clients/billing-terms.js', () => ({
  billingTermsFor: vi.fn(() => Promise.resolve(new Map())),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const REQ = '00000000-0000-4000-8000-000000000020';
const CLIENT = '00000000-0000-4000-8000-000000000030';
const caller = (role: Role) => ({
  agencyId: AGENCY,
  id: '00000000-0000-4000-8000-000000000002',
  role,
  reportsToId: null,
});
const defs = [
  { id: 'f-text', label: 'Team size', type: 'TEXT', options: [] },
  { id: 'f-area', label: 'Notes', type: 'TEXTAREA', options: [] },
  { id: 'f-multi', label: 'Perks', type: 'MULTISELECT', options: ['A', 'B'] },
  { id: 'f-url', label: 'Careers page', type: 'URL', options: [] },
  { id: 'f-mail', label: 'Contact', type: 'EMAIL', options: [] },
  { id: 'f-phone', label: 'Hotline', type: 'PHONE', options: [] },
];

// T-2422 (D-22407): custom field values on requirements.
describe('RequirementsService custom fields', () => {
  const row = {
    id: REQ,
    code: 1,
    title: 'Deepa job',
    client: { id: CLIENT, name: 'Deepa Textiles' },
    applyToken: null,
    approvalChanges: [],
    _count: { submissions: 0 },
    assignments: [],
    createdAt: new Date('2026-11-05T00:00:00Z'),
    archivedAt: null,
    customFields: { 'f-text': '5', 'f-secret': 'hidden' },
  };
  const prisma = {
    client: { findFirst: vi.fn() },
    customField: { findMany: vi.fn() },
    submission: { groupBy: vi.fn().mockResolvedValue([]) },
    requirement: {
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    requirementChange: { create: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  const service = new RequirementsService(
    prisma as unknown as PrismaService,
    { get: vi.fn().mockResolvedValue(30) } as never,
  );
  const dto = { clientId: CLIENT, title: 'Deepa job', openings: 1 };

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof prisma) => unknown)(prisma),
    );
    prisma.client.findFirst.mockResolvedValue({
      id: CLIENT,
      approvalStatus: 'APPROVED',
      replacementDeadlineDays: null,
    });
    prisma.customField.findMany.mockResolvedValue(defs);
    prisma.requirement.create.mockResolvedValue(row);
    prisma.requirement.findFirst.mockResolvedValue({ ...row });
    prisma.requirement.findFirstOrThrow.mockResolvedValue(row);
    prisma.requirement.findMany.mockResolvedValue([row]);
    prisma.requirement.count.mockResolvedValue(1);
    prisma.requirement.findUniqueOrThrow.mockResolvedValue({});
    prisma.requirement.update.mockResolvedValue({
      status: 'OPEN',
      openings: 1,
      priority: 'MEDIUM',
      feePaise: null,
      replacementDays: null,
    });
    prisma.$queryRaw.mockResolvedValue([
      {
        status: 'OPEN',
        openings: 1,
        priority: 'MEDIUM',
        feePaise: null,
        replacementDays: null,
        customFields: { 'f-url': 'https://a.example' },
      },
    ]);
  });

  it('reads live REQUIREMENT fields of the caller agency only', async () => {
    await service.create(caller('BOSS'), {
      ...dto,
      customFields: { 'f-text': '5' },
    });
    expect(prisma.customField.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, entity: 'REQUIREMENT', archivedAt: null },
      }),
    );
  });

  it('a non-Owner role never validates against fields hidden from it', async () => {
    await service.create(caller('MANAGER'), {
      ...dto,
      customFields: { 'f-text': '5' },
    });
    expect(prisma.customField.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      entity: 'REQUIREMENT',
      archivedAt: null,
      NOT: { hiddenFromRoles: { has: 'MANAGER' } },
    });
  });

  it('create writes the checked values for every new type', async () => {
    await service.create(caller('BOSS'), {
      ...dto,
      customFields: {
        'f-text': ' 5 ',
        'f-area': 'Line one\nLine two',
        'f-multi': ['A', 'B'],
        'f-url': 'https://a.example',
        'f-mail': 'deepa@example.com',
        'f-phone': '9876543210',
      },
    });
    const data = prisma.requirement.create.mock.calls[0][0].data;
    expect(data.customFields).toMatchObject({
      'f-text': '5',
      'f-multi': ['A', 'B'],
      'f-url': 'https://a.example',
      'f-mail': 'deepa@example.com',
    });
    expect(data.customFields['f-area']).toContain('Line one');
    expect(data.customFields['f-phone']).toBeDefined();
  });

  it.each([
    ['f-multi', ['Z']],
    ['f-url', 'not a url'],
    ['f-mail', 'nope'],
    ['f-phone', 'abc'],
    ['f-text', 12],
  ])('a wrong value for %s is 400 naming the field', async (fid, value) => {
    await expect(
      service.create(caller('BOSS'), {
        ...dto,
        customFields: { [fid]: value as never },
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.requirement.create).not.toHaveBeenCalled();
  });

  it('an unknown field id is 400 naming customFields.<id>', async () => {
    const err = await service
      .create(caller('BOSS'), { ...dto, customFields: { ghost: 'x' } })
      .catch((e: BadRequestException) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(
      (err as BadRequestException).getResponse() as { fields: object },
    ).toMatchObject({ fields: { 'customFields.ghost': expect.any(Array) } });
  });

  it('leaves customFields out of the insert when none are sent', async () => {
    await service.create(caller('BOSS'), dto);
    expect(prisma.customField.findMany).not.toHaveBeenCalled();
    expect(prisma.requirement.create.mock.calls[0][0].data.customFields).toBe(
      undefined,
    );
  });

  it('update merges under a row lock that resolves the agency through the client', async () => {
    await service.update(caller('BOSS'), REQ, {
      customFields: { 'f-text': '9' },
    });
    const sql = (prisma.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('"customFields"');
    expect(sql).toContain('JOIN "clients"');
    expect(sql).toContain('"agencyId"');
    expect(sql).toContain('FOR UPDATE');
    expect(prisma.$queryRaw.mock.calls[0]).toContain(AGENCY);
    expect(
      prisma.requirement.update.mock.calls[0][0].data.customFields,
    ).toEqual({ 'f-url': 'https://a.example', 'f-text': '9' });
  });

  it('update logs the ids of changed fields, never a value', async () => {
    await service.update(caller('BOSS'), REQ, {
      customFields: { 'f-text': '9', 'f-url': 'https://a.example' },
    });
    const data = prisma.requirementChange.create.mock.calls[0][0].data;
    expect(data.customFieldIds).toEqual(['f-text']);
    expect(JSON.stringify(data)).not.toContain('"9"');
    expect(data.requirementId).toBe(REQ);
  });

  it('clearing a value logs its id; clearing an empty one logs nothing', async () => {
    await service.update(caller('BOSS'), REQ, {
      customFields: { 'f-url': null },
    });
    expect(
      prisma.requirementChange.create.mock.calls[0][0].data.customFieldIds,
    ).toEqual(['f-url']);
    prisma.requirementChange.create.mockClear();
    await service.update(caller('BOSS'), REQ, {
      customFields: { 'f-mail': null },
    });
    expect(prisma.requirementChange.create).not.toHaveBeenCalled();
  });

  it('create logs the ids of the values it set', async () => {
    await service.create(caller('BOSS'), {
      ...dto,
      customFields: { 'f-text': '5', 'f-mail': null },
    });
    const data = prisma.requirementChange.create.mock.calls[0][0].data;
    expect(data.customFieldIds).toEqual(['f-text']);
  });

  it('create without custom values writes no change row', async () => {
    await service.create(caller('BOSS'), dto);
    expect(prisma.requirementChange.create).not.toHaveBeenCalled();
  });

  it('null clears one value and leaves the rest', async () => {
    await service.update(caller('BOSS'), REQ, {
      customFields: { 'f-url': null },
    });
    expect(
      prisma.requirement.update.mock.calls[0][0].data.customFields,
    ).toEqual({});
  });

  it('an edit without customFields writes none and reads no definitions', async () => {
    await service.update(caller('BOSS'), REQ, { title: 'New' });
    expect(prisma.customField.findMany).not.toHaveBeenCalled();
    expect(prisma.requirement.update.mock.calls[0][0].data).not.toHaveProperty(
      'customFields',
    );
  });

  it('a requirement of another agency (no row under the lock) is 404', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.update(caller('BOSS'), REQ, { customFields: { 'f-text': '1' } }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirement.update).not.toHaveBeenCalled();
  });

  it('a requirement out of scope is 404 on read and update, scope in the where', async () => {
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.findOne(caller('MANAGER'), REQ)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.requirement.findFirst.mock.calls[0][0].where.AND[1]).toEqual({
      client: { managerId: caller('MANAGER').id },
    });
    await expect(
      service.update(caller('MANAGER'), REQ, {
        customFields: { 'f-text': '1' },
      }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  describe('list filter by a custom field (T-2426)', () => {
    const typed = [
      ...defs,
      { id: 'f-num', label: 'Seats', type: 'NUMBER', options: [] },
      { id: 'f-date', label: 'Go live', type: 'DATE', options: [] },
      { id: 'f-bool', label: 'Night shift', type: 'BOOLEAN', options: [] },
      { id: 'f-sel', label: 'Mode', type: 'SELECT', options: ['Remote'] },
    ];
    const query = (customField?: string, customValue?: string | null) =>
      ({ page: 1, pageSize: 10, customField, customValue }) as never;
    const whereOf = () =>
      prisma.requirement.findMany.mock.calls[0][0].where as { AND: unknown[] };

    beforeEach(() => {
      prisma.customField.findMany.mockResolvedValue(typed);
    });

    it.each([
      ['f-text', ' Ten ', { string_contains: 'Ten' }],
      ['f-area', 'shift', { string_contains: 'shift' }],
      ['f-url', 'example', { string_contains: 'example' }],
      ['f-num', '0', { equals: 0 }],
      ['f-date', '2026-12-31', { equals: '2026-12-31' }],
      ['f-bool', 'false', { equals: false }],
      ['f-sel', 'Remote', { equals: 'Remote' }],
      ['f-multi', 'B', { array_contains: ['B'] }],
      ['f-mail', 'Deepa@Example.com', { equals: 'deepa@example.com' }],
      ['f-phone', '9876543210', { equals: '9876543210' }],
      ['f-phone', '98765', { string_contains: '98765' }],
    ])(
      '%s = "%s" filters the page and the count alike',
      async (id, v, cond) => {
        await service.list(caller('MANAGER'), query(id, v));
        const where = whereOf();
        expect(where.AND).toEqual([
          { client: { managerId: caller('MANAGER').id } },
          { archivedAt: null },
          { customFields: { path: [id], ...cond } },
        ]);
        expect(prisma.requirement.count).toHaveBeenCalledWith({ where });
      },
    );

    it.each([
      ['f-num', 'many'],
      ['f-date', '2026-02-30'],
      ['f-bool', 'yes'],
      ['f-sel', 'Office'],
      ['f-multi', 'Z'],
      ['f-phone', 'abc'],
    ])('a wrong value for %s is 400 on customValue', async (id, v) => {
      const err = await service
        .list(caller('BOSS'), query(id, v))
        .catch((e: BadRequestException) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        fields: { customValue: [expect.any(String)] },
      });
      expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    });

    it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as const)(
      '%s filters only by live job fields of the agency not hidden from the role',
      async (role) => {
        await service.list(caller(role), query('f-text', 'x'));
        expect(prisma.customField.findMany.mock.calls[0][0].where).toEqual({
          agencyId: AGENCY,
          entity: 'REQUIREMENT',
          archivedAt: null,
          ...(role === 'BOSS'
            ? {}
            : { NOT: { hiddenFromRoles: { has: role } } }),
        });
      },
    );

    it('a hidden, archived or unknown field is 400 on customField, whatever the value', async () => {
      const err = await service
        .list(caller('RECRUITER'), query('f-secret', 'hidden'))
        .catch((e: BadRequestException) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        statusCode: 400,
        fields: { customField: ['This field no longer exists.'] },
      });
      expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    });

    it('a value without a field is 400 on customField and reads nothing', async () => {
      const err = await service
        .list(caller('BOSS'), query(undefined, 'x'))
        .catch((e: BadRequestException) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        fields: { customField: ['Choose the field to filter by.'] },
      });
      expect(prisma.customField.findMany).not.toHaveBeenCalled();
    });

    it.each([undefined, null])(
      'a field with no value (%s) filters nothing',
      async (value) => {
        await service.list(caller('BOSS'), query('f-text', value));
        expect(JSON.stringify(whereOf())).not.toContain('customFields');
        expect(prisma.customField.findMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('a field hidden from a role', () => {
    it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      '%s does not see it in list, findOne or after an update',
      async (role) => {
        prisma.customField.findMany.mockResolvedValue([{ id: 'f-secret' }]);
        const page = await service.list(caller(role), {
          page: 1,
          pageSize: 10,
        } as never);
        expect(page.items[0].customFields).toEqual({ 'f-text': '5' });
        expect(prisma.customField.findMany).toHaveBeenCalledWith({
          where: {
            agencyId: AGENCY,
            entity: 'REQUIREMENT',
            hiddenFromRoles: { has: role },
          },
          select: { id: true },
        });
        const one = await service.findOne(caller(role), REQ);
        expect(one.customFields).toEqual({ 'f-text': '5' });
        if (role === 'MANAGER' || role === 'TL') {
          prisma.customField.findMany.mockResolvedValue([{ id: 'f-secret' }]);
          const after = await service.update(caller(role), REQ, {
            title: 'x',
          });
          expect(after.customFields).toEqual({ 'f-text': '5' });
        }
      },
    );

    it('the Owner keeps every value and reads no hidden list', async () => {
      const one = await service.findOne(caller('BOSS'), REQ);
      expect(one.customFields).toEqual({
        'f-text': '5',
        'f-secret': 'hidden',
      });
      expect(prisma.customField.findMany).not.toHaveBeenCalled();
    });

    it('create hides it from the response too', async () => {
      prisma.customField.findMany.mockResolvedValue([{ id: 'f-secret' }]);
      const created = await service.create(caller('MANAGER'), dto);
      expect(created.customFields).toEqual({ 'f-text': '5' });
    });
  });

  // T-2425a: a form save (it carries `customFields`, even empty) fills every required field.
  describe('required fields', () => {
    const required = { fields: { 'customFields.f-code': ['Fill in Code.'] } };
    beforeEach(() => {
      prisma.customField.findMany.mockResolvedValue([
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

    it.each<[Record<string, string | null>]>([
      [{}],
      [{ 'f-code': ' ' }],
      [{ 'f-code': null }],
    ])('an add with %j is a 400 on the field', async (customFields) => {
      await expect(
        service.create(caller('MANAGER'), { ...dto, customFields }),
      ).rejects.toMatchObject({ response: required });
      expect(prisma.requirement.create).not.toHaveBeenCalled();
    });

    it('an add with it filled, or with no customFields, is saved', async () => {
      await service.create(caller('BOSS'), {
        ...dto,
        customFields: { 'f-code': 'A1' },
      });
      await service.create(caller('BOSS'), dto);
      expect(prisma.requirement.create).toHaveBeenCalledTimes(2);
    });

    it('a create inside a bigger write (the data migration) is not stopped', async () => {
      await service.create(
        caller('BOSS'),
        { ...dto, customFields: { 'f-text': 'x' } },
        prisma as never,
      );
      expect(prisma.requirement.create).toHaveBeenCalledOnce();
    });

    it('an edit is checked against what the locked row holds after it', async () => {
      await expect(
        service.update(caller('BOSS'), REQ, { customFields: {} }),
      ).rejects.toMatchObject({ response: required });
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      prisma.$queryRaw.mockResolvedValue([
        { status: 'OPEN', openings: 1, customFields: { 'f-code': 'A1' } },
      ]);
      await service.update(caller('BOSS'), REQ, { customFields: {} });
      expect(prisma.requirement.update).toHaveBeenCalledOnce();
    });

    it('an edit that carries no customFields is not stopped', async () => {
      await service.update(caller('BOSS'), REQ, { title: 'Deepa job 2' });
      expect(prisma.requirement.update).toHaveBeenCalledOnce();
    });
  });
});
