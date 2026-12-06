import { ConflictException } from '@nestjs/common';
import { VENDOR_CAP_CLOSED_STAGES } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  SEAT_CAP_REACHED,
  assertWithinSeatCap,
  assertWithinVendorCaps,
  openOfSeat,
  vendorCaps,
} from './vendor-caps.js';

const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const SEAT = '00000000-0000-4000-8000-0000000000b1';
const JOB = '00000000-0000-4000-8000-0000000000c1';

const openWhere = (extra: Record<string, unknown> = {}) => ({
  archivedAt: null,
  stage: { notIn: [...VENDOR_CAP_CLOSED_STAGES] },
  candidate: { vendorId: VENDOR },
  requirement: { status: { in: ['OPEN', 'ON_HOLD'] }, archivedAt: null },
  ...extra,
});

describe('openOfSeat', () => {
  it('counts open, unarchived submissions on live jobs of the seat’s own candidates', () => {
    expect(openOfSeat(VENDOR, SEAT)).toEqual(
      openWhere({
        candidate: { vendorId: VENDOR, submittedByVendorUserId: SEAT },
      }),
    );
  });
});

describe('SEAT_CAP_REACHED', () => {
  it('uses the singular for one open submission and the plural otherwise', () => {
    expect(SEAT_CAP_REACHED(1, 1)).toContain('already has 1 open submission (');
    expect(SEAT_CAP_REACHED(0, 1)).toContain(
      'already has 0 open submissions (limit 1)',
    );
    expect(SEAT_CAP_REACHED(3, 5)).toContain(
      'already has 3 open submissions (limit 5)',
    );
  });
});

