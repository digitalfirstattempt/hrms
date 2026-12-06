import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { CLIENT_STATUSES, SAVED_FILTERS_PER_REPORT_MAX } from '@fa/shared';
import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateSavedReportFilterDto,
  ListSavedReportFiltersQuery,
} from './dto/saved-report-filter.dto.js';
import {
  NO_SAVED_FILTER,
  SAVED_FILTER_EMPTY,
  SAVED_FILTER_EXISTS,
  SAVED_FILTER_FULL,
  SavedReportFiltersService,
} from './saved-report-filters.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const FILTER = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({ id: ME, role, agencyId: AGENCY });
const SCOPE = { ownerId: ME, agencyId: AGENCY };

const row = (extra: Record<string, unknown> = {}) => ({
  id: FILTER,
  kind: 'CLIENT',
  tab: null,
  name: 'Open clients',
  q: 'acme',
  status: null,
  costCentre: null,
  period: null,
  people: [],
  createdAt: new Date('2026-12-03T04:00:00.000Z'),
  ...extra,
});

function setup(
  options: { same?: unknown; count?: number; created?: unknown } = {},
) {
  const filters = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(options.count ?? 0),
    findFirst: vi.fn().mockResolvedValue(options.same ?? null),
    create: vi.fn().mockResolvedValue(options.created ?? row()),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = {
    savedReportFilter: filters,
    $executeRaw: vi.fn().mockResolvedValue(1),
  };
  const prisma = {
    savedReportFilter: filters,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new SavedReportFiltersService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, filters, tx };
}

const listQuery = (extra: Partial<ListSavedReportFiltersQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ListSavedReportFiltersQuery;

const dto = (
  extra: Partial<CreateSavedReportFilterDto> = {},
): CreateSavedReportFilterDto =>
  ({ name: 'Open clients', kind: 'CLIENT', q: 'acme', ...extra }) as never;

describe('SavedReportFiltersService.list', () => {
  it('is scoped to the caller, hides archived sets and pages in one transaction', async () => {
    const { service, prisma, filters } = setup();
    filters.findMany.mockResolvedValue([row()]);
    filters.count.mockResolvedValue(1);
    const result = await service.list(as('MANAGER'), listQuery());
    const where = { AND: [SCOPE, { archivedAt: null }] };
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(filters.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(filters.count).toHaveBeenCalledWith({ where });
    expect(result.items[0].createdAt).toBe('2026-12-03T04:00:00.000Z');
    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 20 });
  });

  it('with only a kind asks for standard sets of that kind (tab null)', async () => {
    const { service, filters } = setup();
    await service.list(as('MANAGER'), listQuery({ kind: 'CLIENT' }));
    expect(filters.count).toHaveBeenCalledWith({
      where: {
        AND: [SCOPE, { archivedAt: null }, { kind: 'CLIENT' }, { tab: null }],
      },
    });
  });

  it('with a tab (and kind) asks for that tab only', async () => {
    const { service, filters } = setup();
    await service.list(
      as('MANAGER'),
      listQuery({ kind: 'RECRUITER', tab: 'WORKLOAD' }),
    );
    expect(filters.count).toHaveBeenCalledWith({
      where: {
        AND: [
          SCOPE,
          { archivedAt: null },
          { kind: 'RECRUITER' },
          { tab: 'WORKLOAD' },
        ],
      },
    });
  });

  it('with a tab and no kind adds no kind term', async () => {
    const { service, filters } = setup();
    await service.list(as('MANAGER'), listQuery({ tab: 'COMPARE' }));
    expect(filters.count).toHaveBeenCalledWith({
      where: { AND: [SCOPE, { archivedAt: null }, { tab: 'COMPARE' }] },
    });
  });

  it('with neither kind nor tab adds no kind or tab term', async () => {
    const { service, filters } = setup();
    await service.list(as('TL'), listQuery());
    expect(filters.count.mock.calls[0][0].where.AND).toHaveLength(2);
  });

  it('returns no items past the last page, with the real total', async () => {
    const { service, filters } = setup();
    filters.count.mockResolvedValue(7);
    const result = await service.list(as('TL'), listQuery({ page: 9 }));
    expect(result).toEqual({ items: [], total: 7, page: 9, pageSize: 20 });
    expect(filters.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 160, take: 20 }),
    );
  });
});

