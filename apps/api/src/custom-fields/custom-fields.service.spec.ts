import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  CustomFieldsService,
  FIELD_DUPLICATE,
  FIELD_NOT_FOUND,
  REORDER_MISMATCH,
  REQUIRED_NOT_HIDDEN,
  SUBMISSION_ONLY_CANDIDATE,
  hiddenFieldIds,
  liveFieldDefs,
  APPLICATION_ONLY_CANDIDATE,
} from './custom-fields.service.js';

const CALLER = {
  id: 'owner-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const RECRUITER = { ...CALLER, id: 'rec-1', role: 'RECRUITER' as const };
const PAGE = { page: 1, pageSize: 20 } as never;

const FULL = {
  id: 'f1',
  entity: 'CANDIDATE',
  label: 'Languages',
  type: 'TEXT',
  options: [] as string[],
  hint: null,
  sortOrder: 0,
  required: false,
  hiddenFromRoles: [] as string[],
  requiredAtSubmission: false,
  askOnApplicationForms: false,
};

function setup() {
  const field = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findFirstOrThrow: vi.fn().mockResolvedValue(FULL),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: null } }),
    create: vi.fn().mockResolvedValue(FULL),
    update: vi.fn().mockResolvedValue(FULL),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const change = { create: vi.fn().mockResolvedValue({}) };
  const tx = {
    customField: field,
    customFieldChange: change,
    $executeRaw: vi.fn(),
  };
  const prisma = {
    customField: field,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    ),
  };
  return {
    field,
    change,
    tx,
    service: new CustomFieldsService(prisma as never),
  };
}

const unique = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: '7',
  });

const CURRENT = FULL;