describe('assertWithinSeatCap', () => {
  function tx(seat: { maxOpenSubmissions: number | null } | null, open = 0) {
    const t = {
      vendorUser: { findFirst: vi.fn().mockResolvedValue(seat) },
      submission: { count: vi.fn().mockResolvedValue(open) },
    };
    return { t, client: t as unknown as Prisma.TransactionClient };
  }

  it('reads nothing when the candidate has no seat', async () => {
    const { t, client } = tx(null);
    await assertWithinSeatCap(client, VENDOR, null);
    expect(t.vendorUser.findFirst).not.toHaveBeenCalled();
    expect(t.submission.count).not.toHaveBeenCalled();
  });

  it('looks the seat up by vendor, excluding the main login, and skips the count when it has no cap', async () => {
    const { t, client } = tx({ maxOpenSubmissions: null });
    await assertWithinSeatCap(client, VENDOR, SEAT);
    expect(t.vendorUser.findFirst).toHaveBeenCalledWith({
      where: { id: SEAT, vendorId: VENDOR, isMain: false },
      select: { maxOpenSubmissions: true },
    });
    expect(t.submission.count).not.toHaveBeenCalled();
  });

  it('does not check a seat that is not a seat of this vendor (no cap to apply)', async () => {
    const { t, client } = tx(null);
    await expect(
      assertWithinSeatCap(client, VENDOR, SEAT),
    ).resolves.toBeUndefined();
    expect(t.submission.count).not.toHaveBeenCalled();
  });

  it('allows one below the cap and counts with the seat filter', async () => {
    const { t, client } = tx({ maxOpenSubmissions: 2 }, 1);
    await assertWithinSeatCap(client, VENDOR, SEAT);
    expect(t.submission.count).toHaveBeenCalledWith({
      where: openOfSeat(VENDOR, SEAT),
    });
  });

  it('blocks at the cap with 409', async () => {
    const { client } = tx({ maxOpenSubmissions: 2 }, 2);
    const err = await assertWithinSeatCap(client, VENDOR, SEAT).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe(SEAT_CAP_REACHED(2, 2));
  });

  it('blocks every submission for a seat capped at 0', async () => {
    const { client } = tx({ maxOpenSubmissions: 0 }, 0);
    await expect(
      assertWithinSeatCap(client, VENDOR, SEAT),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('vendorCaps', () => {
  const group = (id: string, n: number) => ({
    requirementId: id,
    _count: { _all: n },
  });

  function db(
    groups: ReturnType<typeof group>[],
    requirements: { id: string; code: string; title: string }[],
    caps = { maxActiveJobs: 3 as number | null, maxOpenPerJob: 2 },
  ) {
    const d = {
      vendor: { findUniqueOrThrow: vi.fn().mockResolvedValue(caps) },
      submission: { groupBy: vi.fn().mockResolvedValue(groups) },
      requirement: { findMany: vi.fn().mockResolvedValue(requirements) },
    };
    return { d, client: d as unknown as Prisma.TransactionClient };
  }

  it('returns the caps, the active job count and the jobs by open submissions', async () => {
    const { d, client } = db(
      [group('r1', 2), group('r2', 1)],
      [
        { id: 'r2', code: 'REQ-2', title: 'Two' },
        { id: 'r1', code: 'REQ-1', title: 'One' },
      ],
    );
    const res = await vendorCaps(client, VENDOR);
    expect(res).toEqual({
      maxActiveJobs: 3,
      maxOpenPerJob: 2,
      activeJobs: 2,
      jobs: [
        {
          requirementId: 'r1',
          code: 'REQ-1',
          title: 'One',
          openSubmissions: 2,
        },
        {
          requirementId: 'r2',
          code: 'REQ-2',
          title: 'Two',
          openSubmissions: 1,
        },
      ],
    });
    expect(d.vendor.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: VENDOR },
      select: { maxActiveJobs: true, maxOpenPerJob: true },
    });
    expect(d.submission.groupBy).toHaveBeenCalledWith({
      by: ['requirementId'],
      where: openWhere(),
      _count: { _all: true },
      orderBy: { _count: { requirementId: 'desc' } },
    });
  });

  it('lists at most 100 jobs but counts every active job', async () => {
    const groups = Array.from({ length: 101 }, (_, i) => group(`r${i}`, 1));
    const reqs = groups.map((g) => ({
      id: g.requirementId,
      code: g.requirementId,
      title: 'x',
    }));
    const { d, client } = db(groups, reqs);
    const res = await vendorCaps(client, VENDOR);
    expect(res.activeJobs).toBe(101);
    expect(res.jobs).toHaveLength(100);
    expect(res.jobs[0]?.requirementId).toBe('r0');
    const where = d.requirement.findMany.mock.calls[0]?.[0] as {
      where: { id: { in: string[] } };
    };
    expect(where.where.id.in).toHaveLength(100);
  });

  it('counts a job whose requirement row is gone but does not list it', async () => {
    const { client } = db(
      [group('r1', 1), group('r2', 1)],
      [{ id: 'r1', code: 'REQ-1', title: 'One' }],
    );
    const res = await vendorCaps(client, VENDOR);
    expect(res.activeJobs).toBe(2);
    expect(res.jobs.map((j) => j.requirementId)).toEqual(['r1']);
  });

  it('returns no jobs for a vendor with nothing open and keeps null caps', async () => {
    const { client } = db([], [], {
      maxActiveJobs: null,
      maxOpenPerJob: null as never,
    });
    const res = await vendorCaps(client, VENDOR);
    expect(res).toMatchObject({ activeJobs: 0, jobs: [], maxActiveJobs: null });
  });

  it('passes the not-found error of an unknown vendor through', async () => {
    const { d, client } = db([], []);
    const boom = Object.assign(new Error('No record'), { code: 'P2025' });
    d.vendor.findUniqueOrThrow.mockRejectedValue(boom);
    await expect(vendorCaps(client, VENDOR)).rejects.toBe(boom);
    expect(d.submission.groupBy).not.toHaveBeenCalled();
  });
});

describe('assertWithinVendorCaps', () => {
  function tx(
    caps: { maxActiveJobs: number | null; maxOpenPerJob: number | null } | null,
    onJob = 0,
    jobGroups = 0,
  ) {
    const order: string[] = [];
    const t = {
      $queryRaw: vi.fn().mockImplementation(() => {
        order.push('lock');
        return Promise.resolve(caps ? [caps] : []);
      }),
      submission: {
        count: vi.fn().mockImplementation(() => {
          order.push('count');
          return Promise.resolve(onJob);
        }),
        groupBy: vi.fn().mockResolvedValue(
          Array.from({ length: jobGroups }, (_, i) => ({
            requirementId: `r${i}`,
          })),
        ),
      },
    };
    return { t, order, client: t as unknown as Prisma.TransactionClient };
  }

  it('takes the vendor row lock before it counts', async () => {
    const { t, order, client } = tx(
      { maxActiveJobs: null, maxOpenPerJob: 5 },
      1,
    );
    await assertWithinVendorCaps(client, VENDOR, JOB);
    expect(order).toEqual(['lock', 'count']);
    expect(t.submission.count).toHaveBeenCalledWith({
      where: openWhere({ requirementId: JOB }),
    });
  });

  it('costs one locked read when the vendor has no caps', async () => {
    const { t, client } = tx({ maxActiveJobs: null, maxOpenPerJob: null });
    await assertWithinVendorCaps(client, VENDOR, JOB);
    expect(t.submission.count).not.toHaveBeenCalled();
    expect(t.submission.groupBy).not.toHaveBeenCalled();
  });

  it('returns without a check when the vendor row is missing', async () => {
    const { t, client } = tx(null);
    await expect(
      assertWithinVendorCaps(client, VENDOR, JOB),
    ).resolves.toBeUndefined();
    expect(t.submission.count).not.toHaveBeenCalled();
  });

  it('blocks a job at the per-job limit and names the plural', async () => {
    const { client } = tx({ maxActiveJobs: null, maxOpenPerJob: 2 }, 2);
    const err = await assertWithinVendorCaps(client, VENDOR, JOB).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toContain(
      'this job already has 2 open submissions from this vendor (limit 2)',
    );
  });

  it('uses the singular for a limit of one', async () => {
    const { client } = tx({ maxActiveJobs: null, maxOpenPerJob: 1 }, 1);
    await expect(assertWithinVendorCaps(client, VENDOR, JOB)).rejects.toThrow(
      'already has 1 open submission from this vendor',
    );
  });

  it('allows a job one below the per-job limit', async () => {
    const { client } = tx({ maxActiveJobs: null, maxOpenPerJob: 2 }, 1);
    await expect(
      assertWithinVendorCaps(client, VENDOR, JOB),
    ).resolves.toBeUndefined();
  });

  it('blocks every submission at a per-job limit of 0', async () => {
    const { client } = tx({ maxActiveJobs: null, maxOpenPerJob: 0 }, 0);
    await expect(assertWithinVendorCaps(client, VENDOR, JOB)).rejects.toThrow(
      'already has 0 open submissions from this vendor',
    );
  });

  it('blocks a new job when the vendor is at the active-job limit', async () => {
    const { t, client } = tx({ maxActiveJobs: 3, maxOpenPerJob: null }, 0, 3);
    await expect(assertWithinVendorCaps(client, VENDOR, JOB)).rejects.toThrow(
      'open submissions on 3 jobs (limit 3)',
    );
    expect(t.submission.groupBy).toHaveBeenCalledWith({
      by: ['requirementId'],
      where: openWhere(),
    });
  });

  it('uses the singular job wording at a limit of one', async () => {
    const { client } = tx({ maxActiveJobs: 1, maxOpenPerJob: null }, 0, 1);
    await expect(assertWithinVendorCaps(client, VENDOR, JOB)).rejects.toThrow(
      'open submissions on 1 job (limit 1)',
    );
  });

  it('allows a new job below the active-job limit', async () => {
    const { client } = tx({ maxActiveJobs: 3, maxOpenPerJob: null }, 0, 2);
    await expect(
      assertWithinVendorCaps(client, VENDOR, JOB),
    ).resolves.toBeUndefined();
  });

  it('does not count jobs when the submission is on a job the vendor already holds', async () => {
    const { t, client } = tx({ maxActiveJobs: 1, maxOpenPerJob: null }, 1, 9);
    await expect(
      assertWithinVendorCaps(client, VENDOR, JOB),
    ).resolves.toBeUndefined();
    expect(t.submission.groupBy).not.toHaveBeenCalled();
  });
});
