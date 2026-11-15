import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  applicationReference,
  JobApplicationsService,
  MAX_APPLICATIONS_PER_PHONE,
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

describe('applicationReference', () => {
  it('pads to four digits', () => {
    expect(applicationReference(7)).toBe('APP-0007');
    expect(applicationReference(12345)).toBe('APP-12345');
  });
});