describe('CustomFieldsService', () => {
  describe('list', () => {
    it('lists the live fields of one entity in the Owner order, in the caller agency', async () => {
      const { field, service } = setup();
      field.findMany.mockResolvedValue([
        { id: 'f1', hiddenFromRoles: ['RECRUITER', 'TL'] },
      ]);
      field.count.mockResolvedValue(1);
      const page = await service.list(CALLER, 'CLIENT', PAGE);
      expect(page).toMatchObject({ items: [{ id: 'f1' }], total: 1, page: 1 });
      const where = {
        agencyId: CALLER.agencyId,
        entity: 'CLIENT',
        archivedAt: null,
      };
      expect(field.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        }),
      );
      expect(field.count).toHaveBeenCalledWith({ where });
      // The Owner is told who a field is hidden from.
      expect(page.items[0].hiddenFromRoles).toEqual(['TL', 'RECRUITER']);
    });

    it('leaves out fields hidden from the caller role and does not name the hidden roles', async () => {
      const { field, service } = setup();
      field.findMany.mockResolvedValue([{ id: 'f1', hiddenFromRoles: ['TL'] }]);
      const page = await service.list(RECRUITER, 'VENDOR', PAGE);
      expect(field.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: CALLER.agencyId,
            entity: 'VENDOR',
            archivedAt: null,
            NOT: { hiddenFromRoles: { has: 'RECRUITER' } },
          },
        }),
      );
      expect(page.items[0].hiddenFromRoles).toEqual([]);
    });

    it('lists the archived fields to the Owner with archived=true (T-2424a)', async () => {
      const { field, service } = setup();
      field.findMany.mockResolvedValue([{ id: 'f1', hiddenFromRoles: [] }]);
      field.count.mockResolvedValue(1);
      await service.list(CALLER, 'CLIENT', {
        page: 1,
        pageSize: 20,
        skip: 0,
        take: 20,
        archived: true,
      } as never);
      const where = {
        agencyId: CALLER.agencyId,
        entity: 'CLIENT',
        archivedAt: { not: null },
      };
      expect(field.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(field.count).toHaveBeenCalledWith({ where });
    });

    it.each(['CLIENT', 'VENDOR'] as const)(
      'lists the %s fields to Accounts, without the ones hidden from it (T-2425)',
      async (entity) => {
        const { field, service } = setup();
        field.findMany.mockResolvedValue([]);
        field.count.mockResolvedValue(0);
        await service.list({ ...CALLER, role: 'ACCOUNTS' }, entity, PAGE);
        expect(field.count).toHaveBeenCalledWith({
          where: {
            agencyId: CALLER.agencyId,
            entity,
            archivedAt: null,
            NOT: { hiddenFromRoles: { has: 'ACCOUNTS' } },
          },
        });
      },
    );

    it.each(['CANDIDATE', 'REQUIREMENT'] as const)(
      'refuses the %s fields to Accounts, who cannot open those records (T-2425)',
      async (entity) => {
        const { field, service } = setup();
        await expect(
          service.list({ ...CALLER, role: 'ACCOUNTS' }, entity, PAGE),
        ).rejects.toMatchObject({ status: 403 });
        expect(field.findMany).not.toHaveBeenCalled();
      },
    );

    it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      'refuses the archived list to %s and reads nothing',
      async (role) => {
        const { field, service } = setup();
        await expect(
          service.list({ ...CALLER, role }, 'CLIENT', {
            page: 1,
            pageSize: 20,
            skip: 0,
            take: 20,
            archived: true,
          } as never),
        ).rejects.toMatchObject({ status: 403 });
        expect(field.findMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('create', () => {
    it('stores a text field with no options, first in its order', async () => {
      const { field, tx, service } = setup();
      await service.create(CALLER, {
        entity: 'CANDIDATE',
        label: 'Languages',
        type: 'TEXT',
      });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(field.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            agencyId: CALLER.agencyId,
            entity: 'CANDIDATE',
            label: 'Languages',
            type: 'TEXT',
            options: [],
            hint: null,
            sortOrder: 0,
            required: false,
            hiddenFromRoles: [],
            requiredAtSubmission: false,
            askOnApplicationForms: false,
          },
        }),
      );
    });

    it('appends after the highest position of the entity', async () => {
      const { field, service } = setup();
      field.aggregate.mockResolvedValue({ _max: { sortOrder: 6 } });
      await service.create(CALLER, {
        entity: 'REQUIREMENT',
        label: 'Budget code',
        type: 'TEXT',
      });
      expect(field.aggregate).toHaveBeenCalledWith({
        where: { agencyId: CALLER.agencyId, entity: 'REQUIREMENT' },
        _max: { sortOrder: true },
      });
      expect(field.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sortOrder: 7 }),
        }),
      );
    });

    it.each(['SELECT', 'MULTISELECT'] as const)(
      'needs options for a %s field, once each',
      async (type) => {
        const { field, service } = setup();
        await expect(
          service.create(CALLER, { entity: 'CLIENT', label: 'Tier', type }),
        ).rejects.toThrow(BadRequestException);
        await expect(
          service.create(CALLER, {
            entity: 'CLIENT',
            label: 'Tier',
            type,
            options: ['A', 'a'],
          }),
        ).rejects.toThrow('Each option can be listed once.');
        expect(field.create).not.toHaveBeenCalled();
        await service.create(CALLER, {
          entity: 'CLIENT',
          label: 'Tier',
          type,
          options: ['A', 'B'],
        });
        expect(field.create).toHaveBeenCalledTimes(1);
      },
    );

    it.each(['TEXT', 'TEXTAREA', 'URL', 'EMAIL', 'PHONE', 'NUMBER'] as const)(
      'refuses options on a %s field',
      async (type) => {
        const { field, service } = setup();
        await expect(
          service.create(CALLER, {
            entity: 'CLIENT',
            label: 'X',
            type,
            options: ['A'],
          }),
        ).rejects.toThrow('Only a choice field has options.');
        expect(field.create).not.toHaveBeenCalled();
      },
    );

    it('counts the cap per entity in the same transaction and stops at 30 with a 422', async () => {
      const { field, tx, service } = setup();
      field.count.mockResolvedValue(30);
      await expect(
        service.create(CALLER, {
          entity: 'VENDOR',
          label: 'One more',
          type: 'TEXT',
        }),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(field.count).toHaveBeenCalledWith({
        where: {
          agencyId: CALLER.agencyId,
          entity: 'VENDOR',
          archivedAt: null,
        },
      });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      field.count.mockResolvedValue(29);
      await service.create(CALLER, {
        entity: 'VENDOR',
        label: 'One more',
        type: 'TEXT',
      });
      expect(field.create).toHaveBeenCalledTimes(1);
    });

    it('checks the name inside the entity only, so another entity may reuse it', async () => {
      const { field, service } = setup();
      await service.create(CALLER, {
        entity: 'CLIENT',
        label: 'Region',
        type: 'TEXT',
      });
      expect(field.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: CALLER.agencyId,
          entity: 'CLIENT',
          archivedAt: null,
          label: { equals: 'Region', mode: 'insensitive' },
        },
        select: { id: true },
      });
    });

    it('refuses a name that differs only in case (409), and a lost race on the index', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.create(CALLER, {
          entity: 'CANDIDATE',
          label: 'languages',
          type: 'TEXT',
        }),
      ).rejects.toThrow(new ConflictException(FIELD_DUPLICATE));
      field.findFirst.mockResolvedValue(null);
      field.create.mockRejectedValue(unique());
      await expect(
        service.create(CALLER, {
          entity: 'CANDIDATE',
          label: 'Languages',
          type: 'TEXT',
        }),
      ).rejects.toThrow(FIELD_DUPLICATE);
      field.create.mockRejectedValue(new Error('boom'));
      await expect(
        service.create(CALLER, {
          entity: 'CANDIDATE',
          label: 'Languages',
          type: 'TEXT',
        }),
      ).rejects.toThrow('boom');
    });

    it('refuses a required field that is hidden, and required at submission outside candidates', async () => {
      const { field, service } = setup();
      await expect(
        service.create(CALLER, {
          entity: 'CANDIDATE',
          label: 'A',
          type: 'TEXT',
          hiddenFromRoles: ['RECRUITER'],
          requiredAtSubmission: true,
        }),
      ).rejects.toThrow(REQUIRED_NOT_HIDDEN);
      await expect(
        service.create(CALLER, {
          entity: 'CLIENT',
          label: 'A',
          type: 'TEXT',
          hiddenFromRoles: ['TL'],
          required: true,
        }),
      ).rejects.toThrow(REQUIRED_NOT_HIDDEN);
      await expect(
        service.create(CALLER, {
          entity: 'VENDOR',
          label: 'A',
          type: 'TEXT',
          requiredAtSubmission: true,
        }),
      ).rejects.toThrow(SUBMISSION_ONLY_CANDIDATE);
      expect(field.create).not.toHaveBeenCalled();
    });

    it('allows a required field with no hidden roles, and an empty hidden list', async () => {
      const { field, service } = setup();
      await service.create(CALLER, {
        entity: 'REQUIREMENT',
        label: 'A',
        type: 'TEXT',
        required: true,
        hiddenFromRoles: [],
      });
      expect(field.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ required: true }),
        }),
      );
    });
  });

  describe('per-agency advisory lock', () => {
    const lockCall = (tx: { $executeRaw: ReturnType<typeof vi.fn> }) => {
      const [strings, key] = tx.$executeRaw.mock.calls[0] as [string[], string];
      expect(strings.join('?')).toContain('pg_advisory_xact_lock');
      expect(strings.join('?')).not.toContain('LOCK TABLE');
      expect(key).toBe(`custom_fields:${CALLER.agencyId}`);
    };

    it('update takes the lock before reading the field', async () => {
      const { field, tx, service } = setup();
      await expect(
        service.update(CALLER, 'f1', { label: 'x' }),
      ).rejects.toThrow(NotFoundException);
      lockCall(tx);
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        field.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('reorder takes the lock before reading the live fields', async () => {
      const { field, tx, service } = setup();
      field.findMany.mockResolvedValueOnce([]);
      field.findMany.mockResolvedValueOnce([]);
      await service.reorder(CALLER, 'CLIENT', []);
      lockCall(tx);
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        field.findMany.mock.invocationCallOrder[0],
      );
    });

    it('create and restore use the same per-agency key', async () => {
      const { tx, service } = setup();
      await service
        .create(CALLER, { entity: 'CLIENT', label: 'A', type: 'TEXT' })
        .catch(() => undefined);
      lockCall(tx);
      tx.$executeRaw.mockClear();
      await service.restore(CALLER, 'f1').catch(() => undefined);
      lockCall(tx);
    });
  });

  describe('update', () => {
    it('is a 404 when the field is gone, archived or another agency', async () => {
      const { field, service } = setup();
      await expect(
        service.update(CALLER, 'f1', { label: 'x' }),
      ).rejects.toThrow(new NotFoundException(FIELD_NOT_FOUND));
      expect(field.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'f1', agencyId: CALLER.agencyId, archivedAt: null },
        }),
      );
    });

    it('rejects an explicit null label or option list with a 400, not a 500', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({ ...CURRENT, type: 'SELECT' });
      await expect(
        service.update(CALLER, 'f1', { label: null as unknown as string }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.update(CALLER, 'f1', { options: null as unknown as string[] }),
      ).rejects.toThrow(BadRequestException);
      expect(field.update).not.toHaveBeenCalled();
    });

    it('checks options against the stored type and the name against the same entity', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValueOnce(CURRENT);
      await expect(
        service.update(CALLER, 'f1', { options: ['A'] }),
      ).rejects.toThrow(BadRequestException);
      field.findFirst
        .mockResolvedValueOnce({ ...CURRENT, entity: 'CLIENT', type: 'SELECT' })
        .mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.update(CALLER, 'f1', { label: 'Taken', options: ['A'] }),
      ).rejects.toThrow(FIELD_DUPLICATE);
      expect(field.findFirst).toHaveBeenLastCalledWith({
        where: {
          agencyId: CALLER.agencyId,
          entity: 'CLIENT',
          archivedAt: null,
          label: { equals: 'Taken', mode: 'insensitive' },
          id: { not: 'f1' },
        },
        select: { id: true },
      });
      field.findFirst
        .mockResolvedValueOnce({ ...CURRENT, type: 'MULTISELECT' })
        .mockResolvedValueOnce(null);
      await service.update(CALLER, 'f1', {
        label: 'Free',
        options: ['A', 'B'],
      });
      expect(field.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'f1' },
          data: {
            label: 'Free',
            options: ['A', 'B'],
            hint: undefined,
            required: undefined,
            hiddenFromRoles: undefined,
            requiredAtSubmission: undefined,
          },
        }),
      );
    });

    it('needs a choice field to keep at least one option', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({ ...CURRENT, type: 'MULTISELECT' });
      await expect(
        service.update(CALLER, 'f1', { options: [] }),
      ).rejects.toThrow('Give a choice field at least one option.');
    });

    it('never changes the type or the entity (not in the data written)', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue(CURRENT);
      await service.update(CALLER, 'f1', { hint: 'x' });
      const data = field.update.mock.calls[0][0].data as Record<
        string,
        unknown
      >;
      expect(data).not.toHaveProperty('type');
      expect(data).not.toHaveProperty('entity');
      expect(data).not.toHaveProperty('agencyId');
    });

    it('leaves the name check out when only the hint changes, and maps a unique violation', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue(CURRENT);
      await service.update(CALLER, 'f1', { hint: null });
      expect(field.findFirst).toHaveBeenCalledTimes(1);
      field.update.mockRejectedValue(unique());
      await expect(service.update(CALLER, 'f1', { hint: 'x' })).rejects.toThrow(
        FIELD_DUPLICATE,
      );
    });

    it('checks the merged visibility: hiding a required field, or requiring a hidden one, is a 400', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({ ...CURRENT, required: true });
      await expect(
        service.update(CALLER, 'f1', { hiddenFromRoles: ['TL'] }),
      ).rejects.toThrow(REQUIRED_NOT_HIDDEN);
      field.findFirst.mockResolvedValue({
        ...CURRENT,
        hiddenFromRoles: ['TL'],
      });
      await expect(
        service.update(CALLER, 'f1', { required: true }),
      ).rejects.toThrow(REQUIRED_NOT_HIDDEN);
      field.findFirst.mockResolvedValue({
        ...CURRENT,
        entity: 'CLIENT',
      });
      await expect(
        service.update(CALLER, 'f1', { requiredAtSubmission: true }),
      ).rejects.toThrow(SUBMISSION_ONLY_CANDIDATE);
      // Un-hiding while requiring is fine.
      field.findFirst.mockResolvedValue({
        ...CURRENT,
        hiddenFromRoles: ['TL'],
      });
      await service.update(CALLER, 'f1', {
        required: true,
        hiddenFromRoles: [],
      });
      expect(field.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('archive', () => {
    it('archives inside the agency and is a 404 when nothing was archived', async () => {
      const { field, service } = setup();
      await expect(service.archive(CALLER, 'f1')).resolves.toEqual(FULL);
      expect(field.updateMany).toHaveBeenCalledWith({
        where: { id: 'f1', agencyId: CALLER.agencyId, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(field.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'f1', agencyId: CALLER.agencyId },
        }),
      );
      field.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(CALLER, 'f1')).rejects.toThrow(
        FIELD_NOT_FOUND,
      );
    });
  });

  describe('restore', () => {
    it('brings an archived field back at the end of its entity', async () => {
      const { field, tx, service } = setup();
      field.findFirst
        .mockResolvedValueOnce({
          ...FULL,
          entity: 'CLIENT',
          label: 'Region',
          archivedAt: new Date('2026-11-01T00:00:00.000Z'),
        })
        .mockResolvedValueOnce(null);
      field.aggregate.mockResolvedValue({ _max: { sortOrder: 4 } });
      await service.restore(CALLER, 'f1');
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(field.findFirst).toHaveBeenNthCalledWith(1, {
        where: {
          id: 'f1',
          agencyId: CALLER.agencyId,
          archivedAt: { not: null },
        },
        select: expect.objectContaining({ archivedAt: true, label: true }),
      });
      expect(field.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'f1' },
          data: { archivedAt: null, sortOrder: 5 },
        }),
      );
    });

    it('is a 404 when the field is live, gone or in another agency', async () => {
      const { field, service } = setup();
      await expect(service.restore(CALLER, 'f1')).rejects.toThrow(
        new NotFoundException(FIELD_NOT_FOUND),
      );
      expect(field.update).not.toHaveBeenCalled();
    });

    it('checks the cap again: 422 when the entity is full', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValueOnce({
        entity: 'VENDOR',
        label: 'Region',
      });
      field.count.mockResolvedValue(30);
      await expect(service.restore(CALLER, 'f1')).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(field.update).not.toHaveBeenCalled();
    });

    it('checks the name again: 409 when a live field took it, also on a lost race', async () => {
      const { field, service } = setup();
      field.findFirst
        .mockResolvedValueOnce({ entity: 'CLIENT', label: 'Region' })
        .mockResolvedValueOnce({ id: 'other' });
      await expect(service.restore(CALLER, 'f1')).rejects.toThrow(
        new ConflictException(FIELD_DUPLICATE),
      );
      field.findFirst
        .mockResolvedValueOnce({ entity: 'CLIENT', label: 'Region' })
        .mockResolvedValueOnce(null);
      field.update.mockRejectedValue(unique());
      await expect(service.restore(CALLER, 'f1')).rejects.toThrow(
        FIELD_DUPLICATE,
      );
    });
  });

  describe('reorder', () => {
    it('writes the positions in the given order and returns the list', async () => {
      const { field, service } = setup();
      field.findMany
        .mockResolvedValueOnce([
          { id: 'a', entity: 'CLIENT', sortOrder: 0 },
          { id: 'b', entity: 'CLIENT', sortOrder: 1 },
          { id: 'c', entity: 'CLIENT', sortOrder: 2 },
        ])
        .mockResolvedValueOnce([{ id: 'c', hiddenFromRoles: [] }]);
      const page = await service.reorder(CALLER, 'CLIENT', ['c', 'a', 'b']);
      expect(field.findMany).toHaveBeenNthCalledWith(1, {
        where: {
          agencyId: CALLER.agencyId,
          entity: 'CLIENT',
          archivedAt: null,
        },
        select: { id: true, entity: true, sortOrder: true },
      });
      expect(field.updateMany.mock.calls.map((c) => c[0])).toEqual([
        {
          where: {
            id: 'c',
            agencyId: CALLER.agencyId,
            entity: 'CLIENT',
            archivedAt: null,
          },
          data: { sortOrder: 0 },
        },
        expect.objectContaining({ data: { sortOrder: 1 } }),
        expect.objectContaining({ data: { sortOrder: 2 } }),
      ]);
      expect(page).toMatchObject({ total: 1, page: 1 });
    });

    it.each([
      ['a missing field', ['a', 'b']],
      ['an extra field', ['a', 'b', 'c', 'd']],
      ['an unknown id (another entity or agency)', ['a', 'b', 'x']],
      ['a repeated id', ['a', 'a', 'b']],
    ])('is a 400 for %s', async (_name, ids) => {
      const { field, service } = setup();
      field.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
      await expect(service.reorder(CALLER, 'CLIENT', ids)).rejects.toThrow(
        new BadRequestException(REORDER_MISMATCH),
      );
      expect(field.updateMany).not.toHaveBeenCalled();
    });

    it('accepts an empty list for an entity with no fields', async () => {
      const { field, service } = setup();
      const page = await service.reorder(CALLER, 'VENDOR', []);
      expect(field.updateMany).not.toHaveBeenCalled();
      expect(page).toMatchObject({ items: [], total: 0, pageSize: 1 });
    });
  });
});

