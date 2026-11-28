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
} from './custom-fields.service.js';

const CALLER = {
  id: 'owner-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const RECRUITER = { ...CALLER, id: 'rec-1', role: 'RECRUITER' as const };
const PAGE = { page: 1, pageSize: 20 } as never;

function setup() {
  const field = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findFirstOrThrow: vi
      .fn()
      .mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: null } }),
    create: vi.fn().mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    update: vi.fn().mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = { customField: field, $executeRaw: vi.fn() };
  const prisma = {
    customField: field,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    ),
  };
  return { field, tx, service: new CustomFieldsService(prisma as never) };
}

const unique = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: '7',
  });

const CURRENT = {
  entity: 'CANDIDATE',
  type: 'TEXT',
  hiddenFromRoles: [],
  required: false,
  requiredAtSubmission: false,
};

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
      await expect(service.archive(CALLER, 'f1')).resolves.toEqual({
        id: 'f1',
        hiddenFromRoles: [],
      });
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
        .mockResolvedValueOnce({ entity: 'CLIENT', label: 'Region' })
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
        select: { entity: true, label: true },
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
        .mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
        .mockResolvedValueOnce([{ id: 'c', hiddenFromRoles: [] }]);
      const page = await service.reorder(CALLER, 'CLIENT', ['c', 'a', 'b']);
      expect(field.findMany).toHaveBeenNthCalledWith(1, {
        where: {
          agencyId: CALLER.agencyId,
          entity: 'CLIENT',
          archivedAt: null,
        },
        select: { id: true },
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
