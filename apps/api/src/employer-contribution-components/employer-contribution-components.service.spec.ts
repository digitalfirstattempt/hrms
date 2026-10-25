import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EMPLOYER_CONTRIBUTION_COMPONENTS_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployerContributionComponentsService } from './employer-contribution-components.service.js';
import type { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = { id: ME, role: 'BOSS' as const };
const UPDATED = new Date('2026-10-17T10:00:00Z');

const row = {
  id: ID,
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: 180_000,
  active: true,
  sortOrder: 0,
  updatedAt: UPDATED,
};
const FIELDS = {
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS',
  value: 1200,
  capPaise: 180_000,
  active: true,
  sortOrder: 0,
};

describe('EmployerContributionComponentsService', () => {
  let prisma: {
    employerContributionComponent: Record<
      'findMany' | 'count' | 'findFirst' | 'create' | 'update',
      ReturnType<typeof vi.fn>
    >;
    employerContributionComponentChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: EmployerContributionComponentsService;

  beforeEach(() => {
    prisma = {
      employerContributionComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
      },
      employerContributionComponentChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $executeRaw: vi.fn(),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new EmployerContributionComponentsService(
      prisma as unknown as PrismaService,
    );
  });

  const create = (over: Partial<CreateEmployerContributionComponentDto> = {}) =>
    service.create(caller, {
      name: 'Conveyance allowance',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      ...over,
    });

  describe('list', () => {
    it('pages the components not archived, in payslip order', async () => {
      const page = await service.list({ page: 2, pageSize: 5 });
      expect(
        prisma.employerContributionComponent.findMany,
      ).toHaveBeenCalledWith({
        where: { archivedAt: null },
        select: expect.any(Object),
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        skip: 5,
        take: 5,
      });
      expect(page).toEqual({
        items: [{ ...row, updatedAt: UPDATED.toISOString() }],
        total: 1,
        page: 2,
        pageSize: 5,
      });
    });
  });

  describe('create', () => {
    it('writes the component and its audit row in one transaction', async () => {
      await create();
      expect(prisma.employerContributionComponent.create).toHaveBeenCalledWith({
        data: { ...FIELDS, createdById: ME },
        select: expect.any(Object),
      });
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'CREATED',
          toValue: FIELDS,
          changedById: ME,
        },
      });
    });

    it('is 400 for a percentage above 100% and for a cap on a flat amount', async () => {
      await expect(create({ value: 10_001 })).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
      await expect(create({ kind: 'FLAT_PAISE', value: 100 })).rejects.toThrow(
        new BadRequestException('A cap only applies to a percentage.'),
      );
      expect(
        prisma.employerContributionComponent.create,
      ).not.toHaveBeenCalled();
    });

    it('is 422 at the limit, 409 for a name already used', async () => {
      prisma.employerContributionComponent.count.mockResolvedValue(
        EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
      );
      await expect(create()).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      prisma.employerContributionComponent.count.mockResolvedValue(0);
      prisma.employerContributionComponent.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );
      await expect(create()).rejects.toThrow(
        new ConflictException(
          'An employer contribution with this name already exists.',
        ),
      );
    });
  });

  describe('update', () => {
    it('writes the change and an audit row with the fields before and after', async () => {
      prisma.employerContributionComponent.update.mockResolvedValue({
        ...row,
        value: 1250,
      });
      const result = await service.update(caller, ID, { value: 1250 });
      expect(result.value).toBe(1250);
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'UPDATED',
          fromValue: FIELDS,
          toValue: { ...FIELDS, value: 1250 },
          changedById: ME,
        },
      });
    });

    it('writes nothing when nothing changes', async () => {
      await service.update(caller, ID, {
        name: 'Conveyance allowance',
        value: 1200,
      });
      expect(
        prisma.employerContributionComponent.update,
      ).not.toHaveBeenCalled();
      expect(
        prisma.employerContributionComponentChange.create,
      ).not.toHaveBeenCalled();
    });

    it('removes a cap with null, and refuses to keep one on a flat amount', async () => {
      prisma.employerContributionComponent.update.mockResolvedValue({
        ...row,
        capPaise: null,
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.employerContributionComponent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: null }),
        }),
      );
      await expect(
        service.update(caller, ID, { kind: 'FLAT_PAISE', value: 5000 }),
      ).rejects.toThrow('A cap only applies to a percentage.');
    });

    it('is 404 when missing or archived', async () => {
      prisma.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('archive', () => {
    it('sets archivedAt and writes the audit row', async () => {
      await service.archive(caller, ID);
      expect(prisma.employerContributionComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { archivedAt: expect.any(Date) },
      });
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'ARCHIVED',
          fromValue: FIELDS,
          toValue: FIELDS,
          changedById: ME,
        },
      });
    });

    it('is 404 when already archived', async () => {
      prisma.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('changes', () => {
    it('pages the log newest first', async () => {
      prisma.employerContributionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-2',
          action: 'UPDATED',
          fromValue: FIELDS,
          toValue: { ...FIELDS, value: 1500 },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
        {
          id: 'ch-1',
          action: 'CREATED',
          fromValue: null,
          toValue: FIELDS,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      prisma.employerContributionComponentChange.count.mockResolvedValue(2);
      const page = await service.changes({ page: 1, pageSize: 10 });
      expect(
        prisma.employerContributionComponentChange.findMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 10,
        }),
      );
      expect(page.total).toBe(2);
      expect(page.items[0]).toMatchObject({
        id: 'ch-2',
        createdAt: UPDATED.toISOString(),
      });
      expect(page.items[1]).toMatchObject({ action: 'CREATED', from: null });
    });
  });
});
