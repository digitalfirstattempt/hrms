import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CLIENT_CUSTOM_FIELDS_MAX,
  CLIENT_SUBMISSION_FIELD_ROLES,
} from '@fa/shared';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { Prisma } from '../generated/prisma/client.js';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientCustomFieldsController } from './client-custom-fields.controller.js';
import {
  CHOICE_NEEDS_OPTIONS,
  ClientCustomFieldsService,
  FIELD_NOT_FOUND,
  FIELDS_FULL,
  LABEL_TAKEN,
} from './client-custom-fields.service.js';
import { CLIENT_CUSTOM_FIELD_SELECT } from './client-custom-field-select.js';
import { lockClient } from './lock-client.js';

vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const FIELD = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const MANAGER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};
const OWNER = { ...MANAGER, id: 'boss-1', role: 'BOSS' as const };

const TEXT_FIELD = {
  id: FIELD,
  label: 'Notice served',
  type: 'TEXT' as const,
  options: [] as string[],
  required: false,
  position: 0,
};

function setup() {
  const db = {
    client: {
      findFirst: vi.fn().mockResolvedValue({ id: CLIENT }),
    },
    clientCustomField: {
      findMany: vi.fn().mockResolvedValue([]),
      // First call: label check (none taken). `liveField` calls are set per test.
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: FIELD,
          label: args.data.label,
          type: args.data.type,
          options: args.data.options,
          required: args.data.required,
          position: args.data.position,
        }),
      ),
      update: vi.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...TEXT_FIELD, ...args.data }),
      ),
    },
    clientCustomFieldEdit: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)(db)
        : Promise.all(arg as unknown[]),
    ),
  };
  const service = new ClientCustomFieldsService(db as unknown as PrismaService);
  return { db, service };
}

beforeEach(() => {
  vi.mocked(lockClient).mockReset().mockResolvedValue(undefined);
});

describe('ClientCustomFieldsController roles', () => {
  it('is limited to the Owner and Managers (others get 403 from the permission guard)', () => {
    const { list, history, create, update, archive } =
      ClientCustomFieldsController.prototype;
    for (const handler of [list, history, create, update, archive]) {
      expect(
        rolesWithNoOverride(ClientCustomFieldsController, handler),
      ).toEqual([...CLIENT_SUBMISSION_FIELD_ROLES]);
    }
    expect(CLIENT_SUBMISSION_FIELD_ROLES).not.toContain('RECRUITER');
    expect(CLIENT_SUBMISSION_FIELD_ROLES).not.toContain('TL');
    expect(CLIENT_SUBMISSION_FIELD_ROLES).not.toContain('ACCOUNTS');
  });
});

describe('ClientCustomFieldsService.list', () => {
  it('answers the live fields of a client in scope, in form order, bounded', async () => {
    const { db, service } = setup();
    db.clientCustomField.findMany.mockResolvedValue([TEXT_FIELD]);
    expect(await service.list(MANAGER, CLIENT)).toEqual({
      items: [TEXT_FIELD],
    });
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.clientCustomField.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, archivedAt: null },
      select: CLIENT_CUSTOM_FIELD_SELECT,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: CLIENT_CUSTOM_FIELDS_MAX,
    });
  });

  it('scopes the Owner to the agency and a Manager to own clients', async () => {
    const { db, service } = setup();
    await service.list(OWNER, CLIENT);
    expect(db.client.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: CLIENT }, { agencyId: BOOTSTRAP_AGENCY_ID }] },
      }),
    );
    await service.list(MANAGER, CLIENT);
    expect(db.client.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: CLIENT }, { managerId: MANAGER.id }] },
      }),
    );
  });

  it('is a 404 for another Manager’s client and reads no fields', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.list(MANAGER, CLIENT)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(db.clientCustomField.findMany).not.toHaveBeenCalled();
  });
});

