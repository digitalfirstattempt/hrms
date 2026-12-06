import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { EmployerCostExemptionQuery } from './dto/employer-cost-exemption.query.js';
import { EmployerCostExemptionsService } from './employer-cost-exemptions.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = { id: 'owner-1', role: 'BOSS' as const, agencyId: AGENCY };
const PERSON = '00000000-0000-4000-8000-0000000000e1';
const EXEMPTION = '00000000-0000-4000-8000-0000000000f1';
const WHEN = new Date('2026-12-01T05:30:00Z');

const row = (extra: Record<string, unknown> = {}) => ({
  id: EXEMPTION,
  componentName: 'PF',
  reason: null,
  createdAt: WHEN,
  user: { id: PERSON, name: 'Deepa' },
  ...extra,
});

const query = (extra: Partial<EmployerCostExemptionQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...extra }) as EmployerCostExemptionQuery;

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('EmployerCostExemptionsService', () => {
  let tx: {
    user: { findFirst: ReturnType<typeof vi.fn> };
    employerContributionComponent: { findFirst: ReturnType<typeof vi.fn> };
    employerCostExemption: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    employerCostExemptionChange: { create: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    employerCostExemption: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: EmployerCostExemptionsService;

  beforeEach(() => {
    tx = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: PERSON }) },
      employerContributionComponent: {
        findFirst: vi.fn().mockResolvedValue({ id: 'cost-1' }),
      },
      employerCostExemption: {
        create: vi.fn().mockResolvedValue(row()),
        findFirst: vi.fn().mockResolvedValue(row()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      employerCostExemptionChange: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      employerCostExemption: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn(
        (arg: ((t: typeof tx) => unknown) | Promise<unknown>[]) =>
          typeof arg === 'function' ? arg(tx) : Promise.all(arg),
      ),
    };
    service = new EmployerCostExemptionsService(
      prisma as unknown as PrismaService,
    );
  });

  describe('list', () => {
    it('scopes to the agency, hides archived rows and counts with the same where', async () => {
      await service.list(OWNER, query());
      const where = { agencyId: AGENCY, archivedAt: null };
      expect(prisma.employerCostExemption.findMany).toHaveBeenCalledWith({
        where,
        select: expect.any(Object),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 10,
      });
      expect(prisma.employerCostExemption.count).toHaveBeenCalledWith({
        where,
      });
    });

    it('adds the person filter next to the agency scope', async () => {
      await service.list(OWNER, query({ userId: PERSON }));
      expect(
        (
          prisma.employerCostExemption.findMany.mock.calls[0][0] as {
            where: object;
          }
        ).where,
      ).toEqual({ agencyId: AGENCY, archivedAt: null, userId: PERSON });
    });

    it('a person with no live exemption gives an empty page, with one where for the list and the count', async () => {
      const other = '00000000-0000-4000-8000-0000000000e2';
      const out = await service.list(OWNER, query({ userId: other }));
      expect(out).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
      const where = { agencyId: AGENCY, archivedAt: null, userId: other };
      expect(
        (
          prisma.employerCostExemption.findMany.mock.calls[0][0] as {
            where: object;
          }
        ).where,
      ).toEqual(where);
      expect(prisma.employerCostExemption.count).toHaveBeenCalledWith({
        where,
      });
    });

    it('maps createdAt to ISO and keeps the person and a null reason', async () => {
      prisma.employerCostExemption.findMany.mockResolvedValue([row()]);
      prisma.employerCostExemption.count.mockResolvedValue(1);
      const out = await service.list(OWNER, query());
      expect(out).toEqual({
        items: [
          {
            id: EXEMPTION,
            componentName: 'PF',
            reason: null,
            createdAt: WHEN.toISOString(),
            user: { id: PERSON, name: 'Deepa' },
          },
        ],
        total: 1,
        page: 1,
        pageSize: 10,
      });
    });

    it('a page past the end is empty with the real total', async () => {
      prisma.employerCostExemption.count.mockResolvedValue(2);
      const out = await service.list(OWNER, query({ page: 5 }));
      expect(out).toEqual({ items: [], total: 2, page: 5, pageSize: 10 });
      expect(
        (
          prisma.employerCostExemption.findMany.mock.calls[0][0] as {
            skip: number;
          }
        ).skip,
      ).toBe(40);
    });
  });

  describe('create', () => {
    it('stores a null reason and writes a CREATED change row', async () => {
      const out = await service.create(OWNER, {
        userId: PERSON,
        componentName: 'PF',
      });
      expect(tx.employerCostExemption.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          userId: PERSON,
          componentName: 'PF',
          reason: null,
          createdById: OWNER.id,
        },
        select: expect.any(Object),
      });
      expect(tx.employerCostExemptionChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          exemptionId: EXEMPTION,
          action: 'CREATED',
          changedById: OWNER.id,
        },
      });
      expect(out.createdAt).toBe(WHEN.toISOString());
    });

    it('stores a given reason', async () => {
      await service.create(OWNER, {
        userId: PERSON,
        componentName: 'PF',
        reason: 'Opted out in writing',
      });
      expect(
        (
          tx.employerCostExemption.create.mock.calls[0][0] as {
            data: { reason: string };
          }
        ).data.reason,
      ).toBe('Opted out in writing');
    });

    it('looks the person and the cost up inside the agency, live only', async () => {
      await service.create(OWNER, { userId: PERSON, componentName: 'PF' });
      expect(tx.user.findFirst).toHaveBeenCalledWith({
        where: { id: PERSON, agencyId: AGENCY, archivedAt: null },
        select: { id: true },
      });
      expect(tx.employerContributionComponent.findFirst).toHaveBeenCalledWith({
        where: { agencyId: AGENCY, name: 'PF', archivedAt: null },
        select: { id: true },
      });
    });

    it('is a 404 for a person in another agency or archived, and writes nothing', async () => {
      tx.user.findFirst.mockResolvedValue(null);
      await expect(
        service.create(OWNER, { userId: PERSON, componentName: 'PF' }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(tx.employerCostExemption.create).not.toHaveBeenCalled();
      expect(tx.employerCostExemptionChange.create).not.toHaveBeenCalled();
    });

    it('is a 404 for an unknown or archived cost name', async () => {
      tx.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.create(OWNER, { userId: PERSON, componentName: 'PF' }),
      ).rejects.toThrow(
        new NotFoundException('This employer cost was not found.'),
      );
      expect(tx.employerCostExemption.create).not.toHaveBeenCalled();
    });

    it('reports the person first when both are missing', async () => {
      tx.user.findFirst.mockResolvedValue(null);
      tx.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.create(OWNER, { userId: PERSON, componentName: 'PF' }),
      ).rejects.toThrow('This person was not found.');
    });

    it('turns a duplicate into the 409 sentence and writes no change row', async () => {
      tx.employerCostExemption.create.mockRejectedValue(p2002());
      await expect(
        service.create(OWNER, { userId: PERSON, componentName: 'PF' }),
      ).rejects.toThrow(
        new ConflictException('This person is already exempt from this cost.'),
      );
      expect(tx.employerCostExemptionChange.create).not.toHaveBeenCalled();
    });

    it('rethrows an unexpected error unchanged', async () => {
      const boom = new Error('db');
      tx.employerCostExemption.create.mockRejectedValue(boom);
      await expect(
        service.create(OWNER, { userId: PERSON, componentName: 'PF' }),
      ).rejects.toBe(boom);
    });
  });

  describe('archive', () => {
    it('sets archivedAt, writes an ARCHIVED change row and returns the row', async () => {
      const out = await service.archive(OWNER, EXEMPTION);
      expect(tx.employerCostExemption.findFirst).toHaveBeenCalledWith({
        where: { id: EXEMPTION, agencyId: AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(tx.employerCostExemption.updateMany).toHaveBeenCalledWith({
        where: { id: EXEMPTION, agencyId: AGENCY, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(tx.employerCostExemptionChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          exemptionId: EXEMPTION,
          action: 'ARCHIVED',
          changedById: OWNER.id,
        },
      });
      expect(out).toMatchObject({ id: EXEMPTION, componentName: 'PF' });
    });

    it("is a 404 for another agency's or an archived row", async () => {
      tx.employerCostExemption.findFirst.mockResolvedValue(null);
      await expect(service.archive(OWNER, EXEMPTION)).rejects.toThrow(
        new NotFoundException('This exemption was not found.'),
      );
      expect(tx.employerCostExemption.updateMany).not.toHaveBeenCalled();
      expect(tx.employerCostExemptionChange.create).not.toHaveBeenCalled();
    });

    it('is a 404 when a concurrent archive wins the race', async () => {
      tx.employerCostExemption.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(OWNER, EXEMPTION)).rejects.toThrow(
        'This exemption was not found.',
      );
      expect(tx.employerCostExemptionChange.create).not.toHaveBeenCalled();
    });
  });
});
