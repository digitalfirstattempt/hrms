import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  applicationReference,
  JobApplicationsService,
  MAX_APPLICATIONS_PER_PHONE,
  SOURCE_COUNTS_MAX,
} from './job-applications.service.js';

function setup(existing: number, openJob = true) {
  const create = vi.fn().mockResolvedValue({ code: 8 });
  const executeRaw = vi.fn().mockResolvedValue(1);
  const requirementFindFirst = vi
    .fn()
    .mockResolvedValue(openJob ? { id: 'r-1' } : null);
  const jobApplication = {
    count: vi.fn().mockResolvedValue(existing),
    create,
    findFirstOrThrow: vi.fn().mockResolvedValue({ code: 5 }),
  };
  const tx = { $executeRaw: executeRaw, jobApplication };
  const prisma = {
    requirement: { findFirst: requirementFindFirst },
    jobApplication,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new JobApplicationsService(prisma as unknown as never);
  return { service, create, executeRaw, requirementFindFirst };
}

const dto = { name: 'Deepa', phone: '9876543210' };

describe('JobApplicationsService.apply', () => {
  it('stores a first application and returns its reference', async () => {
    const { service, create } = setup(0);
    await expect(service.apply('t', dto)).resolves.toEqual({
      reference: 'APP-0008',
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it('counts and stores under one lock per job and phone, so a burst cannot pass the cap', async () => {
    const { service, executeRaw } = setup(0);
    await service.apply('t', dto);
    expect(executeRaw).toHaveBeenCalledOnce();
    const sql = executeRaw.mock.calls[0]?.[0] as string[];
    expect(sql.join('')).toContain('pg_advisory_xact_lock(hashtext(');
    expect(executeRaw.mock.calls[0]?.[1]).toBe(
      'job_application:r-1:9876543210',
    );
  });

  it('still stores a repeat for a phone, so an unverified form does not block the real person', async () => {
    const { service, create } = setup(MAX_APPLICATIONS_PER_PHONE - 1);
    await service.apply('t', dto);
    expect(create).toHaveBeenCalledOnce();
  });

  it('past the cap answers like a first application and stores nothing', async () => {
    const { service, create } = setup(MAX_APPLICATIONS_PER_PHONE);
    await expect(service.apply('t', dto)).resolves.toEqual({
      reference: 'APP-0005',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('a closed or unknown job is a 404', async () => {
    const { service } = setup(0, false);
    await expect(service.apply('t', dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('stores the source as the expected tag, and an odd one as a slug (not direct)', async () => {
    const { service, create } = setup(0);
    await service.apply('t', { ...dto, source: 'Shared Link' });
    await service.apply('t', { ...dto, source: 'fb' });
    await service.apply('t', { ...dto, source: 'not valid!' });
    await service.apply('t', dto);
    const sources = create.mock.calls.map(
      (c) => (c[0] as { data: { source: string } }).data.source,
    );
    expect(sources).toEqual(['shared-link', 'facebook', 'not-valid', 'direct']);
  });

  it('keeps utm medium and campaign with the form', async () => {
    const { service, create } = setup(0);
    await service.apply('t', {
      ...dto,
      source: 'instagram',
      utmMedium: 'social',
      utmCampaign: 'diwali',
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      data: { source: 'instagram', utmMedium: 'social', utmCampaign: 'diwali' },
    });
  });
});

describe('the Publish on website switch follows the job status', () => {
  const open = { archivedAt: null, status: 'OPEN', approvalStatus: 'APPROVED' };

  it('the public page is looked up only for an open, approved, unarchived job', async () => {
    const { service, requirementFindFirst } = setup(0);
    requirementFindFirst.mockResolvedValue({ title: 'Telecaller' });
    await service.publicJob('t');
    expect(requirementFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { applyToken: 't', ...open },
    });
  });

  it('applying uses the same open-job rule', async () => {
    const { service, requirementFindFirst } = setup(0);
    await service.apply('t', dto);
    expect(requirementFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { applyToken: 't', ...open },
    });
  });

  it('a job that is no longer open gives the public page a 404', async () => {
    const { service } = setup(0, false);
    await expect(service.publicJob('t')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

const staff = {
  id: 'u-1',
  role: 'MANAGER',
  reportsToId: null,
  agencyId: 'a-1',
  recordScope: null,
  branch: null,
} as never;

function listSetup() {
  const findMany = vi.fn().mockReturnValue('rows');
  const count = vi.fn().mockReturnValue('count');
  const prisma = {
    jobApplication: { findMany, count },
    $transaction: vi.fn().mockResolvedValue([[], 0]),
  };
  const service = new JobApplicationsService(prisma as unknown as never);
  const query = (extra: object) => ({ page: 1, pageSize: 20, ...extra });
  const filters = () =>
    (findMany.mock.calls[0]?.[0] as { where: { AND: object[] } }).where.AND;
  return { service, query, filters };
}

describe('JobApplicationsService.list filters', () => {
  it('filters by a date range, both India days inclusive', async () => {
    const { service, query, filters } = listSetup();
    await service.list(
      staff,
      query({ createdFrom: '2026-11-01', createdTo: '2026-11-03' }) as never,
    );
    expect(filters()).toContainEqual({
      createdAt: {
        gte: new Date('2026-11-01T00:00:00+05:30'),
        lt: new Date('2026-11-04T00:00:00+05:30'),
      },
    });
  });

  it('accepts one end of the range alone', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ createdTo: '2026-11-03' }) as never);
    expect(filters()).toContainEqual({
      createdAt: { lt: new Date('2026-11-04T00:00:00+05:30') },
    });
  });

  it('a source filter takes any spelling of the expected sources', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ source: 'Shared Link' }) as never);
    expect(filters()).toContainEqual({ source: 'shared-link' });
  });

  it('a job filter narrows to one requirement', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ requirementId: 'r-9' }) as never);
    expect(filters()).toContainEqual({ requirementId: 'r-9' });
  });

  it('skill search needs every word in the skills or the note', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ skill: 'tally  excel' }) as never);
    const skillFilters = filters().filter((f) => 'OR' in f);
    expect(skillFilters).toHaveLength(2);
    expect(skillFilters[0]).toEqual({
      OR: [
        { skills: { contains: 'tally', mode: 'insensitive' } },
        { note: { contains: 'tally', mode: 'insensitive' } },
      ],
    });
  });

  it('the text search also matches the job title (the role)', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ q: 'telecaller' }) as never);
    expect(JSON.stringify(filters())).toContain(
      '"requirement":{"title":{"contains":"telecaller","mode":"insensitive"}}',
    );
  });
});

