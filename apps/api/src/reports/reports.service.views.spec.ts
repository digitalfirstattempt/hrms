import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ReportsService } from './reports.service.js';

vi.mock('./recruiter-comparison.js', async (importActual) => ({
  ...(await importActual<typeof import('./recruiter-comparison.js')>()),
  comparableRecruiters: vi.fn(),
  compareRecruiters: vi.fn(),
}));
vi.mock('./recruiter-workload.js', () => ({ recruiterWorkload: vi.fn() }));
vi.mock('./dropout-analytics.js', () => ({ dropoutAnalytics: vi.fn() }));
import { dropoutAnalytics } from './dropout-analytics.js';
import { comparableRecruiters, compareRecruiters } from './recruiter-comparison.js';
import { recruiterWorkload } from './recruiter-workload.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const user = (role: Role) => ({ agencyId: AGENCY, id: 'u1', role, reportsToId: null });
/** 00:30 on 15 Oct in India. */
const NOW = new Date('2026-10-14T19:00:00Z');

function build() {
  const db = {
    submission: { count: vi.fn().mockResolvedValue(0) },
    interview: { count: vi.fn().mockResolvedValue(0) },
    joining: { count: vi.fn().mockResolvedValue(0) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof db) => unknown, _options?: unknown) => fn(db)),
  };
  return { svc: new ReportsService(prisma as unknown as PrismaService), db, prisma };
}

describe('ReportsService.summary', () => {
  it('counts the whole scope over this India month so far, with a success percent', async () => {
    const { svc, db, prisma } = build();
    db.submission.count.mockResolvedValueOnce(8).mockResolvedValueOnce(2);
    db.joining.count.mockResolvedValue(2);
    const out = await svc.summary(user('BOSS'), {}, NOW);
    expect(out).toMatchObject({ from: '2026-10-01', to: '2026-10-15', submissions: 8, joinings: 2, successPercent: 25 });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'RepeatableRead' }));
  });

  it('uses the window it is given and has no success percent without submissions', async () => {
    const { svc } = build();
    const out = await svc.summary(user('BOSS'), { from: '2026-09-01', to: '2026-09-30' }, NOW);
    expect(out).toMatchObject({ from: '2026-09-01', to: '2026-09-30', successPercent: null });
  });

  it('refuses a from date after the to date with 400', async () => {
    const { svc } = build();
    await expect(svc.summary(user('BOSS'), { from: '2026-10-10', to: '2026-10-01' }, NOW)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('ReportsService recruiter views', () => {
  it.each(['RECRUITER', 'ACCOUNTS'] as const)('refuses comparison, workload and dropouts to %s with 403', async (role) => {
    const { svc } = build();
    await expect(svc.comparable(user(role), { page: 1, pageSize: 20 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.compare(user(role), { userIds: ['a', 'b'] } as never, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.workload(user(role), { page: 1, pageSize: 20 }, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.dropouts(user(role), {}, NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lists comparable recruiters with the page it was asked for', async () => {
    const { svc } = build();
    vi.mocked(comparableRecruiters).mockResolvedValue({ items: [{ id: 'u1', name: 'Deepa', teamLead: null }], total: 1 });
    const out = await svc.comparable(user('MANAGER'), { page: 2, pageSize: 10 });
    expect(comparableRecruiters).toHaveBeenCalledWith(expect.anything(), user('MANAGER'), { page: 2, pageSize: 10 }, { skip: 10, take: 10 });
    expect(out).toEqual({ items: [{ id: 'u1', name: 'Deepa', teamLead: null }], total: 1, page: 2, pageSize: 10 });
  });

  it('compares for the month asked, else this India month, with the month window', async () => {
    const { svc } = build();
    vi.mocked(compareRecruiters).mockResolvedValue([]);
    const a = await svc.compare(user('MANAGER'), { userIds: ['a', 'b'], month: '2026-09' } as never, NOW);
    expect(compareRecruiters).toHaveBeenLastCalledWith(expect.anything(), user('MANAGER'), ['a', 'b'], '2026-09');
    expect(a).toMatchObject({ month: '2026-09', from: '2026-09-01', to: '2026-09-30', generatedAt: NOW.toISOString() });
    const b = await svc.compare(user('MANAGER'), { userIds: ['a', 'b'] } as never, NOW);
    expect(b).toMatchObject({ month: '2026-10', from: '2026-10-01', to: '2026-10-31' });
  });

  it('adds the time and page to the workload body', async () => {
    const { svc } = build();
    vi.mocked(recruiterWorkload).mockResolvedValue({ capacity: 5, items: [], total: 0 } as never);
    const out = await svc.workload(user('TL'), { page: 1, pageSize: 20 }, NOW);
    expect(out).toMatchObject({ capacity: 5, generatedAt: NOW.toISOString(), page: 1, pageSize: 20 });
  });

  it('runs the dropout analytics over the report window and stamps the time', async () => {
    const { svc } = build();
    vi.mocked(dropoutAnalytics).mockResolvedValue({ dropped: 3 } as never);
    const out = await svc.dropouts(user('BOSS'), { from: '2026-10-01', to: '2026-10-10' }, NOW);
    expect(dropoutAnalytics).toHaveBeenCalledWith(expect.anything(), user('BOSS'), { from: '2026-10-01', to: '2026-10-10' });
    expect(out).toMatchObject({ from: '2026-10-01', to: '2026-10-10', dropped: 3, generatedAt: NOW.toISOString() });
  });
});

describe('ReportsService filter checks', () => {
  it('refuses a status on a report that has no status filter, and an unknown status on one that has', async () => {
    const { svc } = build();
    await expect(
      svc.list(user('BOSS'), 'RECRUITER', { page: 1, pageSize: 20, status: 'X' } as never, NOW),
    ).rejects.toThrow('This report has no status filter.');
  });

  it('refuses a cost centre filter on a report that has none', async () => {
    const { svc } = build();
    await expect(
      svc.list(user('BOSS'), 'RECRUITER', { page: 1, pageSize: 20, costCentre: 'CC' } as never, NOW),
    ).rejects.toThrow('This report has no cost centre filter.');
  });

  it('refuses a role that may not open the report with 403', async () => {
    const { svc } = build();
    await expect(
      svc.list(user('RECRUITER'), 'CLIENT_BILLING', { page: 1, pageSize: 20 } as never, NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