describe('ClientCustomFieldsService.create', () => {
  it('locks the client, stamps the agency, writes the field and a CREATED edit row in one transaction', async () => {
    const { db, service } = setup();
    db.clientCustomField.findMany.mockResolvedValue([{ position: 4 }]);
    const out = await service.create(MANAGER, CLIENT, {
      label: 'Shift',
      type: 'CHOICE',
      options: ['Day', 'Night'],
      required: true,
      reason: 'Client asked',
    });
    expect(out).toEqual({
      id: FIELD,
      label: 'Shift',
      type: 'CHOICE',
      options: ['Day', 'Night'],
      required: true,
      position: 5,
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(lockClient).toHaveBeenCalledWith(db, CLIENT);
    expect(db.clientCustomField.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, archivedAt: null },
      select: { position: true },
      orderBy: [{ position: 'desc' }],
      take: CLIENT_CUSTOM_FIELDS_MAX,
    });
    expect(db.clientCustomField.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        archivedAt: null,
        label: { equals: 'Shift', mode: 'insensitive' },
      },
      select: { id: true },
    });
    expect(db.clientCustomField.create).toHaveBeenCalledWith({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        clientId: CLIENT,
        label: 'Shift',
        type: 'CHOICE',
        options: ['Day', 'Night'],
        required: true,
        position: 5,
      },
      select: CLIENT_CUSTOM_FIELD_SELECT,
    });
    expect(db.clientCustomFieldEdit.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fieldId: FIELD,
        action: 'CREATED',
        after: {
          label: 'Shift',
          type: 'CHOICE',
          options: ['Day', 'Night'],
          required: true,
          position: 5,
        },
        reason: 'Client asked',
        changedById: MANAGER.id,
      },
    });
  });

  it('starts at position 0, not required, and drops options of a non-choice field', async () => {
    const { db, service } = setup();
    await service.create(OWNER, CLIENT, {
      label: 'Years in sales',
      type: 'NUMBER',
      options: ['ignored'],
    });
    expect(db.clientCustomField.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          options: [],
          required: false,
          position: 0,
        }),
      }),
    );
    expect(db.clientCustomFieldEdit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reason: null, changedById: OWNER.id }),
    });
  });

  it('keeps a position given by the caller', async () => {
    const { db, service } = setup();
    db.clientCustomField.findMany.mockResolvedValue([{ position: 9 }]);
    await service.create(OWNER, CLIENT, {
      label: 'A',
      type: 'TEXT',
      position: 2,
    });
    expect(db.clientCustomField.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ position: 2 }),
      }),
    );
  });

  it('is a 400 for a choice field with no options, before any write', async () => {
    const { db, service } = setup();
    await expect(
      service.create(OWNER, CLIENT, { label: 'Shift', type: 'CHOICE' }),
    ).rejects.toThrow(new BadRequestException(CHOICE_NEEDS_OPTIONS));
    await expect(
      service.create(OWNER, CLIENT, {
        label: 'Shift',
        type: 'CHOICE',
        options: [],
      }),
    ).rejects.toThrow(CHOICE_NEEDS_OPTIONS);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 400 when the client already has the most live fields', async () => {
    const { db, service } = setup();
    db.clientCustomField.findMany.mockResolvedValue(
      Array.from({ length: CLIENT_CUSTOM_FIELDS_MAX }, (_, i) => ({
        position: i,
      })),
    );
    await expect(
      service.create(OWNER, CLIENT, { label: 'One more', type: 'TEXT' }),
    ).rejects.toThrow(new BadRequestException(FIELDS_FULL));
    expect(db.clientCustomField.create).not.toHaveBeenCalled();
  });

  it('allows the last free slot (one under the cap)', async () => {
    const { db, service } = setup();
    db.clientCustomField.findMany.mockResolvedValue(
      Array.from({ length: CLIENT_CUSTOM_FIELDS_MAX - 1 }, (_, i) => ({
        position: CLIENT_CUSTOM_FIELDS_MAX - 2 - i,
      })),
    );
    await service.create(OWNER, CLIENT, { label: 'Last', type: 'TEXT' });
    expect(db.clientCustomField.create).toHaveBeenCalled();
  });

  it('is a 400 when a live field has the same name, ignoring case', async () => {
    const { db, service } = setup();
    db.clientCustomField.findFirst.mockResolvedValue({ id: 'other' });
    await expect(
      service.create(OWNER, CLIENT, { label: 'shift', type: 'TEXT' }),
    ).rejects.toThrow(new BadRequestException(LABEL_TAKEN));
    expect(db.clientCustomField.create).not.toHaveBeenCalled();
  });

  it('answers the same 400 when a racing write takes the name (unique index)', async () => {
    const { db, service } = setup();
    db.clientCustomField.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(
      service.create(OWNER, CLIENT, { label: 'Shift', type: 'TEXT' }),
    ).rejects.toThrow(LABEL_TAKEN);
  });

  it('rethrows any other write error', async () => {
    const { db, service } = setup();
    db.clientCustomField.create.mockRejectedValue(new Error('boom'));
    await expect(
      service.create(OWNER, CLIENT, { label: 'Shift', type: 'TEXT' }),
    ).rejects.toThrow('boom');
  });

  it('is a 404 for a client out of scope, with no write', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.create(MANAGER, CLIENT, { label: 'Shift', type: 'TEXT' }),
    ).rejects.toThrow(NotFoundException);
    expect(db.clientCustomField.create).not.toHaveBeenCalled();
    expect(db.clientCustomFieldEdit.create).not.toHaveBeenCalled();
  });

  it('is a 404 for an archived client (the lock refuses it)', async () => {
    const { db, service } = setup();
    vi.mocked(lockClient).mockRejectedValue(
      new NotFoundException('This client was not found.'),
    );
    await expect(
      service.create(OWNER, CLIENT, { label: 'Shift', type: 'TEXT' }),
    ).rejects.toThrow(NotFoundException);
    expect(db.clientCustomField.create).not.toHaveBeenCalled();
  });
});

