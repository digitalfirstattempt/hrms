import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeductionOverridesService } from './deduction-overrides.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const PERSON = '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const UPDATED = new Date('2026-10-17T10:00:00Z');
/** The tenant filter every read and write carries (D-600): the override's person is in the caller's agency. */
const OF_AGENCY = { user: { agencyId: caller.agencyId } };

const row = {
  id: ID,
  exempt: false,
  kind: 'PERCENT_OF_GROSS' as const,
  value: 500,
  capPaise: null,
  updatedAt: UPDATED,
  user: { id: PERSON, name: 'Deepa' },
  component: { id: 'c1', name: 'Provident fund' },
};

describe('DeductionOverridesService', () => {
  let prisma: {
    deductionOverride: Record<
      'findMany' | 'count' | 'findFirst' | 'updateMany' | 'create',
      ReturnType<typeof vi.fn>
    >;
    user: { findFirst: ReturnType<typeof vi.fn> };
    deductionComponent: { findFirst: ReturnType<typeof vi.fn> };
    deductionOverrideChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    $transaction: ReturnType<typeof vi.fn>;
    $executeRaw: ReturnType<typeof vi.fn>;
  };
  let service: DeductionOverridesService;

  beforeEach(() => {
    prisma = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      deductionOverride: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue(row),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: PERSON }) },
      deductionComponent: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'c1', seriesId: 'series-1' }),
      },
      deductionOverrideChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new DeductionOverridesService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('pages only the overrides of people in the caller’s agency', async () => {
      const page = await service.list(caller, {
        page: 1,
        pageSize: 10,
        userId: PERSON,
      });
      const where = { ...OF_AGENCY, archivedAt: null, userId: PERSON };
      expect(prisma.deductionOverride.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 0, take: 10 }),
      );
      expect(prisma.deductionOverride.count).toHaveBeenCalledWith({ where });
      expect(page.items).toEqual([
        { ...row, updatedAt: UPDATED.toISOString() },
      ]);
    });
  });

  describe('changes', () => {
    it('pages and counts only the log of the caller’s agency’s overrides', async () => {
      await service.changes(caller, { page: 1, pageSize: 10 });
      const where = { override: OF_AGENCY };
      expect(prisma.deductionOverrideChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.deductionOverrideChange.count).toHaveBeenCalledWith({
        where,
      });
    });
  });

  describe('update', () => {
    it('finds the row inside the caller’s agency, in the transaction', async () => {
      await service.update(caller, ID, { value: 700 });
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverride.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.deductionOverrideChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ overrideId: ID, action: 'UPDATED' }),
      });
    });

    it('is 404 for another agency’s override and writes nothing', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.update(caller, ID, { value: 700 })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it('finds the row inside the caller’s agency, in the transaction', async () => {
      await service.archive(caller, ID);
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverride.updateMany).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it('is 404 for another agency’s override and writes nothing', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });

  describe('create across versions (T-2337)', () => {
    const dto = {
      userId: PERSON,
      componentId: 'c1-v2',
      exempt: true,
    };

    it('refuses a second exception for another version of the same component', async () => {
      // An exception already follows the series (it was made on version 1).
      prisma.deductionOverride.findFirst.mockResolvedValue({ id: ID });
      await expect(service.create(caller, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: {
          userId: PERSON,
          archivedAt: null,
          component: { seriesId: 'series-1' },
        },
        select: { id: true },
      });
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
    });

    it('writes it when the series has none', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await service.create(caller, dto);
      expect(prisma.deductionOverride.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('create (rules, scope and audit row)', () => {
    const base = { userId: PERSON, componentId: 'c1' };

    beforeEach(() => {
      // No other override of the series, so the create path runs.
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
    });

    it.each([
      ['a kind', { kind: 'PERCENT_OF_GROSS' as const }],
      ['a value', { value: 500 }],
      ['a cap', { capPaise: 100000 }],
    ])('refuses an exempt person who also has %s', async (_n, extra) => {
      await expect(
        service.create(caller, { ...base, exempt: true, ...extra }),
      ).rejects.toThrow(
        new BadRequestException('An exempt person has no rate.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['no value', { kind: 'FLAT_PAISE' as const }],
      ['no kind', { value: 4000 }],
      ['neither', {}],
    ])('needs kind and value when not exempt (%s)', async (_n, extra) => {
      await expect(
        service.create(caller, { ...base, exempt: false, ...extra }),
      ).rejects.toThrow(
        new BadRequestException('Enter the rate this person pays instead.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('passes the pay-component rule message through and writes nothing', async () => {
      await expect(
        service.create(caller, {
          ...base,
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 10_001,
        }),
      ).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
      await expect(
        service.create(caller, {
          ...base,
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 4000,
          capPaise: 100,
        }),
      ).rejects.toThrow(
        new BadRequestException('A cap only applies to a percentage.'),
      );
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
    });

    it('404s when the person is not in the agency or is archived, looking inside the agency only', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.create(caller, { ...base, exempt: true }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: PERSON,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
    });

    it('404s when the component is in another agency or archived', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.create(caller, { ...base, exempt: true }),
      ).rejects.toThrow(new NotFoundException('This deduction was not found.'));
      expect(prisma.deductionComponent.findFirst).toHaveBeenCalledWith({
        where: { id: 'c1', agencyId: caller.agencyId, archivedAt: null },
        select: { id: true, seriesId: true },
      });
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
    });

    it('maps a unique violation on the write to the duplicate sentence', async () => {
      prisma.deductionOverride.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.create(caller, { ...base, exempt: true }),
      ).rejects.toThrow(
        new ConflictException(
          'This person already has an exception for this deduction.',
        ),
      );
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });

    it('rethrows any other error unchanged', async () => {
      const boom = new Error('connection lost');
      prisma.deductionOverride.create.mockRejectedValue(boom);
      await expect(
        service.create(caller, { ...base, exempt: true }),
      ).rejects.toBe(boom);
    });

    it('writes an exempt override with a CREATED audit row and the caller as author', async () => {
      prisma.deductionOverride.create.mockResolvedValue({
        ...row,
        exempt: true,
        kind: null,
        value: null,
        capPaise: null,
      });
      const res = await service.create(caller, { ...base, exempt: true });
      expect(prisma.deductionOverride.create).toHaveBeenCalledWith({
        data: {
          userId: PERSON,
          componentId: 'c1',
          exempt: true,
          kind: null,
          value: null,
          capPaise: null,
          createdById: ME,
        },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverrideChange.create).toHaveBeenCalledWith({
        data: {
          overrideId: ID,
          action: 'CREATED',
          toValue: { exempt: true, kind: null, value: null, capPaise: null },
          changedById: ME,
        },
      });
      expect(res.exempt).toBe(true);
      expect(res.updatedAt).toBe(UPDATED.toISOString());
    });

    it('writes a rated override with the cap defaulting to null', async () => {
      await service.create(caller, {
        ...base,
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 500,
      });
      expect(prisma.deductionOverride.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            exempt: false,
            kind: 'PERCENT_OF_GROSS',
            value: 500,
            capPaise: null,
          }),
        }),
      );
    });

    it('lets a new override through when the earlier one on the series is archived', async () => {
      // The series look-up filters archivedAt: null, so an archived one is never returned.
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await service.create(caller, { ...base, exempt: true });
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ archivedAt: null }),
        }),
      );
      expect(prisma.deductionOverride.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('update (rules)', () => {
    it('404s for an archived or missing override, filtering archivedAt', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.update(caller, ID, { value: 700 })).rejects.toThrow(
        new NotFoundException('This exception was not found.'),
      );
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ archivedAt: null }),
        }),
      );
    });

    it('writes nothing and returns the current row when nothing effectively changes', async () => {
      const res = await service.update(caller, ID, { value: 500 });
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
      expect(res).toEqual({ ...row, updatedAt: UPDATED.toISOString() });
    });

    it('writes nothing for an empty edit', async () => {
      await service.update(caller, ID, {});
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
    });

    it('clears the rate when switched to exempt and logs from and to', async () => {
      await service.update(caller, ID, { exempt: true });
      expect(prisma.deductionOverride.updateMany).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        data: { exempt: true, kind: null, value: null, capPaise: null },
      });
      expect(prisma.deductionOverrideChange.create).toHaveBeenCalledWith({
        data: {
          overrideId: ID,
          action: 'UPDATED',
          fromValue: {
            exempt: false,
            kind: 'PERCENT_OF_GROSS',
            value: 500,
            capPaise: null,
          },
          toValue: { exempt: true, kind: null, value: null, capPaise: null },
          changedById: ME,
        },
      });
    });

    describe('from exempt', () => {
      const exemptRow = {
        ...row,
        exempt: true,
        kind: null,
        value: null,
        capPaise: null,
      };
      beforeEach(() => {
        prisma.deductionOverride.findFirst.mockResolvedValue(exemptRow);
      });

      it('needs a kind and value to become rated', async () => {
        await expect(
          service.update(caller, ID, { exempt: false }),
        ).rejects.toThrow(
          new BadRequestException('Enter the rate this person pays instead.'),
        );
        expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      });

      it('becomes rated when kind and value are sent', async () => {
        await service.update(caller, ID, {
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 4000,
        });
        expect(prisma.deductionOverride.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              exempt: false,
              kind: 'FLAT_PAISE',
              value: 4000,
              capPaise: null,
            },
          }),
        );
      });

      it('refuses a rate sent to a person who stays exempt', async () => {
        await expect(
          service.update(caller, ID, { value: 300 }),
        ).rejects.toThrow(
          new BadRequestException('An exempt person has no rate.'),
        );
        expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      });
    });

    it('clears the cap with null and keeps it when the field is left out', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue({
        ...row,
        capPaise: 150_000,
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.deductionOverride.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: {
            exempt: false,
            kind: 'PERCENT_OF_GROSS',
            value: 500,
            capPaise: null,
          },
        }),
      );
      prisma.deductionOverride.updateMany.mockClear();
      await service.update(caller, ID, {});
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      await service.update(caller, ID, { value: 600 });
      expect(prisma.deductionOverride.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ value: 600, capPaise: 150_000 }),
        }),
      );
    });

    it('refuses a change that breaks the pay-component rule', async () => {
      await expect(
        service.update(caller, ID, { value: 10_001 }),
      ).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
    });
  });

  describe('archive (audit)', () => {
    it('sets archivedAt and logs ARCHIVED with the same fields before and after', async () => {
      const res = await service.archive(caller, ID);
      const fields = {
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 500,
        capPaise: null,
      };
      expect(prisma.deductionOverrideChange.create).toHaveBeenCalledWith({
        data: {
          overrideId: ID,
          action: 'ARCHIVED',
          fromValue: fields,
          toValue: fields,
          changedById: ME,
        },
      });
      expect(res.id).toBe(ID);
    });

    it('404s the second time, because the look-up skips archived rows', async () => {
      await service.archive(caller, ID);
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        new NotFoundException('This exception was not found.'),
      );
      expect(prisma.deductionOverride.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ archivedAt: null }),
        }),
      );
      expect(prisma.deductionOverride.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('boundaries and paging', () => {
    const base = { userId: PERSON, componentId: 'c1' };

    beforeEach(() => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
    });

    it('treats a cap of 0 as a value: an exempt person with capPaise 0 is refused', async () => {
      await expect(
        service.create(caller, { ...base, exempt: true, capPaise: 0 }),
      ).rejects.toThrow(
        new BadRequestException('An exempt person has no rate.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a flat rate with a cap of 0 (0 is not "no cap")', async () => {
      await expect(
        service.create(caller, {
          ...base,
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 50_000,
          capPaise: 0,
        }),
      ).rejects.toThrow(
        new BadRequestException('A cap only applies to a percentage.'),
      );
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });

    it('accepts a percentage of exactly 100% and refuses one basis point more', async () => {
      await service.create(caller, {
        ...base,
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 10_000,
      });
      expect(prisma.deductionOverride.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            kind: 'PERCENT_OF_GROSS',
            value: 10_000,
            capPaise: null,
          }),
        }),
      );
      await expect(
        service.create(caller, {
          ...base,
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 10_001,
        }),
      ).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
      expect(prisma.deductionOverride.create).toHaveBeenCalledTimes(1);
    });

    it('accepts a flat rate of 0 paise: zero is a rate, not a missing one', async () => {
      await service.create(caller, {
        ...base,
        exempt: false,
        kind: 'FLAT_PAISE',
        value: 0,
      });
      expect(prisma.deductionOverride.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            exempt: false,
            kind: 'FLAT_PAISE',
            value: 0,
            capPaise: null,
          }),
        }),
      );
    });

    it('accepts a percentage with a cap of 0 paise and writes the 0', async () => {
      await service.create(caller, {
        ...base,
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 500,
        capPaise: 0,
      });
      expect(prisma.deductionOverride.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: 0 }),
        }),
      );
    });

    it('returns an empty page of changes past the end with the real total', async () => {
      prisma.deductionOverrideChange.count.mockResolvedValue(7);
      const page = await service.changes(caller, { page: 5, pageSize: 3 });
      expect(prisma.deductionOverrideChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 12, take: 3 }),
      );
      expect(page).toEqual({ items: [], total: 7, page: 5, pageSize: 3 });
    });

    it('archive of an override that is gone writes no audit row', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        new NotFoundException('This exception was not found.'),
      );
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverride.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });

  describe('list and changes (filters and mapping)', () => {
    it('leaves the userId filter out when none is given', async () => {
      await service.list(caller, { page: 3, pageSize: 20 });
      const where = prisma.deductionOverride.findMany.mock.calls[0]![0].where;
      expect(where).toEqual({ ...OF_AGENCY, archivedAt: null });
      expect('userId' in where).toBe(false);
      expect(prisma.deductionOverride.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 40, take: 20 }),
      );
    });

    it('maps a null from-value to null and defaults missing JSON keys', async () => {
      const at = new Date('2026-10-18T10:00:00Z');
      prisma.deductionOverrideChange.findMany.mockResolvedValue([
        {
          id: 'ch1',
          action: 'CREATED',
          fromValue: null,
          toValue: {},
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: at,
          override: {
            user: { id: PERSON, name: 'Deepa' },
            component: { id: 'c1', name: 'Provident fund' },
          },
        },
      ]);
      prisma.deductionOverrideChange.count.mockResolvedValue(41);
      const page = await service.changes(caller, { page: 3, pageSize: 20 });
      expect(prisma.deductionOverrideChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 40, take: 20 }),
      );
      expect(page).toEqual({
        items: [
          {
            id: 'ch1',
            action: 'CREATED',
            user: { id: PERSON, name: 'Deepa' },
            component: { id: 'c1', name: 'Provident fund' },
            from: null,
            to: { exempt: false, kind: null, value: null, capPaise: null },
            changedBy: { id: ME, name: 'Deepa' },
            createdAt: at.toISOString(),
          },
        ],
        total: 41,
        page: 3,
        pageSize: 20,
      });
    });

    it('reads a stored from-value back into fields', async () => {
      prisma.deductionOverrideChange.findMany.mockResolvedValue([
        {
          id: 'ch2',
          action: 'UPDATED',
          fromValue: {
            exempt: false,
            kind: 'FLAT_PAISE',
            value: 4000,
            capPaise: null,
          },
          toValue: { exempt: true, kind: null, value: null, capPaise: null },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
          override: {
            user: { id: PERSON, name: 'Deepa' },
            component: { id: 'c1', name: 'Provident fund' },
          },
        },
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]!.from).toEqual({
        exempt: false,
        kind: 'FLAT_PAISE',
        value: 4000,
        capPaise: null,
      });
      expect(page.items[0]!.to.exempt).toBe(true);
    });
  });

  describe('locking and guarded writes (races)', () => {
    const LOCK = expect.anything();

    it('create takes the lock before the series check', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await service.create(caller, { userId: PERSON, componentId: 'c1', exempt: true });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$executeRaw.mock.calls[0]?.slice(1)).toEqual([
        'deduction_overrides',
        caller.agencyId,
      ]);
      expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.deductionOverride.findFirst.mock.invocationCallOrder[0] ?? 0,
      );
      expect(LOCK).toBeDefined();
    });

    it('update and archive take the lock first', async () => {
      await service.update(caller, ID, { value: 700 });
      await service.archive(caller, ID);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('archive 404s and writes no audit row when the guarded write hits nothing', async () => {
      prisma.deductionOverride.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(caller, ID)).rejects.toThrow(
        new NotFoundException('This exception was not found.'),
      );
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });

    it('update 404s and writes no audit row when the guarded write hits nothing', async () => {
      prisma.deductionOverride.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.update(caller, ID, { value: 700 })).rejects.toThrow(
        new NotFoundException('This exception was not found.'),
      );
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });
});