describe('JobApplicationsService.markViewed', () => {
  function viewSetup() {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const update = vi.fn();
    const row = {
      id: 'x',
      code: 1,
      name: 'Deepa',
      phone: '9876543210',
      email: null,
      skills: null,
      note: null,
      source: 'direct',
      utmMedium: null,
      utmCampaign: null,
      viewedAt: new Date('2026-11-15T00:00:00Z'),
      experienceYears: null,
      remark: null,
      remarkedAt: null,
      remarkedBy: null,
      createdAt: new Date('2026-11-14T00:00:00Z'),
      viewedBy: { id: 'u-1', name: 'Deepa' },
      requirement: { id: 'r', code: 1, title: 'T' },
    };
    const prisma = {
      jobApplication: {
        findFirst: vi.fn().mockResolvedValue({ id: 'x' }),
        updateMany,
        update,
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
      },
    };
    return {
      service: new JobApplicationsService(prisma as unknown as never),
      updateMany,
      update,
    };
  }

  it('stamps only the view time and viewer, once; it assigns or locks nothing', async () => {
    const { service, updateMany, update } = viewSetup();
    await service.markViewed(staff, 'x');
    expect(update).not.toHaveBeenCalled();
    const call = updateMany.mock.calls[0]?.[0] as {
      where: object;
      data: object;
    };
    expect(call.where).toEqual({ id: 'x', viewedAt: null });
    expect(Object.keys(call.data).sort()).toEqual(['viewedAt', 'viewedById']);
  });

  it('an application outside the scope is a 404', async () => {
    const { service } = viewSetup();
    (
      service as unknown as {
        prisma: { jobApplication: { findFirst: ReturnType<typeof vi.fn> } };
      }
    ).prisma.jobApplication.findFirst.mockResolvedValue(null);
    await expect(service.markViewed(staff, 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('experience (T-1738, FLOW-022)', () => {
  it('stores the years the applicant typed, and null when left out', async () => {
    const { service, create } = setup(0);
    await service.apply('t', {
      name: 'Deepa',
      phone: '9876543210',
      experienceYears: 0,
    });
    await service.apply('t', { name: 'Deepa', phone: '9876543210' });
    const years = create.mock.calls.map(
      (c) =>
        (c[0] as { data: { experienceYears: number | null } }).data
          .experienceYears,
    );
    expect(years).toEqual([0, null]);
  });

  it('the list filters by from and to years, either end alone or both', async () => {
    const { service, query, filters } = listSetup();
    await service.list(
      staff,
      query({ experienceMin: 2, experienceMax: 5 }) as never,
    );
    expect(filters()).toContainEqual({ experienceYears: { gte: 2 } });
    expect(filters()).toContainEqual({ experienceYears: { lte: 5 } });
  });

  it('a minimum of 0 still filters (fresher and up excludes unstated)', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({ experienceMin: 0 }) as never);
    expect(filters()).toContainEqual({ experienceYears: { gte: 0 } });
  });

  it('no experience filter when none is asked', async () => {
    const { service, query, filters } = listSetup();
    await service.list(staff, query({}) as never);
    expect(JSON.stringify(filters())).not.toContain('experienceYears');
  });
});

describe('JobApplicationsService.sourceCounts (FLOW-019 report)', () => {
  function countSetup(
    groups: { source: string; _count: { source: number } }[],
    total: number,
  ) {
    const groupBy = vi.fn().mockReturnValue('g');
    const count = vi.fn().mockReturnValue('c');
    const prisma = {
      jobApplication: { groupBy, count },
      $transaction: vi.fn().mockResolvedValue([groups, total]),
    };
    return {
      service: new JobApplicationsService(prisma as unknown as never),
      groupBy,
      count,
    };
  }

  it('groups by source under the caller scope and the same day and job filters as the list', async () => {
    const { service, groupBy } = countSetup([], 0);
    await service.sourceCounts(staff, {
      createdFrom: '2026-11-01',
      createdTo: '2026-11-03',
      requirementId: 'r-9',
    });
    const args = groupBy.mock.calls[0]?.[0] as {
      by: string[];
      where: { AND: object[] };
      take: number;
    };
    expect(args.by).toEqual(['source']);
    expect(args.take).toBe(SOURCE_COUNTS_MAX);
    expect(args.where.AND).toContainEqual({ requirementId: 'r-9' });
    expect(args.where.AND).toContainEqual({
      createdAt: {
        gte: new Date('2026-11-01T00:00:00+05:30'),
        lt: new Date('2026-11-04T00:00:00+05:30'),
      },
    });
    expect(JSON.stringify(args.where.AND[0])).toContain('requirement');
  });

  it('returns the counts most first with the grand total', async () => {
    const { service } = countSetup(
      [
        { source: 'whatsapp', _count: { source: 5 } },
        { source: 'direct', _count: { source: 2 } },
      ],
      7,
    );
    await expect(service.sourceCounts(staff, {})).resolves.toEqual({
      items: [
        { source: 'whatsapp', count: 5 },
        { source: 'direct', count: 2 },
      ],
      total: 7,
    });
  });
});

describe('JobApplicationsService.setRemark (T-1737, FLOW-021)', () => {
  function remarkSetup(current: string | null, inScope = true) {
    const update = vi.fn();
    const changeCreate = vi.fn();
    const row = {
      id: 'x',
      code: 1,
      name: 'Deepa',
      phone: '9876543210',
      email: null,
      skills: null,
      note: null,
      source: 'direct',
      utmMedium: null,
      utmCampaign: null,
      viewedAt: null,
      viewedBy: null,
      experienceYears: null,
      remark: 'new text',
      remarkedAt: new Date('2026-11-15T00:00:00Z'),
      remarkedBy: { id: 'u-1', name: 'Deepa' },
      createdAt: new Date('2026-11-14T00:00:00Z'),
      requirement: { id: 'r', code: 1, title: 'T' },
    };
    const findFirst = vi.fn().mockResolvedValue(inScope ? { id: 'x' } : null);
    const tx = {
      $executeRaw: vi.fn(),
      jobApplication: {
        findFirst,
        findUniqueOrThrow: vi.fn().mockResolvedValue({ remark: current }),
        update,
      },
      jobApplicationRemarkChange: { create: changeCreate },
    };
    const prisma = {
      jobApplication: { findUniqueOrThrow: vi.fn().mockResolvedValue(row) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return {
      service: new JobApplicationsService(prisma as unknown as never),
      update,
      changeCreate,
      findFirst,
    };
  }

  it('saves a remark with who and when, and logs from and to', async () => {
    const { service, update, changeCreate } = remarkSetup('old');
    const res = await service.setRemark(staff, 'x', { remark: 'new text' });
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'x' },
      data: { remark: 'new text', remarkedById: 'u-1' },
    });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        applicationId: 'x',
        fromRemark: 'old',
        toRemark: 'new text',
        changedById: 'u-1',
      },
    });
    expect(res.remark).toBe('new text');
    expect(res.remarkedBy).toEqual({ id: 'u-1', name: 'Deepa' });
  });

  it('clearing the remark clears who and when and still logs it', async () => {
    const { service, update, changeCreate } = remarkSetup('old');
    await service.setRemark(staff, 'x', { remark: null });
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      data: { remark: null, remarkedAt: null, remarkedById: null },
    });
    expect(changeCreate).toHaveBeenCalledOnce();
  });

  it('the same text writes and logs nothing', async () => {
    const { service, update, changeCreate } = remarkSetup('same');
    await service.setRemark(staff, 'x', { remark: 'same' });
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('an application outside the scope is a 404 and nothing is written', async () => {
    const { service, update, changeCreate, findFirst } = remarkSetup(
      'old',
      false,
    );
    await expect(
      service.setRemark(staff, 'x', { remark: 'hi' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(JSON.stringify(findFirst.mock.calls[0]?.[0])).toContain(
      'requirement',
    );
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });
});

describe('applicationReference', () => {
  it('pads to four digits', () => {
    expect(applicationReference(7)).toBe('APP-0007');
    expect(applicationReference(12345)).toBe('APP-12345');
  });
});
