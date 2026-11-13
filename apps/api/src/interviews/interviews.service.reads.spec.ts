import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { interviewScope, interviewWriteScope } from '../common/data-scope.js';
import { interviewOutcomeWhere } from '../common/interview-outcome.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InterviewsService, timeFilter } from './interviews.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };
/** 13 Nov 2026 India, 11:30. */
const NOW = new Date('2026-11-13T06:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function build() {
  const prisma = {
    interview: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
    },
    interviewChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as Promise<unknown>[])),
  };
  return { svc: new InterviewsService(prisma as unknown as PrismaService), prisma };
}

const q = { page: 1, pageSize: 20 };

describe('timeFilter with a window', () => {
  it('keeps the tighter of the day window and the from and to dates', () => {
    const now = new Date('2026-10-10T19:00:00Z');
    const { where } = timeFilter({ when: 'UPCOMING', from: '2026-10-09', to: '2026-10-20' }, now);
    // upcoming starts at now, later than the from day, so now wins; the to day ends the window
    expect(where).toEqual({ gte: now, lt: new Date('2026-10-20T18:30:00Z') });
    const past = timeFilter({ when: 'PAST', from: '2026-10-01', to: '2026-12-01' }, now);
    expect(past.where).toEqual({ gte: new Date('2026-09-30T18:30:00Z'), lt: now });
  });

  it('uses the from day when it is later than now, and the to day when it is earlier', () => {
    const now = new Date('2026-10-10T19:00:00Z');
    expect(timeFilter({ when: 'UPCOMING', from: '2026-10-15' }, now).where?.gte).toEqual(new Date('2026-10-14T18:30:00Z'));
    expect(timeFilter({ when: 'PAST', to: '2026-10-01' }, now).where?.lt).toEqual(new Date('2026-10-01T18:30:00Z') > now ? now : new Date('2026-10-01T18:30:00Z'));
  });

  it('has no filter and newest first when nothing is asked', () => {
    expect(timeFilter({}, NOW)).toEqual({ where: undefined, order: 'desc' });
  });
});

describe('InterviewsService.list', () => {
  it('reads active interviews in scope with no time filter, newest first', async () => {
    const { svc, prisma } = build();
    await svc.list(recruiter, q as never);
    const args = prisma.interview.findMany.mock.calls[0]![0] as { where: { AND: unknown[] }; orderBy: unknown };
    expect(args.where.AND).toHaveLength(2);
    expect(args.where.AND[0]).toEqual(interviewScope(recruiter));
    expect(args.orderBy).toEqual([{ scheduledAt: 'desc' }, { id: 'asc' }]);
  });

  it('adds the time window, status, outcome, submission, candidate and search filters', async () => {
    const { svc, prisma } = build();
    await svc.list(recruiter, {
      ...q,
      when: 'UPCOMING',
      status: 'SCHEDULED',
      outcome: 'SELECTED',
      submissionId: 's1',
      candidateId: 'c1',
      q: 'meera',
    } as never);
    const args = prisma.interview.findMany.mock.calls[0]![0] as { where: { AND: unknown[] }; orderBy: unknown };
    const and = args.where.AND;
    expect(and).toContainEqual({ scheduledAt: { gte: NOW } });
    expect(and).toContainEqual({ status: 'SCHEDULED' });
    expect(and).toContainEqual(interviewOutcomeWhere('SELECTED'));
    expect(and).toContainEqual({ submissionId: 's1' });
    expect(and).toContainEqual({ submission: { candidateId: 'c1' } });
    expect(args.orderBy).toEqual([{ scheduledAt: 'asc' }, { id: 'asc' }]);
    expect(prisma.interview.count).toHaveBeenCalledWith({ where: args.where });
  });

  it('maps rows with ISO times', async () => {
    const { svc, prisma } = build();
    prisma.interview.findMany.mockResolvedValue([
      { id: 'i1', round: 1, status: 'SCHEDULED', scheduledAt: new Date('2026-11-14T05:00:00Z'), createdAt: new Date('2026-11-01T00:00:00Z') },
    ]);
    prisma.interview.count.mockResolvedValue(1);
    const page = await svc.list(recruiter, q as never);
    expect(page.items[0]).toMatchObject({ scheduledAt: '2026-11-14T05:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z' });
    expect(page.total).toBe(1);
  });
});

describe('InterviewsService.changes and visibility', () => {
  it('answers 404 for an interview outside the scope, reading in the read scope', async () => {
    const { svc, prisma } = build();
    prisma.interview.findFirst.mockResolvedValue(null);
    await expect(svc.changes(recruiter, 'i1', q as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.interview.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'i1' }, interviewScope(recruiter), expect.anything()] } }),
    );
    expect(interviewWriteScope(recruiter)).toBeDefined();
  });

  it('lists the log newest first with ISO times, a null from-time for the first row', async () => {
    const { svc, prisma } = build();
    prisma.interview.findFirst.mockResolvedValue({ id: 'i1' });
    prisma.interviewChange.findMany.mockResolvedValue([
      {
        id: 'c2',
        fromScheduledAt: new Date('2026-11-14T05:00:00Z'),
        toScheduledAt: new Date('2026-11-15T05:00:00Z'),
        fromStatus: 'SCHEDULED',
        toStatus: 'SCHEDULED',
        note: null,
        changedBy: { id: 'rec1', name: 'Deepa' },
        createdAt: new Date('2026-11-13T05:00:00Z'),
      },
      {
        id: 'c1',
        fromScheduledAt: null,
        toScheduledAt: new Date('2026-11-14T05:00:00Z'),
        fromStatus: null,
        toStatus: 'SCHEDULED',
        note: 'first',
        changedBy: { id: 'rec1', name: 'Deepa' },
        createdAt: new Date('2026-11-12T05:00:00Z'),
      },
    ]);
    prisma.interviewChange.count.mockResolvedValue(2);
    const page = await svc.changes(recruiter, 'i1', { page: 2, pageSize: 5 } as never);
    expect(prisma.interviewChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { interviewId: 'i1' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: 5, take: 5 }),
    );
    expect(page.items.map((i) => [i.fromScheduledAt, i.toScheduledAt])).toEqual([
      ['2026-11-14T05:00:00.000Z', '2026-11-15T05:00:00.000Z'],
      [null, '2026-11-14T05:00:00.000Z'],
    ]);
    expect(page).toMatchObject({ total: 2, page: 2, pageSize: 5 });
  });
});
