import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListRequirementVendorResponsesQuery } from './dto/requirement-vendor-response.dto.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role = 'MANAGER') => ({
  id: id(1),
  role,
  reportsToId: null,
  agencyId: id(900),
});
const query = (over: Partial<ListRequirementVendorResponsesQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListRequirementVendorResponsesQuery;

const row = (n: number, over: Record<string, unknown> = {}) => ({
  vendorId: id(300 + n),
  response: 'INTERESTED',
  note: null,
  respondedAt: new Date('2026-11-10T06:00:00Z'),
  vendor: { code: `VEN-000${n}`, name: 'Deepa Staffing' },
  ...over,
});

function setup() {
  const prisma = {
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: id(20) }) },
    vendorJobResponse: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as unknown[])),
  };
  const service = new RequirementVendorResponsesService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma };
}

describe('RequirementVendorResponsesService (T-879)', () => {
  it('a job outside the scope or missing is a 404 and no response is read', async () => {
    const { service, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    const asked = caller('ACCOUNTS');
    const err: unknown = await service
      .list(asked, id(20), query())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(
      'This requirement was not found.',
    );
    expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
      where: { AND: [{ id: id(20) }, requirementScope(asked)] },
      select: { id: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.vendorJobResponse.findMany).not.toHaveBeenCalled();
  });

  it('without a filter, rows, total and counts all read the job', async () => {
    const { service, prisma } = setup();
    await service.list(caller(), id(20), query());
    const forJob = { requirementId: id(20) };
    expect(prisma.vendorJobResponse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: forJob }),
    );
    expect(prisma.vendorJobResponse.count).toHaveBeenCalledExactlyOnceWith({
      where: forJob,
    });
    expect(prisma.vendorJobResponse.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: forJob, by: ['response'] }),
    );
  });

  it('a response filter narrows the rows and the total, but the counts stay for the whole job', async () => {
    const { service, prisma } = setup();
    await service.list(caller(), id(20), query({ response: 'ACCEPTED' }));
    const narrowed = { requirementId: id(20), response: 'ACCEPTED' };
    expect(prisma.vendorJobResponse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: narrowed }),
    );
    expect(prisma.vendorJobResponse.count).toHaveBeenCalledWith({
      where: narrowed,
    });
    expect(prisma.vendorJobResponse.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { requirementId: id(20) } }),
    );
  });

  it('orders newest answer first then by vendor and applies the page window; reads in one transaction array', async () => {
    const { service, prisma } = setup();
    await service.list(caller(), id(20), query({ page: 3, pageSize: 10 }));
    expect(prisma.vendorJobResponse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ respondedAt: 'desc' }, { vendorId: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
    const arg = prisma.$transaction.mock.calls[0]![0] as unknown[];
    expect(Array.isArray(arg)).toBe(true);
    expect(arg).toHaveLength(3);
  });

  it('counts default to 0 for a kind nobody answered', async () => {
    const { service, prisma } = setup();
    prisma.vendorJobResponse.groupBy.mockResolvedValueOnce([
      { response: 'INTERESTED', _count: { _all: 3 } },
    ]);
    const page = await service.list(caller(), id(20), query());
    expect(page.counts).toEqual({ accepted: 0, interested: 3, declined: 0 });
  });

  it('counts all three kinds', async () => {
    const { service, prisma } = setup();
    prisma.vendorJobResponse.groupBy.mockResolvedValueOnce([
      { response: 'ACCEPTED', _count: { _all: 2 } },
      { response: 'DECLINED', _count: { _all: 5 } },
      { response: 'INTERESTED', _count: { _all: 1 } },
    ]);
    const page = await service.list(caller(), id(20), query());
    expect(page.counts).toEqual({ accepted: 2, interested: 1, declined: 5 });
  });

  it('flattens the vendor into code and name, keeps the note (null or text) and the rest of the row', async () => {
    const { service, prisma } = setup();
    prisma.vendorJobResponse.findMany.mockResolvedValueOnce([
      row(1),
      row(2, { response: 'ACCEPTED', note: 'Two ready' }),
    ]);
    prisma.vendorJobResponse.count.mockResolvedValueOnce(42);
    const page = await service.list(caller(), id(20), query());
    expect(page.items).toEqual([
      {
        vendorId: id(301),
        response: 'INTERESTED',
        note: null,
        respondedAt: new Date('2026-11-10T06:00:00Z'),
        vendorCode: 'VEN-0001',
        vendorName: 'Deepa Staffing',
      },
      {
        vendorId: id(302),
        response: 'ACCEPTED',
        note: 'Two ready',
        respondedAt: new Date('2026-11-10T06:00:00Z'),
        vendorCode: 'VEN-0002',
        vendorName: 'Deepa Staffing',
      },
    ]);
    expect(page.items[0]).not.toHaveProperty('vendor');
    expect(page.total).toBe(42);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(20);
  });

  it('a page past the end has no items and keeps the total and counts', async () => {
    const { service, prisma } = setup();
    prisma.vendorJobResponse.count.mockResolvedValueOnce(4);
    prisma.vendorJobResponse.groupBy.mockResolvedValueOnce([
      { response: 'DECLINED', _count: { _all: 4 } },
    ]);
    const page = await service.list(caller('TL'), id(20), query({ page: 50 }));
    expect(page.items).toEqual([]);
    expect(page.total).toBe(4);
    expect(page.counts.declined).toBe(4);
  });
});

describe('RequirementVendorResponsesService, filter and empty job', () => {
  it('a filter that matches nothing gives no items and total 0, with counts for the whole job', async () => {
    const { service, prisma } = setup();
    prisma.vendorJobResponse.count.mockResolvedValueOnce(0);
    prisma.vendorJobResponse.groupBy.mockResolvedValueOnce([
      { response: 'ACCEPTED', _count: { _all: 4 } },
      { response: 'INTERESTED', _count: { _all: 2 } },
    ]);
    const page = await service.list(
      caller(),
      id(20),
      query({ response: 'DECLINED' }),
    );
    expect(prisma.vendorJobResponse.count).toHaveBeenCalledWith({
      where: { requirementId: id(20), response: 'DECLINED' },
    });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);
    expect(page.counts).toEqual({ accepted: 4, interested: 2, declined: 0 });
  });

  it('a job nobody answered returns no items and three zero counts', async () => {
    const { service } = setup();
    const page = await service.list(caller('TL'), id(20), query());
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      counts: { accepted: 0, interested: 0, declined: 0 },
    });
  });
});