describe('SavedReportFiltersService.create', () => {
  it('writes the agency and owner from the caller, and returns an ISO date', async () => {
    const { service, filters } = setup();
    const result = await service.create(as('MANAGER'), dto());
    expect(filters.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        ownerId: ME,
        kind: 'CLIENT',
        tab: null,
        name: 'Open clients',
        q: 'acme',
        status: null,
        costCentre: null,
        period: null,
        people: [],
      },
      select: expect.not.objectContaining({ ownerId: true }),
    });
    expect(result.createdAt).toBe('2026-12-03T04:00:00.000Z');
  });

  it('rejects a tab together with a kind other than RECRUITER before any query', async () => {
    const { service, filters } = setup();
    await expect(
      service.create(
        as('MANAGER'),
        dto({ tab: 'WORKLOAD', kind: 'CLIENT', q: 'a' }),
      ),
    ).rejects.toThrow(new BadRequestException('Choose a report.'));
    expect(filters.findFirst).not.toHaveBeenCalled();
  });

  it('forces kind RECRUITER on a tab set with no kind', async () => {
    const { service, filters } = setup();
    await service.create(
      as('MANAGER'),
      dto({ tab: 'WORKLOAD', kind: undefined, q: 'a' }),
    );
    expect(filters.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'RECRUITER', tab: 'WORKLOAD' }),
      select: expect.anything(),
    });
  });

  it('accepts a tab with kind RECRUITER spelled out', async () => {
    const { service, filters } = setup();
    await service.create(
      as('MANAGER'),
      dto({ tab: 'WORKLOAD', kind: 'RECRUITER', q: 'a' }),
    );
    expect(filters.create).toHaveBeenCalledTimes(1);
  });

  it('requires a report when neither tab nor kind is given', async () => {
    const { service } = setup();
    await expect(
      service.create(as('MANAGER'), dto({ kind: undefined })),
    ).rejects.toThrow(new BadRequestException('Choose a report.'));
  });

  it('answers 403 when the role cannot open the report, before any query', async () => {
    const { service, filters } = setup();
    await expect(
      service.create(as('RECRUITER'), dto({ kind: 'CLIENT' })),
    ).rejects.toThrow(
      new ForbiddenException('You do not have permission to do this.'),
    );
    await expect(
      service.create(as('TL'), dto({ kind: 'VENDOR' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(filters.findFirst).not.toHaveBeenCalled();
    expect(filters.create).not.toHaveBeenCalled();
  });

  it('refuses a tab set to a role that cannot open the Recruiter report', async () => {
    const { service } = setup();
    await expect(
      service.create(
        as('RECRUITER'),
        dto({ tab: 'WORKLOAD', kind: undefined, q: 'a' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe('standard report fields', () => {
    it('rejects recruiters on a standard report', async () => {
      const { service } = setup();
      await expect(
        service.create(as('MANAGER'), dto({ people: [ME] })),
      ).rejects.toThrow(
        new BadRequestException('This report has no recruiters to save.'),
      );
    });

    it('rejects a status on a report with no status filter', async () => {
      const { service } = setup();
      await expect(
        service.create(
          as('MANAGER'),
          dto({ kind: 'RECRUITER', status: 'ACTIVE' }),
        ),
      ).rejects.toThrow(
        new BadRequestException('This report has no status filter.'),
      );
    });

    it('rejects a status value the report does not know, naming the noun', async () => {
      const { service } = setup();
      await expect(
        service.create(
          as('MANAGER'),
          dto({ kind: 'CLIENT', status: 'NOT_A_STATUS' }),
        ),
      ).rejects.toThrow(new BadRequestException('Choose a valid status.'));
      await expect(
        service.create(
          as('MANAGER'),
          dto({ kind: 'EXPENSES', status: 'NOT_A_CATEGORY' }),
        ),
      ).rejects.toThrow(new BadRequestException('Choose a valid category.'));
    });

    it('saves a valid status', async () => {
      const { service, filters } = setup();
      await service.create(
        as('MANAGER'),
        dto({ kind: 'CLIENT', q: undefined, status: CLIENT_STATUSES[0] }),
      );
      expect(filters.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ status: CLIENT_STATUSES[0] }),
        select: expect.anything(),
      });
    });

    it('rejects a cost centre where the report has none', async () => {
      const { service } = setup();
      await expect(
        service.create(
          as('MANAGER'),
          dto({ kind: 'CLIENT', q: undefined, costCentre: 'CC1' }),
        ),
      ).rejects.toThrow(
        new BadRequestException('This report has no cost centre filter.'),
      );
    });

    it('saves a cost centre on client billing', async () => {
      const { service, filters } = setup();
      await service.create(
        as('ACCOUNTS'),
        dto({ kind: 'CLIENT_BILLING', q: undefined, costCentre: 'CC1' }),
      );
      expect(filters.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: 'CLIENT_BILLING',
          costCentre: 'CC1',
        }),
        select: expect.anything(),
      });
    });
  });

  describe('tab sets', () => {
    const tabDto = (extra: Partial<CreateSavedReportFilterDto>) =>
      dto({ tab: 'WORKLOAD', kind: undefined, q: undefined, ...extra });

    it('rejects a status or a cost centre', async () => {
      const { service } = setup();
      await expect(
        service.create(as('MANAGER'), tabDto({ q: 'a', status: 'ACTIVE' })),
      ).rejects.toThrow(
        new BadRequestException('This report has no such filter.'),
      );
      await expect(
        service.create(as('MANAGER'), tabDto({ q: 'a', costCentre: 'CC1' })),
      ).rejects.toThrow(
        new BadRequestException('This report has no such filter.'),
      );
    });

    it('rejects a search on a tab that cannot save one', async () => {
      const { service } = setup();
      await expect(
        service.create(
          as('MANAGER'),
          tabDto({ tab: 'DROPOUTS', q: 'a', period: 'THIS_MONTH' }),
        ),
      ).rejects.toThrow(
        new BadRequestException('This report has no search to save.'),
      );
    });

    it('rejects recruiters on a tab that cannot save them', async () => {
      const { service } = setup();
      await expect(
        service.create(as('MANAGER'), tabDto({ q: 'a', people: [ME] })),
      ).rejects.toThrow(
        new BadRequestException('This report has no recruiters to save.'),
      );
    });

    it('rejects a period the tab does not allow and accepts one it does', async () => {
      const { service, filters } = setup();
      await expect(
        service.create(
          as('MANAGER'),
          tabDto({ tab: 'COMPARE', period: 'LAST_7_DAYS', people: [ME] }),
        ),
      ).rejects.toThrow(
        new BadRequestException('This report cannot save that period.'),
      );
      // WORKLOAD takes no period at all.
      await expect(
        service.create(as('MANAGER'), tabDto({ q: 'a', period: 'THIS_MONTH' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      await service.create(
        as('MANAGER'),
        tabDto({ tab: 'COMPARE', period: 'LAST_MONTH', people: [ME] }),
      );
      expect(filters.create).toHaveBeenCalledTimes(1);
    });

    it('dedupes recruiters and keeps the first-seen order', async () => {
      const { service, filters } = setup();
      await service.create(
        as('MANAGER'),
        tabDto({ tab: 'COMPARE', people: ['u1', 'u1', 'u2'] }),
      );
      expect(filters.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ people: ['u1', 'u2'] }),
        select: expect.anything(),
      });
    });
  });

  it('rejects an empty filter set before any query', async () => {
    const { service, filters } = setup();
    await expect(
      service.create(as('MANAGER'), dto({ q: undefined })),
    ).rejects.toThrow(new BadRequestException(SAVED_FILTER_EMPTY));
    await expect(
      service.create(
        as('MANAGER'),
        dto({ tab: 'COMPARE', kind: undefined, q: undefined, people: [] }),
      ),
    ).rejects.toThrow(new BadRequestException(SAVED_FILTER_EMPTY));
    expect(filters.findFirst).not.toHaveBeenCalled();
  });

  it('treats a null filter like an absent one', async () => {
    const { service } = setup();
    await expect(
      service.create(
        as('MANAGER'),
        dto({ q: null, status: null, costCentre: null } as never),
      ),
    ).rejects.toThrow(new BadRequestException(SAVED_FILTER_EMPTY));
  });

  it('checks the name case-insensitively within the caller own live sets of that report', async () => {
    const { service, filters } = setup({ same: { id: 's1' } });
    await expect(
      service.create(as('MANAGER'), dto({ name: 'Q4 Open' })),
    ).rejects.toThrow(new ConflictException(SAVED_FILTER_EXISTS));
    const mine = {
      AND: [SCOPE, { archivedAt: null }, { kind: 'CLIENT' }, { tab: null }],
    };
    expect(filters.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [mine, { name: { equals: 'Q4 Open', mode: 'insensitive' } }],
      },
      select: { id: true },
    });
    expect(filters.count).toHaveBeenCalledWith({ where: mine });
    expect(filters.create).not.toHaveBeenCalled();
  });

  it('checks the name, counts and writes in one transaction under a lock on the owner and report', async () => {
    const { service, prisma, filters, tx } = setup();
    await service.create(as('MANAGER'), dto());
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual([
      `saved-report-filter:${AGENCY}:${ME}:CLIENT:`,
    ]);
    const lockedAt = tx.$executeRaw.mock.invocationCallOrder[0];
    expect(lockedAt).toBeLessThan(
      filters.findFirst.mock.invocationCallOrder[0],
    );
    expect(lockedAt).toBeLessThan(filters.count.mock.invocationCallOrder[0]);
    expect(lockedAt).toBeLessThan(filters.create.mock.invocationCallOrder[0]);
  });

  it('locks a tab set apart from the standard sets of the same kind', async () => {
    const { service, tx } = setup();
    await service.create(
      as('MANAGER'),
      dto({ tab: 'WORKLOAD', kind: undefined, q: 'a' }),
    );
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual([
      `saved-report-filter:${AGENCY}:${ME}:RECRUITER:WORKLOAD`,
    ]);
  });

  it('opens no transaction and takes no lock when the input is refused', async () => {
    const { service, prisma, tx } = setup();
    await expect(
      service.create(as('MANAGER'), dto({ q: undefined })),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('does not cross report kinds: the name check carries kind and tab', async () => {
    const { service, filters } = setup();
    await service.create(as('MANAGER'), dto({ kind: 'CLIENT' }));
    const where = filters.findFirst.mock.calls[0][0].where.AND[0];
    expect(where.AND).toEqual(
      expect.arrayContaining([{ kind: 'CLIENT' }, { tab: null }]),
    );
  });

  it('refuses a set past the per-report maximum and accepts the one just under it', async () => {
    const full = setup({ count: SAVED_FILTERS_PER_REPORT_MAX });
    await expect(full.service.create(as('MANAGER'), dto())).rejects.toThrow(
      new ConflictException(SAVED_FILTER_FULL),
    );
    expect(full.filters.create).not.toHaveBeenCalled();
    const almost = setup({ count: SAVED_FILTERS_PER_REPORT_MAX - 1 });
    await almost.service.create(as('MANAGER'), dto());
    expect(almost.filters.create).toHaveBeenCalledTimes(1);
  });

  it('keeps sets of a tab apart from standard sets of the same kind when counting', async () => {
    const { service, filters } = setup();
    await service.create(
      as('MANAGER'),
      dto({ tab: 'WORKLOAD', kind: undefined, q: 'a' }),
    );
    expect(filters.count).toHaveBeenCalledWith({
      where: {
        AND: [
          SCOPE,
          { archivedAt: null },
          { kind: 'RECRUITER' },
          { tab: 'WORKLOAD' },
        ],
      },
    });
  });
});

describe('SavedReportFiltersService.remove', () => {
  it('archives the caller own live set with the given time', async () => {
    const { service, filters } = setup();
    const now = new Date('2026-12-06T08:00:00.000Z');
    await service.remove(as('MANAGER'), FILTER, now);
    expect(filters.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: FILTER }, SCOPE, { archivedAt: null }] },
      data: { archivedAt: now },
    });
  });

  it('answers 404 for another person set or one already archived', async () => {
    const { service, filters } = setup();
    filters.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.remove(as('BOSS'), FILTER)).rejects.toThrow(
      new NotFoundException(NO_SAVED_FILTER),
    );
  });

  it('defaults the archive time to now', async () => {
    const { service, filters } = setup();
    const before = Date.now();
    await service.remove(as('TL'), FILTER);
    const { archivedAt } = filters.updateMany.mock.calls[0][0].data;
    expect(archivedAt).toBeInstanceOf(Date);
    expect(archivedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(archivedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
});