describe('ClientCustomFieldsService.update', () => {
  function withField(db: ReturnType<typeof setup>['db'], field = TEXT_FIELD) {
    // liveField first, then the label check.
    db.clientCustomField.findFirst
      .mockResolvedValueOnce(field)
      .mockResolvedValueOnce(null);
  }

  it('changes the field and writes an UPDATED row with before and after', async () => {
    const { db, service } = setup();
    withField(db);
    const out = await service.update(MANAGER, CLIENT, FIELD, {
      label: 'Notice period served',
      required: true,
      reason: 'Fix',
    });
    expect(out).toMatchObject({
      label: 'Notice period served',
      required: true,
    });
    expect(lockClient).toHaveBeenCalledWith(db, CLIENT);
    expect(db.clientCustomField.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: FIELD, clientId: CLIENT, archivedAt: null },
      select: CLIENT_CUSTOM_FIELD_SELECT,
    });
    expect(db.clientCustomField.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        clientId: CLIENT,
        archivedAt: null,
        label: { equals: 'Notice period served', mode: 'insensitive' },
        id: { not: FIELD },
      },
      select: { id: true },
    });
    const after = {
      label: 'Notice period served',
      type: 'TEXT',
      options: [],
      required: true,
      position: 0,
    };
    expect(db.clientCustomField.update).toHaveBeenCalledWith({
      where: { id: FIELD },
      data: after,
      select: CLIENT_CUSTOM_FIELD_SELECT,
    });
    expect(db.clientCustomFieldEdit.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fieldId: FIELD,
        action: 'UPDATED',
        before: {
          label: 'Notice served',
          type: 'TEXT',
          options: [],
          required: false,
          position: 0,
        },
        after,
        reason: 'Fix',
        changedById: MANAGER.id,
      },
    });
  });

  it('writes nothing when nothing changed', async () => {
    const { db, service } = setup();
    withField(db);
    expect(
      await service.update(OWNER, CLIENT, FIELD, { label: 'Notice served' }),
    ).toEqual(TEXT_FIELD);
    expect(db.clientCustomField.update).not.toHaveBeenCalled();
    expect(db.clientCustomFieldEdit.create).not.toHaveBeenCalled();
  });

  it('skips the name check when only the case of the name changes', async () => {
    const { db, service } = setup();
    withField(db);
    await service.update(OWNER, CLIENT, FIELD, { label: 'NOTICE SERVED' });
    expect(db.clientCustomField.findFirst).toHaveBeenCalledTimes(1);
    expect(db.clientCustomField.update).toHaveBeenCalled();
  });

  it('is a 400 when turned into a choice field without options', async () => {
    const { db, service } = setup();
    withField(db);
    await expect(
      service.update(OWNER, CLIENT, FIELD, { type: 'CHOICE' }),
    ).rejects.toThrow(CHOICE_NEEDS_OPTIONS);
    expect(db.clientCustomField.update).not.toHaveBeenCalled();
  });

  it('clears the options when a choice field becomes text', async () => {
    const { db, service } = setup();
    withField(db, {
      ...TEXT_FIELD,
      type: 'CHOICE' as 'TEXT',
      options: ['Day'],
    });
    await service.update(OWNER, CLIENT, FIELD, { type: 'TEXT' });
    expect(db.clientCustomField.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'TEXT', options: [] }),
      }),
    );
  });

  it('keeps the stored options of a choice field when none are sent', async () => {
    const { db, service } = setup();
    withField(db, {
      ...TEXT_FIELD,
      type: 'CHOICE' as 'TEXT',
      options: ['Day'],
    });
    await service.update(OWNER, CLIENT, FIELD, { required: true });
    expect(db.clientCustomField.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ options: ['Day'], required: true }),
      }),
    );
  });

  it('is a 400 when the new name is taken', async () => {
    const { db, service } = setup();
    db.clientCustomField.findFirst
      .mockResolvedValueOnce(TEXT_FIELD)
      .mockResolvedValueOnce({ id: 'other' });
    await expect(
      service.update(OWNER, CLIENT, FIELD, { label: 'Shift' }),
    ).rejects.toThrow(LABEL_TAKEN);
  });

  it('is a 404 for an archived, missing or other client’s field', async () => {
    const { db, service } = setup();
    db.clientCustomField.findFirst.mockResolvedValue(null);
    await expect(
      service.update(OWNER, CLIENT, FIELD, { required: true }),
    ).rejects.toThrow(new NotFoundException(FIELD_NOT_FOUND));
  });

  it('is a 404 for a client out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.update(MANAGER, CLIENT, FIELD, { required: true }),
    ).rejects.toThrow('This client was not found.');
    expect(db.clientCustomField.update).not.toHaveBeenCalled();
  });
});