describe('definition change trail (T-2420, D-22407)', () => {
  const base = {
    agencyId: CALLER.agencyId,
    changedById: CALLER.id,
  };
  const SNAP = {
    label: 'Languages',
    type: 'TEXT',
    options: [],
    hint: null,
    sortOrder: 0,
    required: false,
    hiddenFromRoles: [],
    requiredAtSubmission: false,
    askOnApplicationForms: false,
    archivedAt: null,
  };

  it('create writes a CREATED row in the same transaction: who, agency, field id, no from', async () => {
    const { change, service } = setup();
    await service.create(CALLER, {
      entity: 'CANDIDATE',
      label: 'Languages',
      type: 'TEXT',
    });
    expect(change.create).toHaveBeenCalledTimes(1);
    expect(change.create).toHaveBeenCalledWith({
      data: {
        ...base,
        entity: 'CANDIDATE',
        fieldId: 'f1',
        action: 'CREATED',
        fromDefinition: undefined,
        toDefinition: SNAP,
      },
    });
  });

  it('update writes UPDATED with the definition before and after', async () => {
    const { field, change, service } = setup();
    field.findFirst.mockResolvedValueOnce(FULL);
    field.update.mockResolvedValue({ ...FULL, hint: 'Spoken' });
    await service.update(CALLER, 'f1', { hint: 'Spoken' });
    expect(change.create).toHaveBeenCalledWith({
      data: {
        ...base,
        entity: 'CANDIDATE',
        fieldId: 'f1',
        action: 'UPDATED',
        fromDefinition: SNAP,
        toDefinition: { ...SNAP, hint: 'Spoken' },
      },
    });
  });

  it('archive writes ARCHIVED inside a transaction, with the archive time in the to side', async () => {
    const { change, tx, service } = setup();
    await service.archive(CALLER, 'f1');
    const data = change.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      ...base,
      fieldId: 'f1',
      action: 'ARCHIVED',
      fromDefinition: SNAP,
    });
    expect(data.toDefinition.archivedAt).toEqual(expect.any(String));
    expect(tx.customFieldChange).toBe(change);
  });

  it('archive of a missing field writes no row and is a 404', async () => {
    const { field, change, service } = setup();
    field.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(CALLER, 'f1')).rejects.toThrow(
      FIELD_NOT_FOUND,
    );
    expect(change.create).not.toHaveBeenCalled();
  });

  it('restore writes RESTORED from the archived definition to the live one', async () => {
    const { field, change, service } = setup();
    field.findFirst
      .mockResolvedValueOnce({
        ...FULL,
        archivedAt: new Date('2026-11-01T00:00:00.000Z'),
      })
      .mockResolvedValueOnce(null);
    await service.restore(CALLER, 'f1');
    expect(change.create).toHaveBeenCalledWith({
      data: {
        ...base,
        entity: 'CANDIDATE',
        fieldId: 'f1',
        action: 'RESTORED',
        fromDefinition: { ...SNAP, archivedAt: '2026-11-01T00:00:00.000Z' },
        toDefinition: SNAP,
      },
    });
  });

  it('reorder writes one REORDERED row per field that moved, with from and to position', async () => {
    const { field, change, service } = setup();
    field.findMany
      .mockResolvedValueOnce([
        { id: 'a', entity: 'CLIENT', sortOrder: 0 },
        { id: 'b', entity: 'CLIENT', sortOrder: 1 },
        { id: 'c', entity: 'CLIENT', sortOrder: 2 },
      ])
      .mockResolvedValueOnce([]);
    await service.reorder(CALLER, 'CLIENT', ['a', 'c', 'b']);
    expect(change.create.mock.calls.map((c) => c[0].data)).toEqual([
      {
        ...base,
        entity: 'CLIENT',
        fieldId: 'c',
        action: 'REORDERED',
        fromDefinition: { sortOrder: 2 },
        toDefinition: { sortOrder: 1 },
      },
      {
        ...base,
        entity: 'CLIENT',
        fieldId: 'b',
        action: 'REORDERED',
        fromDefinition: { sortOrder: 1 },
        toDefinition: { sortOrder: 2 },
      },
    ]);
  });

  it('reorder in the same order, and a refused reorder, write no row', async () => {
    const { field, change, service } = setup();
    field.findMany
      .mockResolvedValueOnce([{ id: 'a', entity: 'CLIENT', sortOrder: 0 }])
      .mockResolvedValueOnce([]);
    await service.reorder(CALLER, 'CLIENT', ['a']);
    field.findMany.mockResolvedValueOnce([
      { id: 'a', entity: 'CLIENT', sortOrder: 0 },
    ]);
    await expect(service.reorder(CALLER, 'CLIENT', ['x'])).rejects.toThrow(
      REORDER_MISMATCH,
    );
    expect(change.create).not.toHaveBeenCalled();
  });

  it('a failed write (duplicate name) writes no row', async () => {
    const { field, change, service } = setup();
    field.create.mockRejectedValue(unique());
    await expect(
      service.create(CALLER, { entity: 'CANDIDATE', label: 'X', type: 'TEXT' }),
    ).rejects.toThrow(ConflictException);
    expect(change.create).not.toHaveBeenCalled();
  });

  it('never stores a record value: the snapshot has only definition keys', async () => {
    const { change, service } = setup();
    await service.create(CALLER, {
      entity: 'CANDIDATE',
      label: 'Languages',
      type: 'TEXT',
    });
    expect(
      Object.keys(change.create.mock.calls[0][0].data.toDefinition),
    ).toEqual(Object.keys(SNAP));
  });
});

