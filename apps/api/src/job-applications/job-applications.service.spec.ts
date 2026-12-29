import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PlanLimitException } from '../limits/limits.service.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InternalServerErrorException } from '@nestjs/common';
import {
  candidateScope,
  candidateWriteScope,
  requirementScope,
} from '../common/data-scope.js';
import { NOT_CONNECTED_WITHOUT_NOTE } from '../candidates/call-outcome-contact.js';
import type { JobApplicationPage } from './dto/job-applications.response.js';
import { blockReason } from '../candidates/reengagement.service.js';
import { CANDIDATE_DUPLICATE } from '../candidates/candidates.service.js';
import {
  ALREADY_CONVERTED,
  APPLICATION_NOT_FOUND,
  APPLY_EMPTY_RESUME,
  NO_APPLICATION_RESUME,
  REQUIREMENT_NOT_FOUND,
  alreadyPickedMessage,
  applicationReference,
  candidateFromApplication,
  interestedNote,
  JobApplicationsService,
  MAX_APPLICATIONS_PER_PHONE,
  SOURCE_COUNTS_MAX,
} from './job-applications.service.js';

// The re-engagement rule itself is tested in reengagement.service.spec.ts; here only that convert asks it (T-2481).
vi.mock('../candidates/reengagement.service.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../candidates/reengagement.service.js')
  >()),
  blockReason: vi.fn(),
}));
const blockReasonMock = vi.mocked(blockReason);
beforeEach(() => {
  blockReasonMock.mockReset();
  blockReasonMock.mockResolvedValue(null);
});

type Deps = {
  candidates?: object;
  storage?: object;
  limits?: object;
  submissions?: object;
  webhooks?: object;
};

function build(prisma: object, deps: Deps = {}) {
  return new JobApplicationsService(
    // No custom fields and no candidate in scope unless a case says so (T-2511).
    {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: { findMany: vi.fn().mockResolvedValue([]) },
      ...prisma,
    } as never,
    (deps.candidates ?? {}) as never,
    (deps.storage ?? {}) as never,
    (deps.limits ?? {}) as never,
    (deps.webhooks ?? { emit: vi.fn().mockResolvedValue(undefined) }) as never,
    (deps.submissions ?? {}) as never,
  );
}