describe('ClientCustomFieldsService.archive', () => {
  it('archives the field and writes an ARCHIVED row with the field as it was', async () => {
    const { db, service } = setup();
    db.clientCustomField.findFirst.mockResolvedValue(TEXT_FIELD);
    expect(
      await service.archive(MANAGER, CLIENT, FIELD, { reason: 'Not needed' }),
    ).toEqual(TEXT_FIELD);
    expect(db.clientCustomField.update).toHaveBeenCalledWith({
      where: { id: FIELD },
      data: { archivedAt: expect.any(Date) },
    });
    expect(db.clientCustomFieldEdit.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fieldId: FIELD,
        action: 'ARCHIVED',
        before: {
          label: 'Notice served',
          type: 'TEXT',
          options: [],
          required: false,
          position: 0,
        },
        reason: 'Not needed',
        changedById: MANAGER.id,
      },
    });
  });

  it('is a 404 for a field already archived', async () => {
    const { db, service } = setup();
    db.clientCustomField.findFirst.mockResolvedValue(null);
    await expect(service.archive(OWNER, CLIENT, FIELD, {})).rejects.toThrow(
      FIELD_NOT_FOUND,
    );
    expect(db.clientCustomFieldEdit.create).not.toHaveBeenCalled();
  });

  it('is a 404 for a client out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.archive(MANAGER, CLIENT, FIELD, {})).rejects.toThrow(
      NotFoundException,
    );
    expect(db.clientCustomField.update).not.toHaveBeenCalled();
  });
});

describe('ClientCustomFieldsService.edits', () => {
  it('pages the client’s edit rows newest first with ISO dates', async () => {
    const { db, service } = setup();
    const at = new Date('2026-12-12T10:00:00Z');
    db.clientCustomFieldEdit.findMany.mockResolvedValue([
      {
        id: 'e1',
        fieldId: FIELD,
        action: 'CREATED',
        before: null,
        after: { ...TEXT_FIELD, id: undefined },
        reason: null,
        changedBy: { id: OWNER.id, name: 'Deepa' },
        createdAt: at,
      },
    ]);
    db.clientCustomFieldEdit.count.mockResolvedValue(21);
    const page = await service.edits(OWNER, CLIENT, { page: 2, pageSize: 20 });
    expect(page.total).toBe(21);
    expect(page.page).toBe(2);
    expect(page.items[0]).toMatchObject({
      id: 'e1',
      before: null,
      createdAt: '2026-12-12T10:00:00.000Z',
    });
    expect(db.clientCustomFieldEdit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(db.clientCustomFieldEdit.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
  });

  it('answers an empty page past the end', async () => {
    const { service } = setup();
    expect(
      await service.edits(OWNER, CLIENT, { page: 50, pageSize: 20 }),
    ).toEqual({ items: [], total: 0, page: 50, pageSize: 20 });
  });

  it('is a 404 for a client out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.edits(MANAGER, CLIENT, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(NotFoundException);
    expect(db.clientCustomFieldEdit.findMany).not.toHaveBeenCalled();
  });
});