describe('hiddenFieldIds', () => {
  it('is empty for the Owner and for no role, without a query', async () => {
    const db = { customField: { findMany: vi.fn() } };
    expect(await hiddenFieldIds(db as never, 'a', 'BOSS', 'CANDIDATE')).toEqual(
      new Set(),
    );
    expect(await hiddenFieldIds(db as never, 'a', undefined, 'CLIENT')).toEqual(
      new Set(),
    );
    expect(db.customField.findMany).not.toHaveBeenCalled();
  });

  it('reads the fields hidden from the role, for one entity in one agency', async () => {
    const db = {
      customField: { findMany: vi.fn().mockResolvedValue([{ id: 'x' }]) },
    };
    expect(await hiddenFieldIds(db as never, 'ag', 'TL', 'VENDOR')).toEqual(
      new Set(['x']),
    );
    expect(db.customField.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: 'ag',
        entity: 'VENDOR',
        hiddenFromRoles: { has: 'TL' },
      },
      select: { id: true },
    });
  });
});

describe('ask on application forms (T-2511, D-22511)', () => {
  it('is stored and logged when the Owner turns it on for a candidate field', async () => {
    const { field, change, service } = setup();
    field.create.mockResolvedValue({ ...FULL, askOnApplicationForms: true });
    const saved = await service.create(CALLER, {
      entity: 'CANDIDATE',
      label: 'Product',
      type: 'TEXT',
      askOnApplicationForms: true,
    });
    expect(field.create.mock.calls[0][0].data.askOnApplicationForms).toBe(true);
    expect(saved.askOnApplicationForms).toBe(true);
    expect(
      change.create.mock.calls[0][0].data.toDefinition.askOnApplicationForms,
    ).toBe(true);
  });

  it('an edit writes it with its from and to, and leaves it alone when not sent', async () => {
    const { field, change, service } = setup();
    field.findFirst.mockResolvedValue({ ...FULL, entity: 'CANDIDATE' });
    field.update.mockResolvedValue({
      ...FULL,
      entity: 'CANDIDATE',
      askOnApplicationForms: true,
    });
    await service.update(CALLER, 'f1', { askOnApplicationForms: true });
    expect(field.update.mock.calls[0][0].data.askOnApplicationForms).toBe(true);
    const row = change.create.mock.calls[0][0].data;
    expect(row.fromDefinition.askOnApplicationForms).toBe(false);
    expect(row.toDefinition.askOnApplicationForms).toBe(true);
    await service.update(CALLER, 'f1', { required: true });
    expect(
      field.update.mock.calls[1][0].data.askOnApplicationForms,
    ).toBeUndefined();
  });

  it.each(['CLIENT', 'REQUIREMENT', 'VENDOR'] as const)(
    'is refused on a %s field, on create and on edit, with nothing written',
    async (entity) => {
      const { field, service } = setup();
      await expect(
        service.create(CALLER, {
          entity,
          label: 'Product',
          type: 'TEXT',
          askOnApplicationForms: true,
        }),
      ).rejects.toThrow(APPLICATION_ONLY_CANDIDATE);
      field.findFirst.mockResolvedValue({ ...FULL, entity });
      await expect(
        service.update(CALLER, 'f1', { askOnApplicationForms: true }),
      ).rejects.toThrow(APPLICATION_ONLY_CANDIDATE);
      expect(field.create).not.toHaveBeenCalled();
      expect(field.update).not.toHaveBeenCalled();
    },
  );

  it('false is accepted on any kind of field', async () => {
    const { field, service } = setup();
    await service.create(CALLER, {
      entity: 'CLIENT',
      label: 'Product',
      type: 'TEXT',
      askOnApplicationForms: false,
    });
    expect(field.create).toHaveBeenCalledTimes(1);
  });
});

describe('liveFieldDefs', () => {
  it.each([
    ['BOSS', undefined],
    [undefined, undefined],
    ['MANAGER', { hiddenFromRoles: { has: 'MANAGER' } }],
    ['ACCOUNTS', { hiddenFromRoles: { has: 'ACCOUNTS' } }],
  ] as const)(
    '%s reads the live fields of the agency and kind it may see',
    async (role, not) => {
      const field = { findMany: vi.fn().mockResolvedValue([]) };
      await liveFieldDefs(
        { customField: field } as never,
        { agencyId: CALLER.agencyId, role },
        'VENDOR',
      );
      const { where, select } = field.findMany.mock.calls[0][0];
      expect(where).toEqual({
        agencyId: CALLER.agencyId,
        entity: 'VENDOR',
        archivedAt: null,
        ...(not && { NOT: not }),
      });
      expect(select.required).toBe(true);
    },
  );
});