function setup(existing: number, openJob = true, deps: Deps = {}) {
  const create = vi.fn().mockResolvedValue({ code: 8 });
  const executeRaw = vi.fn().mockResolvedValue(1);
  const requirementFindFirst = vi
    .fn()
    .mockResolvedValue(
      openJob
        ? { id: 'r-1', title: 'Telecaller', client: { agencyId: 'a-1' } }
        : null,
    );
  const jobApplication = {
    count: vi.fn().mockResolvedValue(existing),
    create,
    findFirstOrThrow: vi.fn().mockResolvedValue({ code: 5 }),
  };
  const assigned = vi.fn().mockResolvedValue([]);
  const notify = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    $executeRaw: executeRaw,
    jobApplication,
    requirementAssignment: { findMany: assigned },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'u-r', mutedNotificationKinds: [] }]),
    },
    notification: { createMany: notify },
  };
  const prisma = {
    requirement: {
      findFirst: requirementFindFirst,
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    jobApplication,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const customField = { findMany: vi.fn().mockResolvedValue([]) };
  const service = build({ ...prisma, customField }, deps);
  return {
    service,
    customField,
    create,
    executeRaw,
    requirementFindFirst,
    assigned,
    notify,
    prisma,
  };
}

const dto = { name: 'Deepa', phone: '9876543210' };

describe('JobApplicationsService.apply', () => {
  it('stores a first application and returns its reference', async () => {
    const { service, create } = setup(0);
    await expect(service.apply('t', dto)).resolves.toEqual({
      reference: 'APP-0008',
      resumeKept: true,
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
      resumeKept: true,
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
    requirementFindFirst.mockResolvedValue({
      title: 'Telecaller',
      showClientName: false,
      client: { name: 'Deepa Traders', agency: { name: 'Deepa Staffing' } },
    });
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

/** The row as a full one; fails the case when the API limited it (T-2517). */
function fullRow(row: JobApplicationPage['items'][number] | undefined) {
  if (!row || row.limited) throw new Error('Expected a full row.');
  return row;
}

function listSetup() {
  const findMany = vi.fn().mockReturnValue('rows');
  const count = vi.fn().mockReturnValue('count');
  const prisma = {
    jobApplication: { findMany, count },
    $transaction: vi.fn().mockResolvedValue([[], 0]),
  };
  const service = build(prisma);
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
      service: build(prisma),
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

  it('T-2481: stores the optional profile as sent, and null for each one left out', async () => {
    const { service, create } = setup(0);
    await service.apply('t', {
      name: 'Deepa',
      phone: '9876543210',
      location: 'Pune',
      qualification: 'B.Com',
      industry: 'BPO',
      currentCompany: 'Acme',
      currentCtcPaise: 0,
    });
    await service.apply('t', { name: 'Deepa', phone: '9876543210' });
    const [full, empty] = create.mock.calls.map(
      (c) => (c[0] as { data: Record<string, unknown> }).data,
    );
    expect(full).toMatchObject({
      location: 'Pune',
      qualification: 'B.Com',
      industry: 'BPO',
      currentCompany: 'Acme',
      currentCtcPaise: 0,
    });
    expect(empty).toMatchObject({
      location: null,
      qualification: null,
      industry: null,
      currentCompany: null,
      currentCtcPaise: null,
    });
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
      service: build(prisma),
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

  it('takes every filter of the list but the source, so a chip opens the number it shows (T-2508)', async () => {
    const filters = {
      q: 'deepa',
      skill: 'sales',
      unviewed: true,
      requirementId: 'r-9',
      experienceMin: 1,
      experienceMax: 4,
      callStatus: 'none' as const,
    };
    const { service, groupBy } = countSetup([], 0);
    await service.sourceCounts(staff, filters);
    const findMany = vi.fn().mockReturnValue('f');
    const listed = build({
      jobApplication: { findMany, count: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([[], 0]),
    });
    await listed.list(staff, {
      ...filters,
      source: 'direct',
      page: 1,
      pageSize: 20,
    });
    const counted = groupBy.mock.calls[0]?.[0].where.AND as object[];
    const rows = findMany.mock.calls[0]?.[0].where.AND as object[];
    expect(rows).toEqual([...counted, { source: 'direct' }]);
    expect(counted.length).toBeGreaterThan(6);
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
      service: build(prisma),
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

describe('T-1712: views, notices, resume and conversion', () => {
  const pdf = {
    originalname: 'cv.pdf',
    size: 8,
    buffer: Buffer.from('%PDF-1.4'),
  };

  it('every open of a live job page counts one view, guarded on the open-job rule', async () => {
    const { service, prisma, requirementFindFirst } = setup(0);
    requirementFindFirst.mockResolvedValue({
      title: 'Telecaller',
      showClientName: false,
      client: { name: 'Deepa Traders', agency: { name: 'Deepa Staffing' } },
    });
    await service.publicJob('t');
    expect(prisma.requirement.updateMany).toHaveBeenCalledWith({
      where: {
        applyToken: 't',
        archivedAt: null,
        status: 'OPEN',
        approvalStatus: 'APPROVED',
      },
      data: { applyPageViews: { increment: 1 } },
    });
  });

  it('a failing view counter write never fails the public page', async () => {
    const { service, prisma, requirementFindFirst } = setup(0);
    prisma.requirement.updateMany.mockRejectedValue(new Error('db down'));
    requirementFindFirst.mockResolvedValue({
      title: 'Telecaller',
      showClientName: false,
      client: { name: 'Deepa Traders', agency: { name: 'Deepa Staffing' } },
    });
    await expect(service.publicJob('t')).resolves.toMatchObject({
      title: 'Telecaller',
      agencyName: 'Deepa Staffing',
      clientName: null,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(prisma.requirement.updateMany).toHaveBeenCalledTimes(1);
  });

  it('a synchronously throwing counter write still returns the job', async () => {
    const { service, prisma, requirementFindFirst } = setup(0);
    prisma.requirement.updateMany.mockImplementation(() => {
      throw new Error('boom');
    });
    requirementFindFirst.mockResolvedValue({
      title: 'Telecaller',
      showClientName: false,
      client: { name: 'Deepa Traders', agency: { name: 'Deepa Staffing' } },
    });
    await expect(service.publicJob('t')).resolves.toMatchObject({
      title: 'Telecaller',
    });
  });

  it('a stored form tells each active person assigned to the job, in its transaction', async () => {
    const { service, assigned, notify } = setup(0);
    assigned.mockResolvedValue([{ userId: 'u-r' }]);
    await service.apply('t', dto);
    expect(assigned.mock.calls[0]?.[0]).toMatchObject({
      where: {
        requirementId: 'r-1',
        user: { archivedAt: null, agencyId: 'a-1' },
      },
    });
    expect(notify).toHaveBeenCalledWith({
      data: [
        {
          userId: 'u-r',
          kind: 'JOB_APPLICATION_RECEIVED',
          message: 'New application from Deepa for Telecaller (APP-0008).',
        },
      ],
      skipDuplicates: undefined,
    });
  });

  it('a form past the cap tells nobody', async () => {
    const { service, assigned } = setup(MAX_APPLICATIONS_PER_PHONE);
    await service.apply('t', dto);
    expect(assigned).not.toHaveBeenCalled();
  });

  function storage() {
    return {
      newKey: vi.fn().mockReturnValue('k.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('keeps a resume with the form', async () => {
    const files = storage();
    const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const { service, create } = setup(0, true, { storage: files, limits });
    await expect(service.apply('t', dto, pdf)).resolves.toEqual({
      reference: 'APP-0008',
      resumeKept: true,
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        resumeKey: 'k.pdf',
        resumeFileName: 'cv.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 8,
      },
    });
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('a full storage plan keeps the form without the resume and removes the file', async () => {
    const files = storage();
    const limits = {
      assertWithin: vi
        .fn()
        .mockRejectedValue(new PlanLimitException('STORAGE_BYTES', 1, 1)),
    };
    const { service, create } = setup(0, true, { storage: files, limits });
    await expect(service.apply('t', dto, pdf)).resolves.toEqual({
      reference: 'APP-0008',
      resumeKept: false,
    });
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('data.resumeKey');
    expect(files.remove).toHaveBeenCalledWith('k.pdf');
  });

  it('rethrows a limits error that is not a plan limit and removes the file', async () => {
    const files = storage();
    const limits = {
      assertWithin: vi.fn().mockRejectedValue(new Error('db down')),
    };
    const { service } = setup(0, true, { storage: files, limits });
    await expect(service.apply('t', dto, pdf)).rejects.toThrow('db down');
    expect(files.remove).toHaveBeenCalledWith('k.pdf');
  });

  it('a form past the cap stores no resume and still answers that it was kept', async () => {
    const files = storage();
    const { service } = setup(MAX_APPLICATIONS_PER_PHONE, true, {
      storage: files,
    });
    await expect(service.apply('t', dto, pdf)).resolves.toEqual({
      reference: 'APP-0005',
      resumeKept: true,
    });
    expect(files.remove).toHaveBeenCalledWith('k.pdf');
  });

  it('refuses a file that is not a PDF, DOC or DOCX before writing it', async () => {
    const files = storage();
    const { service } = setup(0, true, { storage: files });
    await expect(
      service.apply('t', dto, { ...pdf, buffer: Buffer.from('hello!!!') }),
    ).rejects.toThrow('The resume must be a PDF, DOC or DOCX file.');
    expect(files.write).not.toHaveBeenCalled();
  });

  it('maps an application to a Website candidate with a note of where it came from', () => {
    expect(
      candidateFromApplication({
        code: 12,
        name: 'Deepa',
        phone: '9876543210',
        email: null,
        skills: 'Tally',
        note: 'Can join now',
        source: 'whatsapp',
        experienceYears: 3,
        location: 'Pune',
        qualification: 'B.Com',
        industry: 'BPO',
        currentCompany: 'Acme',
        currentCtcPaise: 30000000,
        requirement: { title: 'Telecaller' },
      }),
    ).toEqual({
      name: 'Deepa',
      phone: '9876543210',
      email: null,
      experienceMonths: 36,
      currentLocation: 'Pune',
      education: 'B.Com',
      sector: 'BPO',
      currentCompany: 'Acme',
      currentCtcPaise: 30000000,
      source: 'WEBSITE',
      notes:
        'Applied for Telecaller through the job page (APP-0012, source WhatsApp).\n\nSkills: Tally\n\nCan join now',
    });
  });

  function convertSetup(
    app: Record<string, unknown>,
    role = 'MANAGER',
    createScreened = vi.fn().mockResolvedValue({ id: 's-1' }),
  ) {
    const created = { id: 'c-1' };
    const contactCreate = vi.fn().mockResolvedValue({});
    const candidates = {
      create: vi.fn().mockResolvedValue(created),
      linkableDuplicate: vi.fn().mockResolvedValue(null),
    };
    const candidateUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const appUpdate = vi.fn().mockResolvedValue({});
    const webhooks = { emit: vi.fn().mockResolvedValue(undefined) };
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      jobApplication: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(app),
        update: appUpdate,
      },
      candidate: { updateMany: candidateUpdate },
      candidateContact: {
        create: contactCreate,
        findFirst: vi.fn().mockResolvedValue(null),
      },
      // The candidate lock of a copied call (T-2510) and the logs a call status writes.
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'c-1' }]),
      jobApplicationCallChange: {
        create: vi.fn().mockResolvedValue({}),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      jobApplicationPick: { create: vi.fn().mockResolvedValue({}) },
      candidateCustomValueChange: { create: vi.fn().mockResolvedValue({}) },
      requirement: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'r-2', title: 'Accountant' }),
      },
    };
    const prisma = {
      jobApplication: {
        findFirst: vi.fn().mockResolvedValue({ id: 'x' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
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
          experienceYears: null,
          remark: null,
          remarkedAt: null,
          resumeFileName: null,
          resumeSizeBytes: null,
          convertedAt: new Date('2026-11-18T00:00:00Z'),
          createdAt: new Date('2026-11-17T00:00:00Z'),
          viewedBy: null,
          remarkedBy: null,
          convertedBy: { id: 'u-1', name: 'Deepa' },
          candidate: { id: 'c-1', code: 7 },
          requirement: { id: 'r-1', code: 1, title: 'Telecaller' },
        }),
      },
      submission: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const service = build(prisma, {
      candidates,
      submissions: { createScreened },
      webhooks,
    });
    const caller = { ...(staff as object), role } as never;
    return {
      service,
      candidates,
      webhooks,
      candidateUpdate,
      appUpdate,
      contactCreate,
      createScreened,
      tx,
      caller,
    };
  }

  const app = {
    code: 1,
    name: 'Deepa',
    phone: '9876543210',
    email: null,
    skills: null,
    note: null,
    source: 'direct',
    experienceYears: null,
    location: null,
    qualification: null,
    industry: null,
    currentCompany: null,
    currentCtcPaise: null,
    candidateId: null,
    callStatus: null,
    callStatusAt: null,
    callStatusById: null,
    pickedById: null,
    resumeKey: 'k.pdf',
    resumeFileName: 'cv.pdf',
    resumeMimeType: 'application/pdf',
    resumeSizeBytes: 8,
    createdAt: new Date('2026-11-17T00:00:00Z'),
    requirementId: 'r-1',
    requirement: { title: 'Telecaller' },
  };

  it('converts: the caller owns the candidate, the resume moves to it, who and when stay on the application', async () => {
    const { service, candidates, candidateUpdate, appUpdate, caller } =
      convertSetup(app);
    const res = await service.convert(caller, 'x');
    expect(candidates.create.mock.calls[0]?.[0]).toBe(caller);
    expect(candidates.create.mock.calls[0]?.[1]).toMatchObject({
      source: 'WEBSITE',
      phone: '9876543210',
    });
    expect(candidateUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'c-1' },
      data: { resumeKey: 'k.pdf', resumeFileName: 'cv.pdf' },
    });
    expect(appUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'x' },
      data: {
        candidateId: 'c-1',
        convertedById: 'u-1',
        resumeKey: null,
      },
    });
    expect(res.candidate).toEqual({ id: 'c-1', code: 7 });
  });

  describe('the applicant’s custom field answers (T-2511, D-22511)', () => {
    const answered = {
      ...app,
      resumeKey: null,
      customFields: { product: 'Home loans', city: 'Pune' },
    };
    const forward = { interestedConfirmed: true, channel: 'CALL' } as const;
    const written = (update: ReturnType<typeof vi.fn>) =>
      update.mock.calls
        .map((c) => c[0] as { where: unknown; data: { customFields?: object } })
        .filter((c) => c.data.customFields);

    it('go to the new candidate as they are, logged for the caller, whatever fields their role sees', async () => {
      const { service, candidates, candidateUpdate, tx, caller } = convertSetup(
        answered,
        'RECRUITER',
      );
      tx.$queryRaw.mockResolvedValue([{ customFields: {} }]);
      await service.convert(caller, 'x');
      // Not through `create`, which refuses a field hidden from the caller's role.
      expect(candidates.create.mock.calls[0]?.[1]).not.toHaveProperty(
        'customFields',
      );
      expect(written(candidateUpdate)).toEqual([
        {
          where: { AND: [{ id: 'c-1' }, {}, { archivedAt: null }] },
          data: { customFields: answered.customFields },
        },
      ]);
      expect(tx.candidateCustomValueChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: 'a-1',
          candidateId: 'c-1',
          fieldIds: ['city', 'product'],
          changedById: 'u-1',
        },
      });
    });

    it('with put forward they are written before the submission checks, and a value typed or cleared in the step wins', async () => {
      const { service, candidateUpdate, createScreened, tx, caller } =
        convertSetup(answered);
      tx.$queryRaw.mockResolvedValue([{ customFields: { shift: 'Day' } }]);
      await service.convert(caller, 'x', {
        ...forward,
        customFields: { shift: 'Day', city: null },
      });
      expect(written(candidateUpdate)[0]?.data.customFields).toEqual({
        shift: 'Day',
        product: 'Home loans',
      });
      expect(candidateUpdate.mock.invocationCallOrder[0]).toBeLessThan(
        createScreened.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it.each([undefined, forward])(
      'fill only the empty fields of a linked candidate, inside the write scope (%j)',
      async (putForward) => {
        const { service, candidates, candidateUpdate, tx, caller } =
          convertSetup(answered);
        candidates.linkableDuplicate.mockResolvedValue('c-9');
        tx.$queryRaw.mockResolvedValue([
          { customFields: { product: 'Cards' } },
        ]);
        await service.convert(caller, 'x', putForward);
        expect(written(candidateUpdate)).toEqual([
          {
            where: {
              AND: [
                { id: 'c-9' },
                candidateWriteScope(caller),
                { archivedAt: null },
              ],
            },
            data: { customFields: { product: 'Cards', city: 'Pune' } },
          },
        ]);
      },
    );

    it('an application with no answers writes no custom value', async () => {
      const { service, candidateUpdate, tx, caller } = convertSetup({
        ...app,
        customFields: null,
      });
      await service.convert(caller, 'x');
      expect(written(candidateUpdate)).toEqual([]);
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
    });
  });

  it('a plain conversion logs no contact and makes no submission', async () => {
    const { service, contactCreate, createScreened, caller } =
      convertSetup(app);
    await service.convert(caller, 'x');
    expect(contactCreate).not.toHaveBeenCalled();
    expect(createScreened).not.toHaveBeenCalled();
  });

  it('T-2095: one step logs the confirmed Interested contact and puts the candidate forward on the job, in the same transaction', async () => {
    const { service, contactCreate, createScreened, tx, caller } =
      convertSetup(app);
    const answers = [{ questionId: 'q-1', answer: 'Yes' }];
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      answers,
    });
    expect(contactCreate.mock.calls[0]?.[0]).toEqual({
      data: {
        candidateId: 'c-1',
        contactedById: 'u-1',
        channel: 'CALL',
        outcome: 'INTERESTED',
        note: interestedNote('Telecaller', 'APP-0001'),
      },
    });
    expect(createScreened).toHaveBeenCalledWith(
      caller,
      { candidateId: 'c-1', requirementId: 'r-1', answers },
      {
        db: tx,
        requireInterested: true,
        askClientFields: true,
        note: 'Put forward from application APP-0001.',
      },
    );
  });

  it('T-2519: passes the client form answers on, and asks for the form', async () => {
    const { service, createScreened, caller } = convertSetup(app);
    const clientFieldAnswers = { 'f-1': 'Day' };
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      clientFieldAnswers,
    });
    expect(createScreened.mock.calls[0]?.[1]).toMatchObject({
      clientFieldAnswers,
    });
    expect(createScreened.mock.calls[0]?.[2]).toMatchObject({
      askClientFields: true,
    });
  });

  it('T-2095: a refused submission fails the whole step', async () => {
    const refusal = new ConflictException('no');
    const { service, caller } = convertSetup(
      app,
      'MANAGER',
      vi.fn().mockRejectedValue(refusal),
    );
    await expect(
      service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'WHATSAPP',
      }),
    ).rejects.toBe(refusal);
  });

  it('T-2406: the custom fields sent with a one-step conversion go on the new candidate through CandidatesService.create', async () => {
    const { service, candidates, createScreened, tx, caller } =
      convertSetup(app);
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      customFields: { 'f-1': 'B.Com', 'f-2': 12 },
    });
    expect(candidates.create).toHaveBeenCalledWith(
      caller,
      {
        ...candidateFromApplication(app),
        customFields: { 'f-1': 'B.Com', 'f-2': 12 },
      },
      tx,
    );
    // The required check still runs after the candidate is written, in the same transaction.
    expect(candidates.create.mock.invocationCallOrder[0]).toBeLessThan(
      createScreened.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('T-2406: without custom fields the candidate is created as before (no customFields key)', async () => {
    const { service, candidates, caller } = convertSetup(app);
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
    });
    expect(candidates.create.mock.calls[0]?.[1]).toEqual(
      candidateFromApplication(app),
    );
    expect(candidates.create.mock.calls[0]?.[1]).not.toHaveProperty(
      'customFields',
    );
  });

  it('T-2406: a required field still empty is a 400 with the sentence and the conversion is undone', async () => {
    const missing = new BadRequestException(
      'Fill in Qualification on the candidate before submitting.',
    );
    const { service, contactCreate, caller } = convertSetup(
      app,
      'MANAGER',
      vi.fn().mockRejectedValue(missing),
    );
    const done = service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      customFields: { 'f-other': 'x' },
    });
    await expect(done).rejects.toBe(missing);
    await expect(done).rejects.toMatchObject({
      status: 400,
      message: 'Fill in Qualification on the candidate before submitting.',
    });
    // The refusal is thrown inside the transaction callback, so nothing it wrote commits.
    expect(contactCreate).toHaveBeenCalledTimes(1);
  });

  it('T-2406: a wrong custom field value refused by CandidatesService.create stops before any submission', async () => {
    const refusal = new BadRequestException('This field no longer exists.');
    const { service, candidates, createScreened, appUpdate, caller } =
      convertSetup(app);
    candidates.create.mockRejectedValue(refusal);
    await expect(
      service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
        customFields: { gone: 'x' },
      }),
    ).rejects.toBe(refusal);
    expect(createScreened).not.toHaveBeenCalled();
    expect(appUpdate).not.toHaveBeenCalled();
  });

  it('T-2406: an application outside scope is a 404 before any custom field is written', async () => {
    const { service, candidates, caller } = convertSetup(app, 'ACCOUNTS');
    await expect(
      service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
        customFields: { 'f-1': 'B.Com' },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(candidates.create).not.toHaveBeenCalled();
  });

  it('T-2473: puts the applicant forward to another job in scope and keeps it as Aligned for', async () => {
    const { service, contactCreate, createScreened, appUpdate, tx, caller } =
      convertSetup(app);
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      requirementId: 'r-2',
    });
    const where = JSON.stringify(tx.requirement.findFirst.mock.calls[0]?.[0]);
    expect(where).toContain('"id":"r-2"');
    expect(where).toContain(JSON.stringify(requirementScope(caller)));
    expect(appUpdate).toHaveBeenCalledWith({
      where: { id: 'x' },
      data: { alignedRequirementId: 'r-2' },
    });
    // After the put forward, which locks the requirement before any row points at it (T-2565).
    const aligned = appUpdate.mock.calls.findIndex((call) =>
      JSON.stringify(call).includes('alignedRequirementId'),
    );
    expect(createScreened.mock.invocationCallOrder[0]).toBeLessThan(
      appUpdate.mock.invocationCallOrder[aligned] ?? 0,
    );
    expect(contactCreate.mock.calls[0]?.[0].data.note).toBe(
      interestedNote('Accountant', 'APP-0001'),
    );
    expect(createScreened.mock.calls[0]?.[1]).toEqual({
      candidateId: 'c-1',
      requirementId: 'r-2',
      answers: undefined,
    });
  });

  it('T-2473: the job applied for, sent again, is not looked up and sets no Aligned for', async () => {
    const { service, createScreened, appUpdate, tx, caller } =
      convertSetup(app);
    await service.convert(caller, 'x', {
      interestedConfirmed: true,
      channel: 'CALL',
      requirementId: 'r-1',
    });
    expect(tx.requirement.findFirst).not.toHaveBeenCalled();
    expect(JSON.stringify(appUpdate.mock.calls)).not.toContain(
      'alignedRequirementId',
    );
    expect(createScreened.mock.calls[0]?.[1]).toMatchObject({
      requirementId: 'r-1',
    });
  });

  it('T-2473: another job outside the caller scope is a 404 before any contact or submission', async () => {
    const { service, contactCreate, createScreened, tx, caller } =
      convertSetup(app);
    tx.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
        requirementId: 'r-9',
      }),
    ).rejects.toThrow(new NotFoundException(REQUIREMENT_NOT_FOUND));
    expect(contactCreate).not.toHaveBeenCalled();
    expect(createScreened).not.toHaveBeenCalled();
  });

  it('a second conversion is 409 and writes nothing', async () => {
    const { service, candidates, caller } = convertSetup({
      ...app,
      candidateId: 'c-0',
    });
    await expect(service.convert(caller, 'x')).rejects.toThrow(
      new ConflictException(ALREADY_CONVERTED),
    );
    expect(candidates.create).not.toHaveBeenCalled();
  });

  it('a role that does not read applications gets a 404', async () => {
    const { service, caller } = convertSetup(app, 'ACCOUNTS');
    await expect(service.convert(caller, 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  describe('T-2510 the call status goes with the application to the candidate', () => {
    const called = {
      ...app,
      callStatus: 'INTERESTED',
      callStatusAt: new Date('2026-11-18T05:00:00Z'),
      callStatusById: 'u-caller',
      pickedById: 'u-caller',
    };
    const step = {
      interestedConfirmed: true as const,
      channel: 'WHATSAPP' as const,
    };

    it('a plain conversion logs it as a contact by the caller of that call, at its time, with its note', async () => {
      const { service, tx, contactCreate, createScreened, caller } =
        convertSetup(called);
      tx.jobApplicationCallChange.findFirst.mockResolvedValue({
        note: 'Wants Pune',
      });
      await service.convert(caller, 'x');
      expect(tx.jobApplicationCallChange.findFirst).toHaveBeenCalledWith({
        where: { applicationId: 'x', toStatus: 'INTERESTED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { note: true },
      });
      expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual(['c-1', 'a-1']);
      expect(contactCreate.mock.calls).toEqual([
        [
          {
            data: {
              candidateId: 'c-1',
              contactedById: 'u-caller',
              channel: 'CALL',
              outcome: 'INTERESTED',
              note: 'Wants Pune',
              createdAt: called.callStatusAt,
            },
          },
        ],
      ]);
      // A new candidate has nothing to check, and the application's own call is not written again.
      expect(blockReasonMock).not.toHaveBeenCalled();
      expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
      expect(createScreened).not.toHaveBeenCalled();
    });

    it.each([
      ['NOT_CONNECTED', NOT_CONNECTED_WITHOUT_NOTE],
      ['CONTACTED', null],
      ['NOT_INTERESTED', null],
    ])('carries %s without a note as %j', async (callStatus, note) => {
      const { service, contactCreate, caller } = convertSetup({
        ...called,
        callStatus,
      });
      await service.convert(caller, 'x');
      expect(contactCreate.mock.calls[0]?.[0].data).toMatchObject({
        outcome: callStatus,
        note,
      });
    });

    it('a linked candidate who may be contacted gets it too, checked under their row lock', async () => {
      const { service, candidates, tx, contactCreate, caller } =
        convertSetup(called);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x');
      expect(tx.$executeRaw.mock.calls[1]?.[1]).toBe('c-old');
      // Checked as the call it logs: who called and what came of it (T-2520).
      const { contactedById, outcome } = contactCreate.mock.calls[0]?.[0].data;
      expect(blockReasonMock).toHaveBeenCalledWith(
        tx,
        'c-old',
        expect.any(Date),
        { callerId: contactedById, outcome },
      );
      expect(contactCreate.mock.calls[0]?.[0].data.candidateId).toBe('c-old');
    });

    it('a linked candidate marked do not contact is linked without a contact', async () => {
      const { service, candidates, tx, appUpdate, contactCreate, caller } =
        convertSetup(called);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      blockReasonMock.mockResolvedValue(
        'This candidate was marked do not contact by Deepa on 1 Dec 2026. Only the Owner can reverse it.',
      );
      await service.convert(caller, 'x');
      expect(appUpdate.mock.calls[0]?.[0].data.candidateId).toBe('c-old');
      expect(contactCreate).not.toHaveBeenCalled();
      expect(tx.jobApplicationCallChange.findFirst).not.toHaveBeenCalled();
    });

    it('convert-and-submit marks the application Interested, picks it, and logs both', async () => {
      const { service, tx, appUpdate, contactCreate, caller } =
        convertSetup(app);
      await service.convert(caller, 'x', step);
      const note = interestedNote('Telecaller', 'APP-0001');
      const written = appUpdate.mock.calls.find(
        (c) => c[0].data.callStatus,
      )?.[0];
      expect(written).toEqual({
        where: { id: 'x' },
        data: {
          callStatus: 'INTERESTED',
          callStatusAt: expect.any(Date),
          callStatusById: 'u-1',
        },
      });
      // The conversion itself picked it (T-2542), so the call writes no second pick.
      expect(tx.jobApplicationCallChange.create.mock.calls).toEqual([
        [
          {
            data: {
              applicationId: 'x',
              fromStatus: null,
              toStatus: 'INTERESTED',
              note,
              changedById: 'u-1',
            },
          },
        ],
      ]);
      expect(tx.jobApplicationPick.create.mock.calls).toEqual([
        [{ data: { applicationId: 'x', pickedById: 'u-1' } }],
      ]);
      expect(contactCreate).toHaveBeenCalledTimes(1);
    });

    it('convert-and-submit keeps who picked it and logs the change from the earlier status', async () => {
      const { service, tx, appUpdate, contactCreate, caller } = convertSetup({
        ...called,
        callStatus: 'CONTACTED',
      });
      await service.convert(caller, 'x', step);
      const written = appUpdate.mock.calls.find(
        (c) => c[0].data.callStatus,
      )?.[0];
      expect(written?.data).not.toHaveProperty('pickedById');
      expect(
        tx.jobApplicationCallChange.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ fromStatus: 'CONTACTED', toStatus: 'INTERESTED' });
      expect(tx.jobApplicationPick.create).not.toHaveBeenCalled();
      expect(contactCreate).toHaveBeenCalledTimes(1);
    });

    it('convert-and-submit on one already Interested logs one contact and no second call', async () => {
      const { service, tx, appUpdate, contactCreate, caller } =
        convertSetup(called);
      await service.convert(caller, 'x', step);
      expect(contactCreate).toHaveBeenCalledTimes(1);
      expect(contactCreate.mock.calls[0]?.[0].data.channel).toBe('WHATSAPP');
      expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
      expect(appUpdate.mock.calls.some((c) => c[0].data.callStatus)).toBe(
        false,
      );
    });
  });

  describe('T-2542 a conversion picks the application', () => {
    const step = {
      interestedConfirmed: true as const,
      channel: 'CALL' as const,
    };
    const converted = (appUpdate: ReturnType<typeof vi.fn>) =>
      appUpdate.mock.calls[0]?.[0].data;

    it.each([undefined, step])(
      'nobody picked it: the converter does, at the same time, with one pick log row (%j)',
      async (putForward) => {
        const { service, tx, appUpdate, caller } = convertSetup(app);
        await service.convert(caller, 'x', putForward);
        const data = converted(appUpdate);
        expect(data).toMatchObject({ pickedById: 'u-1', convertedById: 'u-1' });
        expect(data.pickedAt).toBeInstanceOf(Date);
        expect(data.pickedAt).toBe(data.convertedAt);
        expect(tx.jobApplicationPick.create.mock.calls).toEqual([
          [{ data: { applicationId: 'x', pickedById: 'u-1' } }],
        ]);
      },
    );

    it.each([undefined, step])(
      'whoever picked it first stays, with no pick log row (%j)',
      async (putForward) => {
        const { service, tx, appUpdate, caller } = convertSetup({
          ...app,
          pickedById: 'u-9',
        });
        await service.convert(caller, 'x', putForward);
        for (const [args] of appUpdate.mock.calls) {
          expect(args.data).not.toHaveProperty('pickedById');
          expect(args.data).not.toHaveProperty('pickedAt');
        }
        expect(tx.jobApplicationPick.create).not.toHaveBeenCalled();
      },
    );

    it('a link to an existing candidate picks it too', async () => {
      const { service, candidates, tx, appUpdate, caller } = convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x');
      expect(converted(appUpdate)).toMatchObject({ pickedById: 'u-1' });
      expect(tx.jobApplicationPick.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('T-2478 duplicate on conversion (D-22475 line 10)', () => {
    it('checks the phone and email against the caller write scope inside the transaction (T-2483)', async () => {
      const { service, candidates, tx, caller } = convertSetup({
        ...app,
        email: 'deepa@example.test',
      });
      await service.convert(caller, 'x');
      expect(candidates.linkableDuplicate).toHaveBeenCalledWith(
        'a-1',
        '9876543210',
        'deepa@example.test',
        candidateWriteScope(caller),
        tx,
      );
    });

    it('no match: a new candidate is still created and announced', async () => {
      const { service, candidates, webhooks, caller } = convertSetup(app);
      await service.convert(caller, 'x');
      expect(candidates.create).toHaveBeenCalledTimes(1);
      expect(webhooks.emit).toHaveBeenCalledWith(
        'candidate.created',
        { candidateId: 'c-1' },
        'a-1',
      );
    });

    it('an in-scope match is linked: no second candidate, the application points at it, no webhook', async () => {
      const { service, candidates, webhooks, appUpdate, caller } =
        convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x');
      expect(candidates.create).not.toHaveBeenCalled();
      expect(appUpdate.mock.calls[0]?.[0]).toMatchObject({
        where: { id: 'x' },
        data: { candidateId: 'c-old', convertedById: 'u-1' },
      });
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    it('a linked candidate keeps its owner, vendor and source: only the resume columns may be written, and only when empty', async () => {
      const { service, candidates, candidateUpdate, appUpdate, caller } =
        convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x');
      expect(candidateUpdate).toHaveBeenCalledTimes(1);
      const call = candidateUpdate.mock.calls[0]?.[0];
      expect(call.where).toEqual({
        AND: [{ id: 'c-old', resumeKey: null }, candidateWriteScope(caller)],
      });
      expect(Object.keys(call.data).sort()).toEqual([
        'resumeFileName',
        'resumeKey',
        'resumeMimeType',
        'resumeSizeBytes',
        'resumeUploadedAt',
      ]);
      // Moved, so the application lets go of the file.
      expect(appUpdate.mock.calls[0]?.[0].data).toMatchObject({
        resumeKey: null,
        resumeFileName: null,
      });
    });

    it('a linked candidate that already has a resume keeps it, and the application keeps its own file', async () => {
      const { service, candidates, candidateUpdate, appUpdate, caller } =
        convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      candidateUpdate.mockResolvedValue({ count: 0 });
      await service.convert(caller, 'x');
      const data = appUpdate.mock.calls[0]?.[0].data;
      expect(data).toMatchObject({ candidateId: 'c-old' });
      expect(data).not.toHaveProperty('resumeKey');
      expect(data).not.toHaveProperty('resumeFileName');
    });

    it('an application without a resume writes nothing on a linked candidate', async () => {
      const { service, candidates, candidateUpdate, caller } = convertSetup({
        ...app,
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
        resumeSizeBytes: null,
      });
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x');
      expect(candidateUpdate).not.toHaveBeenCalled();
    });

    it('a match outside the scope is 409 CANDIDATE_DUPLICATE with nothing written', async () => {
      const {
        service,
        candidates,
        candidateUpdate,
        appUpdate,
        contactCreate,
        createScreened,
        webhooks,
        caller,
      } = convertSetup(app);
      candidates.linkableDuplicate.mockRejectedValue(
        new ConflictException(CANDIDATE_DUPLICATE),
      );
      const done = service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
      });
      await expect(done).rejects.toMatchObject({
        status: 409,
        message: CANDIDATE_DUPLICATE,
      });
      expect(candidates.create).not.toHaveBeenCalled();
      expect(candidateUpdate).not.toHaveBeenCalled();
      expect(appUpdate).not.toHaveBeenCalled();
      expect(contactCreate).not.toHaveBeenCalled();
      expect(createScreened).not.toHaveBeenCalled();
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    it('put forward on a linked candidate logs the contact and makes the submission on the existing candidate', async () => {
      const { service, candidates, contactCreate, createScreened, tx, caller } =
        convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
      });
      expect(contactCreate.mock.calls[0]?.[0].data).toMatchObject({
        candidateId: 'c-old',
        outcome: 'INTERESTED',
      });
      expect(createScreened).toHaveBeenCalledWith(
        caller,
        { candidateId: 'c-old', requirementId: 'r-1', answers: undefined },
        expect.objectContaining({ db: tx, requireInterested: true }),
      );
    });

    it('custom fields sent with the step are not written on a linked candidate (it keeps its own values)', async () => {
      const { service, candidates, caller } = convertSetup(app);
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await service.convert(caller, 'x', {
        interestedConfirmed: true,
        channel: 'CALL',
        customFields: { 'f-1': 'B.Com' },
      });
      expect(candidates.create).not.toHaveBeenCalled();
    });

    it('a linked candidate already on the job keeps the 409 ALREADY_SUBMITTED refusal and nothing commits', async () => {
      const refusal = new ConflictException(
        'This candidate is already submitted to this requirement.',
      );
      const { service, candidates, webhooks, caller } = convertSetup(
        app,
        'MANAGER',
        vi.fn().mockRejectedValue(refusal),
      );
      candidates.linkableDuplicate.mockResolvedValue('c-old');
      await expect(
        service.convert(caller, 'x', {
          interestedConfirmed: true,
          channel: 'CALL',
        }),
      ).rejects.toBe(refusal);
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    describe('T-2481 re-engagement and write scope on a linked candidate', () => {
      const step = {
        interestedConfirmed: true as const,
        channel: 'CALL' as const,
      };

      it.each([
        [
          'do not contact',
          'This candidate was marked do not contact by Deepa on 1 Dec 2026. Only the Owner can reverse it.',
        ],
        [
          'cool-down',
          'Deepa contacted this candidate on 10 Dec 2026. Wait 30 days after an interested or not interested contact.',
        ],
        [
          'partner agency',
          'This candidate belongs to a partner agency. Approach them through the vendor.',
        ],
      ])(
        'a linked candidate blocked by %s is 409 with the re-engagement sentence and nothing is written',
        async (_case, reason) => {
          const {
            service,
            candidates,
            candidateUpdate,
            appUpdate,
            contactCreate,
            createScreened,
            webhooks,
            tx,
            caller,
          } = convertSetup(app);
          candidates.linkableDuplicate.mockResolvedValue('c-old');
          blockReasonMock.mockResolvedValue(reason);
          await expect(service.convert(caller, 'x', step)).rejects.toThrow(
            new ConflictException(reason),
          );
          expect(blockReasonMock).toHaveBeenCalledWith(
            tx,
            'c-old',
            expect.any(Date),
            { callerId: 'u-1', outcome: 'INTERESTED' },
          );
          expect(candidates.create).not.toHaveBeenCalled();
          expect(candidateUpdate).not.toHaveBeenCalled();
          expect(appUpdate).not.toHaveBeenCalled();
          expect(contactCreate).not.toHaveBeenCalled();
          expect(createScreened).not.toHaveBeenCalled();
          expect(webhooks.emit).not.toHaveBeenCalled();
        },
      );

      it('the linked candidate row is locked before the check, like logging a contact', async () => {
        const { service, candidates, tx, caller } = convertSetup(app);
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        await service.convert(caller, 'x', step);
        const sqls = tx.$executeRaw.mock.calls.map((c) =>
          (c[0] as string[]).join('?'),
        );
        expect(sqls[1]).toContain('FROM "candidates"');
        expect(sqls[1]).toContain('FOR UPDATE');
        expect(tx.$executeRaw.mock.calls[1]?.[1]).toBe('c-old');
      });

      it('a linked candidate that may be contacted goes on to the Interested contact and the submission', async () => {
        const { service, candidates, contactCreate, createScreened, caller } =
          convertSetup(app);
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        await service.convert(caller, 'x', step);
        expect(blockReasonMock).toHaveBeenCalledTimes(1);
        expect(contactCreate).toHaveBeenCalledTimes(1);
        expect(createScreened).toHaveBeenCalledTimes(1);
      });

      it('a brand-new candidate put forward is not checked against re-engagement', async () => {
        const { service, contactCreate, tx, caller } = convertSetup(app);
        await service.convert(caller, 'x', step);
        expect(blockReasonMock).not.toHaveBeenCalled();
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        expect(contactCreate).toHaveBeenCalledTimes(1);
      });

      it('a plain link of an application nobody called logs no contact, so it is not checked', async () => {
        const { service, candidates, caller } = convertSetup(app);
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        await service.convert(caller, 'x');
        expect(blockReasonMock).not.toHaveBeenCalled();
      });

      it('a linked candidate the caller may read but not edit keeps no resume; the application keeps its file', async () => {
        const { service, candidates, candidateUpdate, appUpdate, caller } =
          convertSetup(app, 'RECRUITER');
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        // Outside the write scope the guarded update matches no row.
        candidateUpdate.mockResolvedValue({ count: 0 });
        await service.convert(caller, 'x');
        expect(candidateUpdate.mock.calls[0]?.[0].where).toEqual({
          AND: [{ id: 'c-old', resumeKey: null }, candidateWriteScope(caller)],
        });
        const data = appUpdate.mock.calls[0]?.[0].data;
        expect(data).toMatchObject({ candidateId: 'c-old' });
        expect(data).not.toHaveProperty('resumeKey');
      });

      it('a linked candidate inside the write scope with no resume gets the file', async () => {
        const { service, candidates, appUpdate, caller } = convertSetup(app);
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        await service.convert(caller, 'x');
        expect(appUpdate.mock.calls[0]?.[0].data).toMatchObject({
          resumeKey: null,
          resumeFileName: null,
        });
      });

      it('a new candidate gets the resume without a write-scope filter (the caller just made it)', async () => {
        const { service, candidateUpdate, caller } = convertSetup(
          app,
          'RECRUITER',
        );
        await service.convert(caller, 'x');
        expect(candidateUpdate.mock.calls[0]?.[0].where).toEqual({
          id: 'c-1',
          resumeKey: null,
        });
      });
    });

    describe('T-2481 applicant profile on conversion', () => {
      const profiled = {
        ...app,
        location: 'Pune',
        qualification: 'B.Com',
        industry: 'BPO',
        currentCompany: 'Acme',
        currentCtcPaise: 30000000,
      };

      it('a new candidate gets location, qualification, industry, company and CTC', async () => {
        const { service, candidates, caller } = convertSetup(profiled);
        await service.convert(caller, 'x');
        expect(candidates.create.mock.calls[0]?.[1]).toMatchObject({
          currentLocation: 'Pune',
          education: 'B.Com',
          sector: 'BPO',
          currentCompany: 'Acme',
          currentCtcPaise: 30000000,
        });
      });

      it('a linked candidate keeps its own values: nothing but the resume is written on it', async () => {
        const { service, candidates, candidateUpdate, caller } =
          convertSetup(profiled);
        candidates.linkableDuplicate.mockResolvedValue('c-old');
        await service.convert(caller, 'x');
        expect(candidates.create).not.toHaveBeenCalled();
        for (const [arg] of candidateUpdate.mock.calls) {
          expect(arg.data).not.toHaveProperty('currentLocation');
          expect(arg.data).not.toHaveProperty('education');
          expect(arg.data).not.toHaveProperty('sector');
          expect(arg.data).not.toHaveProperty('currentCompany');
          expect(arg.data).not.toHaveProperty('currentCtcPaise');
        }
      });

      it('an application with no profile gives the new candidate nulls, not zero or empty text', async () => {
        const { service, candidates, caller } = convertSetup(app);
        await service.convert(caller, 'x');
        expect(candidates.create.mock.calls[0]?.[1]).toMatchObject({
          currentLocation: null,
          education: null,
          sector: null,
          currentCompany: null,
          currentCtcPaise: null,
        });
      });

      it('a CTC of zero is carried as zero', async () => {
        const { service, candidates, caller } = convertSetup({
          ...app,
          currentCtcPaise: 0,
        });
        await service.convert(caller, 'x');
        expect(candidates.create.mock.calls[0]?.[1].currentCtcPaise).toBe(0);
      });
    });

    it('a second conversion is refused before the duplicate check', async () => {
      const { service, candidates, caller } = convertSetup({
        ...app,
        candidateId: 'c-0',
      });
      await expect(service.convert(caller, 'x')).rejects.toThrow(
        new ConflictException(ALREADY_CONVERTED),
      );
      expect(candidates.linkableDuplicate).not.toHaveBeenCalled();
    });

    it('a recruiter is checked against its own candidate write scope', async () => {
      const { service, candidates, caller } = convertSetup(app, 'RECRUITER');
      await service.convert(caller, 'x');
      expect(candidates.linkableDuplicate.mock.calls[0]?.[3]).toEqual(
        candidateWriteScope(caller),
      );
      expect(candidates.linkableDuplicate.mock.calls[0]?.[3]).not.toEqual(
        candidateWriteScope(staff),
      );
    });

    describe('T-2483 linking needs the write scope (amends D-22478)', () => {
      const step = {
        interestedConfirmed: true as const,
        channel: 'CALL' as const,
      };
      const json = (v: unknown) => JSON.stringify(v);
      /** A candidate the caller reaches only through `scope`: links under it, 409 under any other scope. */
      function matchOnlyUnder(
        candidates: { linkableDuplicate: ReturnType<typeof vi.fn> },
        scope: unknown,
      ) {
        candidates.linkableDuplicate.mockImplementation(
          (_a: string, _p: string, _e: string, given: unknown) =>
            json(given) === json(scope)
              ? Promise.resolve('c-old')
              : Promise.reject(new ConflictException(CANDIDATE_DUPLICATE)),
        );
      }
      // A Manager reads their vendors' candidates (candidateScope) but does not work them (candidateWriteScope); a TL
      // at record scope AGENCY reads the whole agency but works only the team.
      const readOnly: [string, string, Record<string, unknown>][] = [
        ['a Manager reading a vendor candidate', 'MANAGER', {}],
        ['a TL at record scope AGENCY', 'TL', { recordScope: 'AGENCY' }],
        [
          'a Recruiter at record scope AGENCY',
          'RECRUITER',
          { recordScope: 'AGENCY' },
        ],
      ];

      it.each(readOnly)(
        'convert: %s gets 409 CANDIDATE_DUPLICATE for a match it may only read, nothing written',
        async (_case, role, extra) => {
          const {
            service,
            candidates,
            candidateUpdate,
            appUpdate,
            contactCreate,
            createScreened,
            webhooks,
            caller,
          } = convertSetup(app, role);
          const who = { ...(caller as object), ...extra } as never;
          expect(json(candidateScope(who))).not.toBe(
            json(candidateWriteScope(who)),
          );
          matchOnlyUnder(candidates, candidateScope(who));
          await expect(service.convert(who, 'x')).rejects.toMatchObject({
            status: 409,
            message: CANDIDATE_DUPLICATE,
          });
          expect(candidates.linkableDuplicate.mock.calls[0]?.[3]).toEqual(
            candidateWriteScope(who),
          );
          expect(candidates.create).not.toHaveBeenCalled();
          expect(candidateUpdate).not.toHaveBeenCalled();
          expect(appUpdate).not.toHaveBeenCalled();
          expect(contactCreate).not.toHaveBeenCalled();
          expect(createScreened).not.toHaveBeenCalled();
          expect(webhooks.emit).not.toHaveBeenCalled();
        },
      );

      it.each(readOnly)(
        'convert-and-submit: %s gets 409 before blockReason, the contact and the submission',
        async (_case, role, extra) => {
          const {
            service,
            candidates,
            candidateUpdate,
            appUpdate,
            contactCreate,
            createScreened,
            webhooks,
            tx,
            caller,
          } = convertSetup(app, role);
          const who = { ...(caller as object), ...extra } as never;
          matchOnlyUnder(candidates, candidateScope(who));
          blockReasonMock.mockClear();
          await expect(service.convert(who, 'x', step)).rejects.toMatchObject({
            status: 409,
            message: CANDIDATE_DUPLICATE,
          });
          expect(blockReasonMock).not.toHaveBeenCalled();
          // Only the application row lock ran; the candidate row was never locked.
          expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
          expect(candidates.create).not.toHaveBeenCalled();
          expect(candidateUpdate).not.toHaveBeenCalled();
          expect(appUpdate).not.toHaveBeenCalled();
          expect(contactCreate).not.toHaveBeenCalled();
          expect(createScreened).not.toHaveBeenCalled();
          expect(webhooks.emit).not.toHaveBeenCalled();
        },
      );

      it.each([
        ['MANAGER', {}],
        ['TL', {}],
        ['RECRUITER', {}],
        ['TL', { recordScope: 'AGENCY' }],
        ['BOSS', {}],
      ] as [string, Record<string, unknown>][])(
        'a %s match inside the write scope links (no new candidate) %o',
        async (role, extra) => {
          const { service, candidates, appUpdate, webhooks, caller } =
            convertSetup(app, role);
          const who = { ...(caller as object), ...extra } as never;
          matchOnlyUnder(candidates, candidateWriteScope(who));
          await service.convert(who, 'x');
          expect(candidates.create).not.toHaveBeenCalled();
          expect(appUpdate.mock.calls[0]?.[0].data).toMatchObject({
            candidateId: 'c-old',
          });
          expect(webhooks.emit).not.toHaveBeenCalled();
        },
      );

      it('convert-and-submit on a match inside the write scope logs the contact and puts forward the existing candidate', async () => {
        const { service, candidates, contactCreate, createScreened, caller } =
          convertSetup(app, 'TL');
        matchOnlyUnder(candidates, candidateWriteScope(caller));
        blockReasonMock.mockResolvedValue(null);
        await service.convert(caller, 'x', step);
        expect(contactCreate.mock.calls[0]?.[0].data).toMatchObject({
          candidateId: 'c-old',
        });
        expect(createScreened.mock.calls[0]?.[1]).toMatchObject({
          candidateId: 'c-old',
        });
      });
    });
  });
});

describe('round 2: public page, resume writes, staff link, resume download', () => {
  const pdf = {
    originalname: 'cv.pdf',
    size: 8,
    buffer: Buffer.from('%PDF-1.4'),
  };
  const files = () => ({
    newKey: vi.fn().mockReturnValue('k.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  });
  const jobRow = (showClientName: boolean) => ({
    title: 'Telecaller',
    location: 'Pune',
    showClientName,
    client: { name: 'Deepa Traders', agency: { name: 'Deepa Staffing' } },
  });

  it('publicJob shows the client name only when the requirement shows it, and never leaks the client object', async () => {
    const on = setup(0);
    on.requirementFindFirst.mockResolvedValue(jobRow(true));
    const shown = await on.service.publicJob('t');
    expect(shown.clientName).toBe('Deepa Traders');
    expect(shown).not.toHaveProperty('client');
    expect(shown).not.toHaveProperty('showClientName');

    const off = setup(0);
    off.requirementFindFirst.mockResolvedValue(jobRow(false));
    const hidden = await off.service.publicJob('t');
    expect(hidden.clientName).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain('Deepa Traders');
  });

  it('publicJob is a 404 for a page that is not live', async () => {
    const { service } = setup(0, false);
    await expect(service.publicJob('t')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('apply refuses an empty resume before writing or opening a transaction', async () => {
    const storage = files();
    const { service, prisma } = setup(0, true, { storage });
    const err = await service
      .apply('t', dto, { ...pdf, size: 0, buffer: Buffer.alloc(0) })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(APPLY_EMPTY_RESUME);
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('apply with a non plan-limit storage error rethrows it and removes the written file', async () => {
    const storage = files();
    const boom = new Error('db down');
    const limits = { assertWithin: vi.fn().mockRejectedValue(boom) };
    const { service, create } = setup(0, true, { storage, limits });
    await expect(service.apply('t', dto, pdf)).rejects.toBe(boom);
    expect(create).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('k.pdf');
  });

  it('apply removes the written resume when the row write fails', async () => {
    const storage = files();
    const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const { service, create } = setup(0, true, { storage, limits });
    const boom = new Error('insert failed');
    create.mockRejectedValue(boom);
    await expect(service.apply('t', dto, pdf)).rejects.toBe(boom);
    expect(storage.remove).toHaveBeenCalledWith('k.pdf');
  });

  it('apply checks the storage plan of the job agency for the resume size', async () => {
    const storage = files();
    const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const { service } = setup(0, true, { storage, limits });
    await service.apply('t', dto, pdf);
    expect(limits.assertWithin).toHaveBeenCalledWith(
      expect.anything(),
      'a-1',
      'STORAGE_BYTES',
      8,
    );
  });

  it('apply with no resume writes and removes no file', async () => {
    const storage = files();
    const { service } = setup(0, true, { storage });
    await service.apply('t', dto);
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('applicationReference pads small codes and does not cut large ones', () => {
    expect(applicationReference(0)).toBe('APP-0000');
    expect(applicationReference(7)).toBe('APP-0007');
    expect(applicationReference(9999)).toBe('APP-9999');
    expect(applicationReference(10000)).toBe('APP-10000');
  });

  it('candidateFromApplication maps null, zero and positive years, and omits empty skills and note', () => {
    const base = {
      code: 3,
      name: 'Deepa',
      phone: '9876543210',
      email: null,
      skills: null,
      note: null,
      source: 'direct',
      location: null,
      qualification: null,
      industry: null,
      currentCompany: null,
      currentCtcPaise: null,
      requirement: { title: 'Telecaller' },
    };
    expect(
      candidateFromApplication({ ...base, experienceYears: null })
        .experienceMonths,
    ).toBeNull();
    expect(
      candidateFromApplication({ ...base, experienceYears: 0 })
        .experienceMonths,
    ).toBe(0);
    const two = candidateFromApplication({ ...base, experienceYears: 2 });
    expect(two.experienceMonths).toBe(24);
    expect(two.notes).toBe(
      'Applied for Telecaller through the job page (APP-0003, source direct).',
    );
  });

  describe('the link', () => {
    function linkSetup(found: object | null) {
      const prisma = {
        requirement: {
          findFirst: vi.fn().mockResolvedValue(found),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
          findUniqueOrThrow: vi
            .fn()
            .mockResolvedValue({ applyToken: 'new-token', applyPageViews: 9 }),
        },
        jobApplication: { count: vi.fn().mockResolvedValue(4) },
      };
      return { service: build(prisma), prisma };
    }

    it('enable and disable are a 404 for a requirement out of scope or archived, writing nothing', async () => {
      const a = linkSetup(null);
      await expect(a.service.enable(staff, 'r-1')).rejects.toThrow(
        'Requirement not found.',
      );
      expect(a.prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'r-1' }, requirementScope(staff), { archivedAt: null }],
        },
        select: { id: true, applyToken: true },
      });
      expect(a.prisma.requirement.updateMany).not.toHaveBeenCalled();
      const b = linkSetup(null);
      await expect(b.service.disable(staff, 'r-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(b.prisma.requirement.update).not.toHaveBeenCalled();
    });

    it('link is a 404 for a requirement out of scope and counts nothing', async () => {
      const { service, prisma } = linkSetup(null);
      await expect(service.link(staff, 'r-1')).rejects.toThrow(
        'Requirement not found.',
      );
      expect(prisma.requirement.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: 'r-1' }, requirementScope(staff)],
      });
      expect(prisma.jobApplication.count).not.toHaveBeenCalled();
    });

    it('enable keeps an existing token and writes nothing', async () => {
      const { service, prisma } = linkSetup({ id: 'r-1', applyToken: 'tok' });
      const res = await service.enable(staff, 'r-1');
      expect(prisma.requirement.updateMany).not.toHaveBeenCalled();
      expect(res).toEqual({
        token: 'tok',
        path: '/apply/tok',
        applicationCount: 4,
        pageViews: 9,
      });
    });

    it('enable makes a token guarded on "no token yet" and returns the stored one', async () => {
      const { service, prisma } = linkSetup({ id: 'r-1', applyToken: null });
      const res = await service.enable(staff, 'r-1');
      const call = prisma.requirement.updateMany.mock.calls[0]?.[0];
      expect(call.where).toEqual({ id: 'r-1', applyToken: null });
      expect(typeof call.data.applyToken).toBe('string');
      expect(call.data.applyToken.length).toBeGreaterThan(10);
      expect(res.token).toBe('new-token');
      expect(res.path).toBe('/apply/new-token');
    });

    it('disable clears the token and answers a null token and path with the counts', async () => {
      const { service, prisma } = linkSetup({ id: 'r-1', applyToken: 'tok' });
      const res = await service.disable(staff, 'r-1');
      expect(prisma.requirement.update).toHaveBeenCalledWith({
        where: { id: 'r-1' },
        data: { applyToken: null },
      });
      expect(res).toEqual({
        token: null,
        path: null,
        applicationCount: 4,
        pageViews: 9,
      });
    });
  });

  describe('downloadResume', () => {
    const row = {
      resumeKey: 'k.pdf',
      resumeFileName: 'cv.pdf',
      resumeMimeType: 'application/pdf',
    };
    function dlSetup(
      stored: object,
      file: object | null = {
        stream: { destroy: vi.fn() },
        size: 8,
      },
      inScope = true,
    ) {
      const sensitiveCreate = vi.fn().mockResolvedValue({});
      const prisma = {
        jobApplication: {
          findFirst: vi.fn().mockResolvedValue(inScope ? { id: 'x' } : null),
          findUniqueOrThrow: vi.fn().mockResolvedValue(stored),
        },
        sensitiveRead: { create: sensitiveCreate },
      };
      const storage = { read: vi.fn().mockResolvedValue(file) };
      return {
        service: build(prisma, { storage }),
        prisma,
        storage,
        sensitiveCreate,
      };
    }

    it('is a 404 for an application outside the requirement scope, reading nothing else', async () => {
      const { service, prisma, storage } = dlSetup(row, null, false);
      const err = await service
        .downloadResume(staff, 'x')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as Error).message).toBe(APPLICATION_NOT_FOUND);
      expect(prisma.jobApplication.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'x' }, { requirement: requirementScope(staff) }],
        },
        select: { id: true },
      });
      expect(storage.read).not.toHaveBeenCalled();
    });

    it.each([
      ['no key', { ...row, resumeKey: null }],
      ['no name', { ...row, resumeFileName: null }],
      ['no type', { ...row, resumeMimeType: null }],
    ])('is a 404 when the row has %s', async (_n, stored) => {
      const { service, storage, sensitiveCreate } = dlSetup(stored);
      const err = await service
        .downloadResume(staff, 'x')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as Error).message).toBe(NO_APPLICATION_RESUME);
      expect(storage.read).not.toHaveBeenCalled();
      expect(sensitiveCreate).not.toHaveBeenCalled();
    });

    it('refuses an unknown stored type without reading the file or logging a read', async () => {
      const { service, storage, sensitiveCreate } = dlSetup({
        ...row,
        resumeMimeType: 'application/x-foo',
      });
      const err = await service
        .downloadResume(staff, 'x')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(InternalServerErrorException);
      expect((err as Error).message).toBe(
        'The resume could not be opened. Please try again later.',
      );
      expect(storage.read).not.toHaveBeenCalled();
      expect(sensitiveCreate).not.toHaveBeenCalled();
    });

    it('is a 404 and logs when the stored file is missing, with no sensitive read', async () => {
      const logged = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service, sensitiveCreate } = dlSetup(row, null);
      const err = await service
        .downloadResume(staff, 'x')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as Error).message).toBe(NO_APPLICATION_RESUME);
      expect(logged).toHaveBeenCalledWith(
        'Resume file missing for application x.',
      );
      expect(sensitiveCreate).not.toHaveBeenCalled();
      logged.mockRestore();
    });

    it('records the sensitive read and returns the stream with the stored name and type', async () => {
      const stream = { destroy: vi.fn() };
      const { service, sensitiveCreate, storage } = dlSetup(row, {
        stream,
        size: 8,
      });
      const res = await service.downloadResume(staff, 'x');
      expect(storage.read).toHaveBeenCalledWith('k.pdf');
      expect(sensitiveCreate).toHaveBeenCalledWith({
        data: { kind: 'APPLICATION_RESUME', actorId: 'u-1', recordId: 'x' },
      });
      expect(res).toEqual({
        stream,
        fileName: 'cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8,
      });
    });

    it('closes the opened stream and rethrows when the audit row cannot be written', async () => {
      const stream = { destroy: vi.fn() };
      const { service, sensitiveCreate } = dlSetup(row, { stream, size: 8 });
      const boom = new Error('audit down');
      sensitiveCreate.mockRejectedValue(boom);
      await expect(service.downloadResume(staff, 'x')).rejects.toBe(boom);
      expect(stream.destroy).toHaveBeenCalledTimes(1);
    });
  });

  it('convert without a resume leaves the candidate resume alone', async () => {
    // Uses the conversion harness of the T-1712 block through a minimal copy.
    const candidates = {
      create: vi.fn().mockResolvedValue({ id: 'c-1' }),
      linkableDuplicate: vi.fn().mockResolvedValue(null),
    };
    const candidateUpdate = vi.fn();
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      jobApplication: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          code: 1,
          name: 'Deepa',
          phone: '9876543210',
          email: null,
          skills: null,
          note: null,
          source: 'direct',
          experienceYears: null,
          candidateId: null,
          resumeKey: null,
          resumeFileName: null,
          resumeMimeType: null,
          resumeSizeBytes: null,
          createdAt: new Date('2026-11-17T00:00:00Z'),
          requirementId: 'r-1',
          requirement: { title: 'Telecaller' },
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      candidate: { updateMany: candidateUpdate },
    };
    const prisma = {
      jobApplication: {
        findFirst: vi.fn().mockResolvedValue({ id: 'x' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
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
          experienceYears: null,
          remark: null,
          remarkedAt: null,
          resumeFileName: null,
          resumeSizeBytes: null,
          convertedAt: null,
          createdAt: new Date('2026-11-17T00:00:00Z'),
          viewedBy: null,
          remarkedBy: null,
          convertedBy: null,
          candidate: null,
          requirement: { id: 'r-1', code: 1, title: 'Telecaller' },
        }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const service = build(prisma, { candidates });
    await service.convert(staff, 'x');
    expect(candidates.create).toHaveBeenCalledTimes(1);
    expect(candidateUpdate).not.toHaveBeenCalled();
    expect(tx.jobApplication.update.mock.calls[0]?.[0].data).toMatchObject({
      candidateId: 'c-1',
    });
    // Nothing moved, so the application's own (already empty) resume columns are not written.
    expect(tx.jobApplication.update.mock.calls[0]?.[0].data).not.toHaveProperty(
      'resumeKey',
    );
  });
});

describe('call status, Picked by and Aligned for (T-2472, T-2473, D-22472)', () => {
  const baseRow = {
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
    remark: null,
    remarkedAt: null,
    remarkedBy: null,
    resumeFileName: null,
    resumeSizeBytes: null,
    convertedAt: null,
    convertedBy: null,
    candidate: null,
    createdAt: new Date('2026-11-14T00:00:00Z'),
    callStatus: 'NOT_CONNECTED',
    callStatusAt: new Date('2026-11-15T00:00:00Z'),
    callStatusBy: { id: 'u-1', name: 'Deepa' },
    pickedAt: new Date('2026-11-15T00:00:00Z'),
    pickedBy: { id: 'u-1', name: 'Deepa' },
    requirement: {
      id: 'r-1',
      code: 4,
      title: 'Telecaller',
      client: { id: 'c-1', name: 'Acme' },
    },
    alignedRequirement: null,
  };

  function callSetup(
    before: {
      callStatus?: string | null;
      pickedById?: string | null;
      pickedBy?: { id: string; name: string } | null;
      candidateId?: string | null;
    } = {},
    opts: {
      inScope?: boolean;
      row?: object;
      /** The converted candidate's newest contact outcome (T-2494) and whether the lock finds them. */
      lastOutcome?: string | null;
      candidateLive?: boolean;
      /** A do-not-contact in force on the converted candidate (T-2510a). */
      doNotContact?: boolean;
    } = {},
  ) {
    const update = vi.fn().mockResolvedValue({});
    const changeCreate = vi.fn().mockResolvedValue({});
    const pickCreate = vi.fn().mockResolvedValue({});
    const executeRaw = vi.fn().mockResolvedValue(1);
    const queryRaw = vi
      .fn()
      .mockResolvedValue(opts.candidateLive === false ? [] : [{ id: 'c-1' }]);
    const contactFindFirst = vi.fn(
      ({ where }: { where: { candidateId?: string; outcome?: string } }) => {
        if (where.outcome) {
          return Promise.resolve(opts.doNotContact ? { id: 'dnc' } : null);
        }
        return Promise.resolve(
          opts.lastOutcome ? { outcome: opts.lastOutcome } : null,
        );
      },
    );
    const contactCreate = vi.fn().mockResolvedValue({});
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
      jobApplicationPick: { create: pickCreate },
      jobApplication: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          callStatus: null,
          pickedById: null,
          pickedBy: null,
          candidateId: null,
          ...before,
        }),
        update,
      },
      jobApplicationCallChange: { create: changeCreate },
      candidateContact: { findFirst: contactFindFirst, create: contactCreate },
    };
    const findFirst = vi
      .fn()
      .mockResolvedValue(opts.inScope === false ? null : { id: 'x' });
    const logFindMany = vi.fn().mockReturnValue('rows');
    const logCount = vi.fn().mockReturnValue('count');
    const prisma = {
      jobApplication: {
        findFirst,
        findUniqueOrThrow: vi.fn().mockResolvedValue(opts.row ?? baseRow),
      },
      jobApplicationCallChange: { findMany: logFindMany, count: logCount },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.resolve([[], 0]),
      ),
    };
    return {
      service: build(prisma),
      prisma,
      update,
      changeCreate,
      pickCreate,
      executeRaw,
      queryRaw,
      contactFindFirst,
      contactCreate,
      findFirst,
      logFindMany,
      tx,
    };
  }
  const as = (role: string) => ({ ...(staff as object), role }) as never;

  describe('setCallStatus', () => {
    it('a first call sets the status with who and when, picks it for the caller, and logs from none to the status, under a row lock', async () => {
      const { service, update, changeCreate, executeRaw } = callSetup();
      const res = await service.setCallStatus(staff, 'x', {
        status: 'NOT_CONNECTED',
      });
      const sql = (executeRaw.mock.calls[0]?.[0] ?? []) as string[];
      expect(sql.join('')).toContain('FOR UPDATE');
      const data = update.mock.calls[0]?.[0].data;
      expect(update.mock.calls[0]?.[0].where).toEqual({ id: 'x' });
      expect(data).toMatchObject({
        callStatus: 'NOT_CONNECTED',
        callStatusById: 'u-1',
        pickedById: 'u-1',
      });
      expect(data.callStatusAt).toBeInstanceOf(Date);
      expect(data.pickedAt).toBe(data.callStatusAt);
      expect(changeCreate).toHaveBeenCalledWith({
        data: {
          applicationId: 'x',
          fromStatus: null,
          toStatus: 'NOT_CONNECTED',
          note: null,
          changedById: 'u-1',
        },
      });
      expect(res.callStatus).toBe('NOT_CONNECTED');
      expect(res.callStatusAt).toBe('2026-11-15T00:00:00.000Z');
      expect(res.pickedBy).toEqual({ id: 'u-1', name: 'Deepa' });
    });

    it('a change logs from and to with the note and keeps whoever picked it first', async () => {
      const { service, update, changeCreate } = callSetup({
        callStatus: 'CONTACTED',
        pickedById: 'u-9',
      });
      await service.setCallStatus(staff, 'x', {
        status: 'INTERESTED',
        note: 'Wants Pune',
      });
      const data = update.mock.calls[0]?.[0].data;
      expect(data).not.toHaveProperty('pickedById');
      expect(data).not.toHaveProperty('pickedAt');
      expect(changeCreate.mock.calls[0]?.[0].data).toMatchObject({
        fromStatus: 'CONTACTED',
        toStatus: 'INTERESTED',
        note: 'Wants Pune',
      });
    });

    it('the same status with no note writes and logs nothing', async () => {
      const { service, update, changeCreate } = callSetup({
        callStatus: 'INTERESTED',
      });
      await service.setCallStatus(staff, 'x', {
        status: 'INTERESTED',
        note: null,
      });
      expect(update).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it('the same status with a note also writes and logs nothing', async () => {
      const { service, update, changeCreate } = callSetup({
        callStatus: 'NOT_CONNECTED',
        pickedById: null,
      });
      const res = await service.setCallStatus(staff, 'x', {
        status: 'NOT_CONNECTED',
        note: 'Switched off again',
      });
      expect(update).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
      expect(res.callStatus).toBe('NOT_CONNECTED');
    });

    it('the same status with no note field at all writes and logs nothing', async () => {
      const { service, update, changeCreate } = callSetup({
        callStatus: 'CONTACTED',
      });
      await service.setCallStatus(staff, 'x', { status: 'CONTACTED' });
      expect(update).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      '%s may log a call on an application in scope',
      async (role) => {
        const { service, changeCreate } = callSetup();
        await service.setCallStatus(as(role), 'x', { status: 'CONTACTED' });
        expect(changeCreate).toHaveBeenCalledOnce();
      },
    );

    it('an application outside the requirement scope is a 404 and nothing is written', async () => {
      const { service, update, changeCreate, findFirst } = callSetup(
        {},
        { inScope: false },
      );
      await expect(
        service.setCallStatus(staff, 'x', { status: 'CONTACTED' }),
      ).rejects.toThrow(new NotFoundException(APPLICATION_NOT_FOUND));
      expect(findFirst.mock.calls[0]?.[0]).toEqual({
        where: {
          AND: [{ id: 'x' }, { requirement: requirementScope(staff) }],
        },
        select: { id: true },
      });
      expect(update).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it('Accounts (no application access) gets a 404 without a read', async () => {
      const { service, findFirst, changeCreate } = callSetup();
      await expect(
        service.setCallStatus(as('ACCOUNTS'), 'x', { status: 'CONTACTED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(findFirst).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });

    describe('the call feeds the converted candidate (T-2494, D-22494)', () => {
      it('reads the candidate of the application with the status under the row lock', async () => {
        const { service, tx } = callSetup();
        await service.setCallStatus(staff, 'x', { status: 'CONTACTED' });
        expect(tx.jobApplication.findUniqueOrThrow).toHaveBeenCalledWith({
          where: { id: 'x' },
          select: { callStatus: true, pickedById: true, candidateId: true },
        });
      });

      it('a converted application writes one CALL contact with the status and note, the candidate locked in the caller’s agency after the application', async () => {
        const {
          service,
          executeRaw,
          queryRaw,
          contactFindFirst,
          contactCreate,
          changeCreate,
        } = callSetup({ callStatus: 'CONTACTED', candidateId: 'c-1' });
        await service.setCallStatus(staff, 'x', {
          status: 'INTERESTED',
          note: 'Wants Pune',
        });
        expect(changeCreate).toHaveBeenCalledTimes(1);
        const [sql, ...params] = queryRaw.mock.calls[0] as [
          TemplateStringsArray,
          ...unknown[],
        ];
        expect(sql.join('?')).toContain('FOR UPDATE');
        expect(sql.join('?')).toContain('"archivedAt" IS NULL');
        expect(params).toEqual(['c-1', 'a-1']);
        expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
          queryRaw.mock.invocationCallOrder[0] ?? 0,
        );
        expect(contactFindFirst.mock.calls[0]?.[0].where).toEqual({
          candidateId: 'c-1',
        });
        expect(contactCreate).toHaveBeenCalledTimes(1);
        expect(contactCreate).toHaveBeenCalledWith({
          data: {
            candidateId: 'c-1',
            contactedById: 'u-1',
            channel: 'CALL',
            outcome: 'INTERESTED',
            note: 'Wants Pune',
          },
        });
      });

      it.each(['NOT_CONNECTED', 'CONTACTED', 'NOT_INTERESTED'] as const)(
        'maps %s onto the same contact outcome, a missing note as null or the stated default',
        async (status) => {
          const { service, contactCreate } = callSetup({ candidateId: 'c-1' });
          await service.setCallStatus(staff, 'x', { status });
          expect(contactCreate.mock.calls[0]?.[0].data).toMatchObject({
            outcome: status,
            // A Not connected contact must say why (a CHECK), so it says none was noted.
            note:
              status === 'NOT_CONNECTED' ? NOT_CONNECTED_WITHOUT_NOTE : null,
          });
        },
      );

      it('an application with no candidate writes no contact and locks no candidate', async () => {
        const { service, queryRaw, contactCreate, changeCreate } = callSetup();
        await service.setCallStatus(staff, 'x', { status: 'INTERESTED' });
        expect(changeCreate).toHaveBeenCalledTimes(1);
        expect(queryRaw).not.toHaveBeenCalled();
        expect(contactCreate).not.toHaveBeenCalled();
      });

      it('the same status again writes no contact', async () => {
        const { service, queryRaw, contactCreate } = callSetup({
          callStatus: 'INTERESTED',
          candidateId: 'c-1',
        });
        await service.setCallStatus(staff, 'x', {
          status: 'INTERESTED',
          note: 'again',
        });
        expect(queryRaw).not.toHaveBeenCalled();
        expect(contactCreate).not.toHaveBeenCalled();
      });

      it('the same outcome as the candidate’s newest contact logs the call but writes no contact', async () => {
        const { service, changeCreate, contactCreate } = callSetup(
          { callStatus: 'NOT_CONNECTED', candidateId: 'c-1' },
          { lastOutcome: 'INTERESTED' },
        );
        await service.setCallStatus(staff, 'x', { status: 'INTERESTED' });
        expect(changeCreate).toHaveBeenCalledTimes(1);
        expect(contactCreate).not.toHaveBeenCalled();
      });

      it('a candidate marked do not contact gets no contact; the status and the call log are still written (T-2510a, D-22516)', async () => {
        const { service, update, changeCreate, contactCreate } = callSetup(
          { callStatus: 'NOT_CONNECTED', candidateId: 'c-1' },
          { lastOutcome: 'DO_NOT_CONTACT', doNotContact: true },
        );
        await expect(
          service.setCallStatus(staff, 'x', {
            status: 'INTERESTED',
            note: 'Called back',
          }),
        ).resolves.toBeDefined();
        expect(update.mock.calls[0]?.[0].data).toMatchObject({
          callStatus: 'INTERESTED',
          callStatusById: 'u-1',
        });
        expect(changeCreate).toHaveBeenCalledWith({
          data: {
            applicationId: 'x',
            fromStatus: 'NOT_CONNECTED',
            toStatus: 'INTERESTED',
            note: 'Called back',
            changedById: 'u-1',
          },
        });
        expect(contactCreate).not.toHaveBeenCalled();
      });

      it('an archived candidate (or one of another agency) gets no contact', async () => {
        const { service, changeCreate, contactFindFirst, contactCreate } =
          callSetup({ candidateId: 'c-1' }, { candidateLive: false });
        await service.setCallStatus(staff, 'x', { status: 'INTERESTED' });
        expect(changeCreate).toHaveBeenCalledTimes(1);
        expect(contactFindFirst).not.toHaveBeenCalled();
        expect(contactCreate).not.toHaveBeenCalled();
      });

      it('an application outside the requirement scope writes no contact (404)', async () => {
        const { service, queryRaw, contactCreate } = callSetup(
          { candidateId: 'c-1' },
          { inScope: false },
        );
        await expect(
          service.setCallStatus(staff, 'x', { status: 'INTERESTED' }),
        ).rejects.toThrow(new NotFoundException(APPLICATION_NOT_FOUND));
        expect(queryRaw).not.toHaveBeenCalled();
        expect(contactCreate).not.toHaveBeenCalled();
      });
    });
  });

  describe('T-2481 pick log from a call', () => {
    it('the first call that picks the application also writes a pick log row', async () => {
      const { service, pickCreate } = callSetup();
      await service.setCallStatus(staff, 'x', { status: 'CONTACTED' });
      expect(pickCreate).toHaveBeenCalledWith({
        data: { applicationId: 'x', pickedById: 'u-1' },
      });
    });

    it('a call on an application already picked writes no pick row', async () => {
      const { service, pickCreate, changeCreate } = callSetup({
        callStatus: 'NOT_CONNECTED',
        pickedById: 'u-9',
      });
      await service.setCallStatus(staff, 'x', { status: 'CONTACTED' });
      expect(changeCreate).toHaveBeenCalledTimes(1);
      expect(pickCreate).not.toHaveBeenCalled();
    });

    it('the same status again writes no pick row', async () => {
      const { service, pickCreate } = callSetup({ callStatus: 'CONTACTED' });
      await service.setCallStatus(staff, 'x', { status: 'CONTACTED' });
      expect(pickCreate).not.toHaveBeenCalled();
    });
  });

  describe('pick', () => {
    it('picks an application nobody picked for the caller', async () => {
      const { service, update } = callSetup();
      await service.pick(staff, 'x');
      expect(update.mock.calls[0]?.[0].where).toEqual({ id: 'x' });
      expect(update.mock.calls[0]?.[0].data.pickedById).toBe('u-1');
      expect(update.mock.calls[0]?.[0].data.pickedAt).toBeInstanceOf(Date);
    });

    it('T-2481: a pick writes one pick log row for the caller, in the same transaction', async () => {
      const { service, pickCreate } = callSetup();
      await service.pick(staff, 'x');
      expect(pickCreate).toHaveBeenCalledTimes(1);
      expect(pickCreate).toHaveBeenCalledWith({
        data: { applicationId: 'x', pickedById: 'u-1' },
      });
    });

    it('picking one you already picked changes nothing and logs no pick', async () => {
      const { service, update, pickCreate } = callSetup({
        pickedBy: { id: 'u-1', name: 'Deepa' },
      });
      await service.pick(staff, 'x');
      expect(update).not.toHaveBeenCalled();
      expect(pickCreate).not.toHaveBeenCalled();
    });

    it('one somebody else picked is 409 with their name and logs no pick', async () => {
      const { service, update, pickCreate } = callSetup({
        pickedBy: { id: 'u-9', name: 'Deepa K' },
      });
      await expect(service.pick(staff, 'x')).rejects.toThrow(
        new ConflictException(alreadyPickedMessage('Deepa K')),
      );
      expect(update).not.toHaveBeenCalled();
      expect(pickCreate).not.toHaveBeenCalled();
    });

    it('is a 404 out of scope and for Accounts', async () => {
      const out = callSetup({}, { inScope: false });
      await expect(out.service.pick(staff, 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(out.update).not.toHaveBeenCalled();
      expect(out.pickCreate).not.toHaveBeenCalled();
      const accounts = callSetup();
      await expect(
        accounts.service.pick(as('ACCOUNTS'), 'x'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('callLog', () => {
    it('reads the calls of one application in scope, newest first, one page', async () => {
      const { service, logFindMany } = callSetup();
      await service.callLog(staff, 'x', { page: 3, pageSize: 10 } as never);
      expect(logFindMany.mock.calls[0]?.[0]).toMatchObject({
        where: { applicationId: 'x' },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      });
    });

    it('maps who, when, from and to', async () => {
      const { service, prisma } = callSetup();
      prisma.$transaction.mockResolvedValueOnce([
        [
          {
            id: 'l-2',
            fromStatus: 'CONTACTED',
            toStatus: 'INTERESTED',
            note: 'Wants Pune',
            createdAt: new Date('2026-11-16T10:00:00Z'),
            changedBy: { id: 'u-1', name: 'Deepa' },
          },
          {
            id: 'l-1',
            fromStatus: null,
            toStatus: 'CONTACTED',
            note: null,
            createdAt: new Date('2026-11-15T10:00:00Z'),
            changedBy: { id: 'u-1', name: 'Deepa' },
          },
        ],
        2,
      ]);
      await expect(
        service.callLog(staff, 'x', { page: 1, pageSize: 20 } as never),
      ).resolves.toEqual({
        items: [
          {
            id: 'l-2',
            fromStatus: 'CONTACTED',
            toStatus: 'INTERESTED',
            note: 'Wants Pune',
            createdAt: '2026-11-16T10:00:00.000Z',
            changedBy: { id: 'u-1', name: 'Deepa' },
          },
          {
            id: 'l-1',
            fromStatus: null,
            toStatus: 'CONTACTED',
            note: null,
            createdAt: '2026-11-15T10:00:00.000Z',
            changedBy: { id: 'u-1', name: 'Deepa' },
          },
        ],
        total: 2,
        page: 1,
        pageSize: 20,
      });
    });

    it('an empty log is an empty page', async () => {
      const { service } = callSetup();
      await expect(
        service.callLog(staff, 'x', { page: 1, pageSize: 20 } as never),
      ).resolves.toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    });

    it('is a 404 out of scope and reads no log', async () => {
      const { service, logFindMany } = callSetup({}, { inScope: false });
      await expect(
        service.callLog(staff, 'x', { page: 1, pageSize: 20 } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(logFindMany).not.toHaveBeenCalled();
    });
  });

  describe('the row', () => {
    it('Aligned for is the job applied for and its client while Interested, and the job carries no client object', async () => {
      const { service } = callSetup(
        { pickedBy: { id: 'u-1', name: 'D' } },
        { row: { ...baseRow, callStatus: 'INTERESTED' } },
      );
      const res = await service.pick(staff, 'x');
      expect(res.alignedFor).toEqual({
        requirement: { id: 'r-1', code: 4, title: 'Telecaller' },
        client: { id: 'c-1', name: 'Acme' },
      });
      expect(res.requirement).toEqual({
        id: 'r-1',
        code: 4,
        title: 'Telecaller',
      });
      expect(res.pickedAt).toBe('2026-11-15T00:00:00.000Z');
    });

    it.each([null, 'NOT_CONNECTED', 'CONTACTED', 'NOT_INTERESTED'])(
      'T-2510: nothing is aligned before a submission while the call status is %s',
      async (callStatus) => {
        const { service } = callSetup(
          { pickedBy: { id: 'u-1', name: 'D' } },
          { row: { ...baseRow, callStatus } },
        );
        expect((await service.pick(staff, 'x')).alignedFor).toBeNull();
      },
    );

    describe('T-2510 the job the candidate was last put on', () => {
      const later = {
        candidateId: 'c-1',
        createdAt: new Date('2026-11-20T00:00:00Z'),
        requirement: {
          id: 'r-3',
          code: 12,
          title: 'Teller',
          client: { id: 'c-3', name: 'Deepa Bank' },
        },
      };
      const stored = {
        id: 'r-2',
        code: 9,
        title: 'Accountant',
        client: { id: 'c-2', name: 'Globex' },
      };
      const linked = (over: object = {}) => ({
        ...baseRow,
        candidate: { id: 'c-1', code: 7 },
        ...over,
      });
      const listed = async (rows: object[], found: object[]) => {
        const findMany = vi.fn().mockResolvedValue(found);
        const service = build({
          jobApplication: { findMany: vi.fn(), count: vi.fn() },
          submission: { findMany },
          $transaction: vi.fn().mockResolvedValue([rows, rows.length]),
        });
        const page = await service.list(staff, {
          page: 1,
          pageSize: 20,
        } as never);
        return { items: page.items, findMany };
      };

      it('shows it over the stored job, whatever the call status', async () => {
        const { items } = await listed(
          [linked({ callStatus: null, alignedRequirement: stored })],
          [later],
        );
        expect(items[0]?.alignedFor).toEqual({
          requirement: { id: 'r-3', code: 12, title: 'Teller' },
          client: { id: 'c-3', name: 'Deepa Bank' },
        });
      });

      it('falls back to the stored job when no live submission is left', async () => {
        const { items } = await listed(
          [linked({ alignedRequirement: stored })],
          [],
        );
        expect(items[0]?.alignedFor?.client.name).toBe('Globex');
      });

      it('a submission older than the application is not its alignment', async () => {
        const { items } = await listed(
          [linked()],
          [{ ...later, createdAt: new Date('2026-11-01T00:00:00Z') }],
        );
        expect(items[0]?.alignedFor).toBeNull();
      });

      it('reads once for the whole page', async () => {
        const { items, findMany } = await listed(
          [linked(), linked({ id: 'y' }), baseRow],
          [later],
        );
        expect(findMany).toHaveBeenCalledTimes(1);
        expect(items.map((i) => i.alignedFor?.client.name)).toEqual([
          'Deepa Bank',
          'Deepa Bank',
          undefined,
        ]);
      });
    });

    it('Aligned for is the job put forward to when it is another one', async () => {
      const { service } = callSetup(
        { pickedBy: { id: 'u-1', name: 'D' } },
        {
          row: {
            ...baseRow,
            alignedRequirement: {
              id: 'r-2',
              code: 9,
              title: 'Accountant',
              client: { id: 'c-2', name: 'Globex' },
            },
          },
        },
      );
      const res = await service.pick(staff, 'x');
      expect(res.alignedFor).toEqual({
        requirement: { id: 'r-2', code: 9, title: 'Accountant' },
        client: { id: 'c-2', name: 'Globex' },
      });
      expect(res.requirement.id).toBe('r-1');
    });

    it('a never-called, unpicked application reads null status, who and when', async () => {
      const { service } = callSetup(
        { pickedBy: { id: 'u-1', name: 'D' } },
        {
          row: {
            ...baseRow,
            callStatus: null,
            callStatusAt: null,
            callStatusBy: null,
            pickedAt: null,
            pickedBy: null,
          },
        },
      );
      const res = await service.pick(staff, 'x');
      expect(res.callStatus).toBeNull();
      expect(res.callStatusAt).toBeNull();
      expect(res.callStatusBy).toBeNull();
      expect(res.pickedAt).toBeNull();
      expect(res.pickedBy).toBeNull();
    });

    it('a stored outcome outside the four reads as not called', async () => {
      const { service } = callSetup(
        { pickedBy: { id: 'u-1', name: 'D' } },
        { row: { ...baseRow, callStatus: 'DO_NOT_CONTACT' } },
      );
      const res = await service.pick(staff, 'x');
      expect(res.callStatus).toBeNull();
    });
  });

  describe('list filter', () => {
    it.each(['NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'])(
      'callStatus=%s keeps that latest status',
      async (status) => {
        const { service, query, filters } = listSetup();
        await service.list(staff, query({ callStatus: status }) as never);
        expect(filters()).toContainEqual({ callStatus: status });
      },
    );

    it('callStatus=none keeps the never-called applications', async () => {
      const { service, query, filters } = listSetup();
      await service.list(staff, query({ callStatus: 'none' }) as never);
      expect(filters()).toContainEqual({ callStatus: null });
    });

    it('no call status filter when none is asked, and the scope stays first', async () => {
      const { service, query, filters } = listSetup();
      await service.list(staff, query({}) as never);
      expect(JSON.stringify(filters())).not.toContain('callStatus');
      expect(filters()[0]).toEqual({ requirement: requirementScope(staff) });
    });
  });
});

describe('custom fields on the public form (T-2511, D-22511)', () => {
  const PRODUCT = {
    id: 'product',
    label: 'Product',
    type: 'SELECT',
    options: ['Home loans', 'Cards'],
  };
  const asked = {
    agencyId: 'a-1',
    entity: 'CANDIDATE',
    archivedAt: null,
    askOnApplicationForms: true,
  };

  it('the page returns only the switched-on fields of the job’s agency', async () => {
    const { service, requirementFindFirst, customField } = setup(0);
    requirementFindFirst.mockResolvedValue({
      title: 'Telecaller',
      showClientName: false,
      client: {
        name: 'Deepa Traders',
        agencyId: 'a-1',
        agency: { name: 'Deepa Staffing' },
      },
    });
    customField.findMany.mockResolvedValue([PRODUCT]);
    const page = await service.publicJob('t');
    expect(page.customFields).toEqual([PRODUCT]);
    expect(customField.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: asked,
      select: { id: true, label: true, type: true, options: true },
    });
    // The agency id is read, never sent.
    expect(JSON.stringify(page)).not.toContain('a-1');
  });

  it('stores the answers with the form, blanks left out', async () => {
    const { service, create, customField } = setup(0);
    customField.findMany.mockResolvedValue([PRODUCT]);
    await service.apply('t', { ...dto, customFields: { product: 'Cards' } });
    expect(customField.findMany.mock.calls[0]?.[0].where).toEqual(asked);
    expect(create.mock.calls[0]?.[0].data.customFields).toEqual({
      product: 'Cards',
    });
    await service.apply('t', { ...dto, customFields: { product: null } });
    expect(create.mock.calls[1]?.[0].data).not.toHaveProperty('customFields');
    await service.apply('t', dto);
    expect(create.mock.calls[2]?.[0].data).not.toHaveProperty('customFields');
  });

  it('an answer to a field not asked, or a wrong one, is a 400 before the resume or the form is written', async () => {
    const files = { newKey: vi.fn(), write: vi.fn(), remove: vi.fn() };
    const { service, create, customField } = setup(0, true, { storage: files });
    customField.findMany.mockResolvedValue([PRODUCT]);
    const file = {
      size: 5,
      buffer: Buffer.from('%PDF-'),
      originalname: 'a.pdf',
    };
    const refused: Record<string, string>[] = [
      { rating: 'A' },
      { product: 'Gold' },
    ];
    for (const customFields of refused) {
      await expect(
        service.apply('t', { ...dto, customFields }, file as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(files.write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('custom values on the staff list (T-2511, D-22511)', () => {
  const application = (id: string, over: object = {}) => ({
    id,
    code: 1,
    callStatus: null,
    resumeFileName: null,
    resumeSizeBytes: null,
    alignedRequirement: null,
    requirement: { id: 'r-1', code: 1, title: 'Telecaller', client: {} },
    createdAt: new Date('2026-11-17T00:00:00Z'),
    candidate: null,
    customFields: null,
    ...over,
  });

  function custom(rows: object[], candidates: object[], hidden: string[] = []) {
    const candidate = { findMany: vi.fn().mockResolvedValue(candidates) };
    const customField = {
      findMany: vi.fn().mockResolvedValue(hidden.map((id) => ({ id }))),
    };
    const service = build({
      candidate,
      customField,
      submission: { findMany: vi.fn().mockResolvedValue([]) },
      jobApplication: { findMany: vi.fn(), count: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([rows, rows.length]),
    });
    return { service, candidate, customField };
  }
  const page = { page: 1, pageSize: 25 } as never;

  it('shows the own answers before conversion, the candidate’s after it, and the own ones when the candidate is out of scope', async () => {
    const own = { product: 'Home loans' };
    const { service, candidate } = custom(
      [
        application('new', { customFields: own }),
        application('mine', {
          customFields: own,
          candidate: { id: 'c-1', code: 1 },
        }),
        application('theirs', {
          customFields: own,
          candidate: { id: 'c-2', code: 2 },
        }),
        application('none'),
      ],
      [{ id: 'c-1', customFields: { product: 'Cards', city: 'Pune' } }],
    );
    const { items } = await service.list(staff, page);
    expect(items.map((i) => fullRow(i).customFields)).toEqual([
      own,
      { product: 'Cards', city: 'Pune' },
      own,
      {},
    ]);
    expect(candidate.findMany).toHaveBeenCalledTimes(1);
    expect(candidate.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['c-1', 'c-2'] } }, candidateScope(staff)] },
      select: { id: true, customFields: true },
      take: 2,
    });
  });

  it('a candidate whose value was cleared shows none, not the old answer', async () => {
    const { service } = custom(
      [
        application('x', {
          customFields: { product: 'Cards' },
          candidate: { id: 'c-1', code: 1 },
        }),
      ],
      [{ id: 'c-1', customFields: {} }],
    );
    const { items } = await service.list(staff, page);
    expect(fullRow(items[0]).customFields).toEqual({});
  });

  it('leaves out the fields hidden from the role', async () => {
    const { service, customField } = custom(
      [application('x', { customFields: { product: 'Cards', pay: 'High' } })],
      [],
      ['pay'],
    );
    const { items } = await service.list(staff, page);
    expect(fullRow(items[0]).customFields).toEqual({ product: 'Cards' });
    expect(customField.findMany.mock.calls[0]?.[0].where).toEqual({
      agencyId: 'a-1',
      entity: 'CANDIDATE',
      hiddenFromRoles: { has: 'MANAGER' },
    });
  });

  it('reads no candidate and no field when nothing needs it', async () => {
    const { service, candidate, customField } = custom([application('x')], []);
    await service.list(staff, page);
    expect(candidate.findMany).not.toHaveBeenCalled();
    expect(customField.findMany).not.toHaveBeenCalled();
  });
});

describe("T-2517 everyone's applications (D-22517)", () => {
  const as = (role: string) => ({ ...(staff as object), role }) as never;
  const telecaller = {
    id: 'r-1',
    code: 4,
    title: 'Telecaller',
    client: { id: 'cl-1', name: 'Deepa Traders' },
  };
  /** A stored row with everything filled in, as a careless select would return it. */
  const stored = (id: string, over: object = {}) => ({
    id,
    code: 1,
    name: 'Deepa',
    phone: '9876543210',
    email: 'deepa@example.test',
    skills: 'tally',
    note: 'call after six',
    source: 'whatsapp',
    utmMedium: null,
    utmCampaign: null,
    viewedAt: null,
    viewedBy: null,
    experienceYears: 2,
    location: 'Pune',
    customFields: { p: 'Cards' },
    remark: 'good',
    remarkedAt: null,
    remarkedBy: null,
    resumeFileName: 'cv.pdf',
    resumeSizeBytes: 10,
    convertedAt: null,
    convertedBy: null,
    candidate: null,
    createdAt: new Date('2026-11-14T00:00:00Z'),
    callStatus: 'CONTACTED',
    callStatusAt: new Date('2026-11-15T00:00:00Z'),
    callStatusBy: { id: 'u-9', name: 'Deepa Caller' },
    pickedAt: new Date('2026-11-15T00:00:00Z'),
    pickedBy: { id: 'u-9', name: 'Deepa Caller' },
    requirement: telecaller,
    alignedRequirement: null,
    ...over,
  });

  /** `page` is what the first read finds; `inScope` the ids the scoped second read returns, in no useful order. */
  function everyoneSetup(
    page: object[] = [],
    inScope: string[] = [],
    alignments: object[] = [],
    total = page.length,
  ) {
    const findMany = vi.fn((args: { take?: number; skip?: number }) =>
      Promise.resolve(
        args.skip === undefined
          ? page
              .filter((r) => inScope.includes((r as { id: string }).id))
              .toReversed()
          : page,
      ),
    );
    const count = vi.fn().mockResolvedValue(total);
    const submissions = vi.fn().mockResolvedValue(alignments);
    const $transaction = vi.fn((ops: Promise<unknown>[]) => Promise.all(ops));
    const service = build({
      jobApplication: { findMany, count },
      submission: { findMany: submissions },
      $transaction,
    });
    const list = (extra: object = {}, caller = staff) =>
      service.list(caller, {
        page: 1,
        pageSize: 20,
        everyone: true,
        ...extra,
      } as never);
    const call = (i: number) =>
      findMany.mock.calls[i]?.[0] as unknown as {
        where: { AND?: object[]; OR?: { AND: object[] }[] };
        select: Record<string, unknown>;
        take: number;
        skip?: number;
        orderBy: object[];
      };
    return { list, findMany, count, submissions, call, $transaction };
  }
  const READERS = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'];

  it.each(READERS)(
    '%s without the switch reads the own scope only, as before',
    async (role) => {
      for (const everyone of [undefined, false]) {
        const { list, call, findMany } = everyoneSetup([stored('a')]);
        const res = await list({ everyone }, as(role));
        expect(call(0).where).toEqual({
          AND: [{ requirement: requirementScope(as(role)) }],
        });
        expect(findMany).toHaveBeenCalledTimes(1);
        expect(res.items[0]).toMatchObject({
          limited: false,
          phone: '9876543210',
        });
      }
    },
  );

  it.each(READERS)(
    '%s with the switch gets own rows in full and the rest of the agency limited, in the list order',
    async (role) => {
      const { list, call, count } = everyoneSetup(
        [stored('a'), stored('b'), stored('c')],
        ['a', 'c'],
        [],
        41,
      );
      const res = await list({ page: 2, pageSize: 3 }, as(role));
      expect(call(0)).toMatchObject({
        skip: 3,
        take: 3,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
      expect(call(0).where).toEqual({
        OR: [
          { AND: [{ requirement: requirementScope(as(role)) }] },
          {
            AND: [
              { requirement: { client: { agencyId: 'a-1' } } },
              { NOT: { phone: { startsWith: 'erased-' } } },
            ],
          },
        ],
      });
      expect(count).toHaveBeenCalledWith({ where: call(0).where });
      expect(call(1).where).toEqual({
        AND: [
          { id: { in: ['a', 'b', 'c'] } },
          { requirement: requirementScope(as(role)) },
        ],
      });
      expect(call(1).take).toBe(3);
      expect(res.items.map((i) => [i.id, i.limited])).toEqual([
        ['a', false],
        ['b', true],
        ['c', false],
      ]);
      expect(res).toMatchObject({ total: 41, page: 2, pageSize: 3 });
      expect(res.items[0]).toMatchObject({ phone: '9876543210' });
    },
  );

  it('ACCOUNTS with the switch gets nothing, without a read', async () => {
    const { list, findMany, $transaction } = everyoneSetup([stored('a')]);
    await expect(list({}, as('ACCOUNTS'))).resolves.toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    expect(findMany).not.toHaveBeenCalled();
    expect($transaction).not.toHaveBeenCalled();
  });

  it('an empty page needs no second read and keeps the real total', async () => {
    const { list, findMany } = everyoneSetup([], [], [], 7);
    expect(await list({ page: 9 })).toEqual({
      items: [],
      total: 7,
      page: 9,
      pageSize: 20,
    });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('a limited row has exactly the allowed keys', async () => {
    const { list } = everyoneSetup([stored('a')]);
    expect((await list()).items).toEqual([
      {
        id: 'a',
        limited: true,
        name: 'Deepa',
        requirement: { id: 'r-1', code: 4, title: 'Telecaller' },
        callStatus: 'CONTACTED',
        pickedBy: { id: 'u-9', name: 'Deepa Caller' },
        alignedFor: null,
      },
    ]);
  });

  it('the read that covers rows outside the scope selects no hidden column', async () => {
    const { list, call } = everyoneSetup([stored('a')]);
    await list();
    expect(Object.keys(call(0).select).sort()).toEqual([
      'alignedRequirement',
      'callStatus',
      'candidate',
      'createdAt',
      'id',
      'name',
      'pickedBy',
      'requirement',
    ]);
    expect(call(0).select.candidate).toEqual({ select: { id: true } });
  });

  describe('the search and the filters', () => {
    const branches = async (extra: object) => {
      const { list, call } = everyoneSetup();
      await list(extra);
      const { where } = call(0);
      return { own: where.OR?.[0], others: where.OR?.[1], where };
    };

    it('text matches the phone in the own scope only; name and job title match both', async () => {
      const { own, others } = await branches({ q: '98765' });
      expect(own?.AND).toContainEqual({
        OR: [
          { name: { contains: '98765', mode: 'insensitive' } },
          { phone: { contains: '98765' } },
          {
            requirement: { title: { contains: '98765', mode: 'insensitive' } },
          },
        ],
      });
      expect(others?.AND.at(-1)).toEqual({
        OR: [
          { name: { contains: '98765', mode: 'insensitive' } },
          {
            requirement: { title: { contains: '98765', mode: 'insensitive' } },
          },
        ],
      });
      const text = JSON.stringify(others?.AND.slice(2));
      expect(text).not.toMatch(/phone|email/);
    });

    it.each([
      ['source', { source: 'whatsapp' }],
      ['skill', { skill: 'tally' }],
      ['experience from 0', { experienceMin: 0 }],
      ['experience to', { experienceMax: 3 }],
      ['from day', { createdFrom: '2026-11-01' }],
      ['to day', { createdTo: '2026-11-30' }],
      ['not opened yet', { unviewed: true }],
      ['a filter added later', { somethingNew: 'x' }],
    ])('%s leaves the limited rows out', async (_name, extra) => {
      const { where } = await branches(extra);
      expect(where.OR).toBeUndefined();
      expect(where.AND?.[0]).toEqual({ requirement: requirementScope(staff) });
    });

    it('empty and switched-off filters keep them', async () => {
      const { others } = await branches({
        source: '',
        skill: '',
        q: '',
        unviewed: false,
        createdFrom: undefined,
      });
      expect(others?.AND).toHaveLength(2);
    });

    it.each([
      ['INTERESTED', 'INTERESTED'],
      ['none', null],
    ])(
      'the job and call status %s narrow both parts',
      async (callStatus, value) => {
        const { own, others } = await branches({
          requirementId: 'r-9',
          callStatus,
        });
        for (const part of [own, others]) {
          expect(part?.AND).toContainEqual({ requirementId: 'r-9' });
          expect(part?.AND).toContainEqual({ callStatus: value });
        }
      },
    );
  });

  describe('Aligned for and call status on a limited row', () => {
    const bank = {
      id: 'r-3',
      code: 12,
      title: 'Teller',
      client: { id: 'cl-3', name: 'Deepa Bank' },
    };
    const onlyRow = async (over: object, alignments: object[] = []) => {
      const { list, submissions } = everyoneSetup(
        [stored('a', over)],
        [],
        alignments,
      );
      const [row] = (await list()).items;
      return { row, submissions };
    };

    it("follows the candidate's newest live submission in the agency, without sending the candidate", async () => {
      const { row, submissions } = await onlyRow({ candidate: { id: 'c-1' } }, [
        {
          candidateId: 'c-1',
          createdAt: new Date('2026-11-20T00:00:00Z'),
          requirement: bank,
        },
      ]);
      expect(row?.alignedFor).toEqual({
        requirement: { id: 'r-3', code: 12, title: 'Teller' },
        client: { id: 'cl-3', name: 'Deepa Bank' },
      });
      expect(row).not.toHaveProperty('candidate');
      expect(JSON.stringify(submissions.mock.calls[0]?.[0])).toContain(
        '"agencyId":"a-1"',
      );
    });

    it('falls back to the stored job, then to the job applied for while Interested', async () => {
      const kept = await onlyRow({ alignedRequirement: bank });
      expect(kept.row?.alignedFor?.client.name).toBe('Deepa Bank');
      const interested = await onlyRow({ callStatus: 'INTERESTED' });
      expect(interested.row?.alignedFor?.client.name).toBe('Deepa Traders');
      expect(interested.submissions).not.toHaveBeenCalled();
    });

    it('a never-called, unpicked one reads null for all three', async () => {
      const { row } = await onlyRow({ callStatus: null, pickedBy: null });
      expect(row).toMatchObject({
        callStatus: null,
        pickedBy: null,
        alignedFor: null,
      });
    });

    it('a stored outcome outside the four reads as not called', async () => {
      const { row } = await onlyRow({ callStatus: 'DO_NOT_CONTACT' });
      expect(row?.callStatus).toBeNull();
    });
  });

  it('source counts stay in the own scope even when the switch is passed', async () => {
    const groupBy = vi.fn();
    const count = vi.fn();
    const service = build({
      jobApplication: { groupBy, count },
      $transaction: vi.fn().mockResolvedValue([[], 0]),
    });
    await service.sourceCounts(staff, { everyone: true } as never);
    const where = { AND: [{ requirement: requirementScope(staff) }] };
    expect(groupBy.mock.calls[0]?.[0].where).toEqual(where);
    expect(count).toHaveBeenCalledWith({ where });
  });
});
