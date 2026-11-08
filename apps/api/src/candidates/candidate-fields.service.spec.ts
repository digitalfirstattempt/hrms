import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  CandidateFieldsService,
  FIELD_DUPLICATE,
  FIELD_NOT_FOUND,
} from './candidate-fields.service.js';

const CALLER = {
  id: 'owner-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};

function setup() {
  const field = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUniqueOrThrow: vi
      .fn()
      .mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    update: vi.fn().mockResolvedValue({ id: 'f1', hiddenFromRoles: [] }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = { candidateField: field, $executeRaw: vi.fn() };
  const prisma = {
    candidateField: field,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    ),
  };
  return { field, service: new CandidateFieldsService(prisma as never) };
}

const unique = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: '7',
  });

describe('CandidateFieldsService', () => {
  it('lists live fields as a page', async () => {
    const { field, service } = setup();
    field.findMany.mockResolvedValue([{ id: 'f1', hiddenFromRoles: [] }]);
    field.count.mockResolvedValue(1);
    const page = await service.list(CALLER, { page: 1, pageSize: 20 } as never);
    expect(page).toMatchObject({ items: [{ id: 'f1' }], total: 1, page: 1 });
    expect(field.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: CALLER.agencyId, archivedAt: null },
      }),
    );
  });

  describe('create', () => {
    it('stores a text field with no options', async () => {
      const { field, service } = setup();
      await service.create(CALLER, { label: 'Languages', type: 'TEXT' });
      expect(field.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            agencyId: CALLER.agencyId,
            label: 'Languages',
            type: 'TEXT',
            options: [],
            hint: null,
            hiddenFromRoles: [],
            requiredAtSubmission: false,
          },
        }),
      );
    });

    it('needs options for a choice field, once each', async () => {
      const { field, service } = setup();
      await expect(
        service.create(CALLER, { label: 'Shift', type: 'SELECT' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.create(CALLER, {
          label: 'Shift',
          type: 'SELECT',
          options: ['A', 'a'],
        }),
      ).rejects.toThrow('Each option can be listed once.');
      await expect(
        service.create(CALLER, { label: 'Text', type: 'TEXT', options: ['A'] }),
      ).rejects.toThrow('Only a choice field has options.');
      expect(field.create).not.toHaveBeenCalled();
    });

    it('stops at the limit with a 422', async () => {
      const { field, service } = setup();
      field.count.mockResolvedValue(30);
      await expect(
        service.create(CALLER, { label: 'One more', type: 'TEXT' }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('refuses a name that differs only in case, and a lost race on the index', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.create(CALLER, { label: 'languages', type: 'TEXT' }),
      ).rejects.toThrow(new ConflictException(FIELD_DUPLICATE));
      field.findFirst.mockResolvedValue(null);
      field.create.mockRejectedValue(unique());
      await expect(
        service.create(CALLER, { label: 'Languages', type: 'TEXT' }),
      ).rejects.toThrow(FIELD_DUPLICATE);
      field.create.mockRejectedValue(new Error('boom'));
      await expect(
        service.create(CALLER, { label: 'Languages', type: 'TEXT' }),
      ).rejects.toThrow('boom');
    });
  });

  describe('update', () => {
    it('is a 404 when the field is gone or archived', async () => {
      const { service } = setup();
      await expect(
        service.update(CALLER, 'f1', { label: 'x' }),
      ).rejects.toThrow(new NotFoundException(FIELD_NOT_FOUND));
    });

    it('rejects an explicit null label or option list with a 400, not a 500', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({
        type: 'SELECT',
        hiddenFromRoles: [],
        requiredAtSubmission: false,
      });
      await expect(
        service.update(CALLER, 'f1', { label: null as unknown as string }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.update(CALLER, 'f1', { options: null as unknown as string[] }),
      ).rejects.toThrow(BadRequestException);
      expect(field.update).not.toHaveBeenCalled();
    });

    it('checks options against the stored type and the name against the others', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValueOnce({
        type: 'TEXT',
        hiddenFromRoles: [],
        requiredAtSubmission: false,
      });
      await expect(
        service.update(CALLER, 'f1', { options: ['A'] }),
      ).rejects.toThrow(BadRequestException);
      field.findFirst
        .mockResolvedValueOnce({
          type: 'SELECT',
          hiddenFromRoles: [],
          requiredAtSubmission: false,
        })
        .mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.update(CALLER, 'f1', { label: 'Taken', options: ['A'] }),
      ).rejects.toThrow(FIELD_DUPLICATE);
      field.findFirst
        .mockResolvedValueOnce({
          type: 'SELECT',
          hiddenFromRoles: [],
          requiredAtSubmission: false,
        })
        .mockResolvedValueOnce(null);
      await service.update(CALLER, 'f1', {
        label: 'Free',
        options: ['A', 'B'],
      });
      expect(field.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            label: 'Free',
            options: ['A', 'B'],
            hint: undefined,
            hiddenFromRoles: undefined,
            requiredAtSubmission: undefined,
          },
        }),
      );
    });

    it('leaves the name check out when only the hint changes, and maps a unique violation', async () => {
      const { field, service } = setup();
      field.findFirst.mockResolvedValue({
        type: 'TEXT',
        hiddenFromRoles: [],
        requiredAtSubmission: false,
      });
      await service.update(CALLER, 'f1', { hint: null });
      expect(field.findFirst).toHaveBeenCalledTimes(1);
      field.update.mockRejectedValue(unique());
      await expect(service.update(CALLER, 'f1', { hint: 'x' })).rejects.toThrow(
        FIELD_DUPLICATE,
      );
    });
  });

  it('archive is a 404 when nothing was archived', async () => {
    const { field, service } = setup();
    await expect(service.archive(CALLER, 'f1')).resolves.toEqual({
      id: 'f1',
      hiddenFromRoles: [],
    });
    field.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(CALLER, 'f1')).rejects.toThrow(
      FIELD_NOT_FOUND,
    );
  });
});
