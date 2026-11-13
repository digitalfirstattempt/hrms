import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { clientScope, requirementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';
import { RequirementsService } from './requirements.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: null };
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };

function build() {
  const prisma = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    requirement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as Promise<unknown>[])),
  };
  return { prisma, svc: new RequirementsService(prisma as unknown as PrismaService) };
}

describe('RequirementsService.list filters', () => {
  const q = { page: 1, pageSize: 20 };

  it('puts the scope and the unarchived rule first and adds every filter', async () => {
    const { svc, prisma } = build();
    await svc.list(manager, {
      ...q,
      clientId: 'c1',
      status: 'OPEN',
      priority: 'HIGH',
      approval: 'APPROVED',
      location: 'Pune',
      assigneeId: 'u1',
      q: 'java',
    } as never);
    const where = (prisma.requirement.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    const contains = (v: string) => ({ contains: v, mode: 'insensitive' });
    expect(where.AND).toEqual([
      requirementScope(manager),
      { archivedAt: null },
      { clientId: 'c1' },
      { status: 'OPEN' },
      { priority: 'HIGH' },
      { approvalStatus: 'APPROVED' },
      { location: contains('Pune') },
      { assignments: { some: { userId: 'u1' } } },
      { OR: [{ title: contains('java') }, { client: { name: contains('java') } }, { location: contains('java') }] },
    ]);
    expect(prisma.requirement.count).toHaveBeenCalledWith({ where });
  });

  it('adds nothing beyond the scope and archive rule when no filter is given', async () => {
    const { svc, prisma } = build();
    await svc.list(recruiter, q as never);
    const where = (prisma.requirement.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND).toHaveLength(2);
  });
});

describe('RequirementsService.findOne and create', () => {
  it('answers 404 outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(svc.findOne(recruiter, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'r1' }, requirementScope(recruiter)] } }),
    );
  });

  const dto = { clientId: 'c1', title: 'Java Dev', openings: 2 } as never;

  it('tells an Owner to choose an active client, and a Manager to choose one they manage', async () => {
    const { svc, prisma } = build();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(svc.create(owner, dto)).rejects.toThrow('Choose an active client.');
    await expect(svc.create(manager, dto)).rejects.toThrow('Choose an active client that you manage.');
    expect(prisma.client.findFirst).toHaveBeenLastCalledWith({
      where: { AND: [{ id: 'c1' }, clientScope(manager), { archivedAt: null }] },
      select: { id: true },
    });
    await expect(svc.create(owner, dto)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RequirementVendorResponsesService', () => {
  function setup(rows: object[] = [], grouped: object[] = []) {
    const prisma = {
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
      vendorJobResponse: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(rows.length),
        groupBy: vi.fn().mockResolvedValue(grouped),
      },
      $transaction: vi.fn((arg: unknown) => Promise.all(arg as Promise<unknown>[])),
    };
    return { prisma, svc: new RequirementVendorResponsesService(prisma as unknown as PrismaService) };
  }
  const q = { page: 1, pageSize: 20 };

  it('answers 404 for a job outside the scope and reads nothing', async () => {
    const { svc, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(svc.list(recruiter, 'r1', q as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendorJobResponse.findMany).not.toHaveBeenCalled();
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'r1' }, requirementScope(recruiter)] },
      select: { id: true },
    });
  });

  it('lists every response of the job, newest first, with the vendor code and name', async () => {
    const respondedAt = new Date('2026-10-05T05:00:00Z');
    const { svc, prisma } = setup(
      [{ vendorId: 'v1', response: 'ACCEPTED', note: null, respondedAt, vendor: { code: 5, name: 'Acme' } }],
      [
        { response: 'ACCEPTED', _count: { _all: 3 } },
        { response: 'DECLINED', _count: { _all: 1 } },
      ],
    );
    const page = await svc.list(owner, 'r1', q as never);
    expect(prisma.vendorJobResponse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { requirementId: 'r1' },
        orderBy: [{ respondedAt: 'desc' }, { vendorId: 'asc' }],
      }),
    );
    expect(page.items).toEqual([
      { vendorId: 'v1', response: 'ACCEPTED', note: null, respondedAt, vendorCode: 5, vendorName: 'Acme' },
    ]);
    expect(page.counts).toEqual({ accepted: 3, interested: 0, declined: 1 });
  });

  it('narrows the rows to one answer but counts every answer of the job', async () => {
    const { svc, prisma } = setup();
    await svc.list(owner, 'r1', { ...q, response: 'DECLINED' } as never);
    expect(prisma.vendorJobResponse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { requirementId: 'r1', response: 'DECLINED' } }),
    );
    expect(prisma.vendorJobResponse.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { requirementId: 'r1' } }),
    );
  });
});
