import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  assertWithinSeatCap,
  assertWithinVendorCaps,
  openOfSeat,
  SEAT_CAP_REACHED,
  vendorCaps,
} from './vendor-caps.js';

const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const SEAT = '00000000-0000-4000-8000-0000000000b1';
const JOB = '00000000-0000-4000-8000-0000000000c1';

function tx(over: Record<string, unknown>) {
  return over as unknown as Prisma.TransactionClient;
}

describe('openOfSeat', () => {
  it('counts the seat own candidates on live jobs', () => {
    const where = openOfSeat(VENDOR, SEAT);
    expect(where.candidate).toEqual({
      vendorId: VENDOR,
      submittedByVendorUserId: SEAT,
    });
    expect(where.archivedAt).toBeNull();
  });
});

describe('SEAT_CAP_REACHED', () => {
  it('says submission once and submissions otherwise', () => {
    expect(SEAT_CAP_REACHED(1, 1)).toContain('1 open submission (');
    expect(SEAT_CAP_REACHED(3, 3)).toContain('3 open submissions');
  });
});

describe('assertWithinSeatCap', () => {
  it('costs nothing for a candidate with no seat', async () => {
    const findFirst = vi.fn();
    await assertWithinSeatCap(tx({ vendorUser: { findFirst } }), VENDOR, null);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('passes for a missing seat or a seat with no cap', async () => {
    const count = vi.fn();
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ maxOpenSubmissions: null });
    const db = tx({ vendorUser: { findFirst }, submission: { count } });
    await assertWithinSeatCap(db, VENDOR, SEAT);
    await assertWithinSeatCap(db, VENDOR, SEAT);
    expect(count).not.toHaveBeenCalled();
  });

  it('passes under the cap and refuses at it', async () => {
    const findFirst = vi.fn().mockResolvedValue({ maxOpenSubmissions: 2 });
    const count = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const db = tx({ vendorUser: { findFirst }, submission: { count } });
    await assertWithinSeatCap(db, VENDOR, SEAT);
    await expect(assertWithinSeatCap(db, VENDOR, SEAT)).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('vendorCaps', () => {
  it('lists the busiest jobs and skips a job that cannot be read', async () => {
    const db = tx({
      vendor: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ maxActiveJobs: 3, maxOpenPerJob: 5 }),
      },
      submission: {
        groupBy: vi.fn().mockResolvedValue([
          { requirementId: 'r1', _count: { _all: 4 } },
          { requirementId: 'r2', _count: { _all: 1 } },
        ]),
      },
      requirement: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'r1', code: 7, title: 'Welder' }]),
      },
    });
    const out = await vendorCaps(db, VENDOR);
    expect(out).toEqual({
      maxActiveJobs: 3,
      maxOpenPerJob: 5,
      activeJobs: 2,
      jobs: [
        { requirementId: 'r1', code: 7, title: 'Welder', openSubmissions: 4 },
      ],
    });
  });
});

describe('assertWithinVendorCaps', () => {
  const run = (
    caps: { maxActiveJobs: number | null; maxOpenPerJob: number | null }[],
    onJob: number,
    jobs: number,
  ) => {
    const groupBy = vi
      .fn()
      .mockResolvedValue(Array.from({ length: jobs }, () => ({})));
    return {
      groupBy,
      call: () =>
        assertWithinVendorCaps(
          tx({
            $queryRaw: vi.fn().mockResolvedValue(caps),
            submission: { count: vi.fn().mockResolvedValue(onJob), groupBy },
          }),
          VENDOR,
          JOB,
        ),
    };
  };

  it('passes for a vendor with no row or no caps', async () => {
    await run([], 9, 9).call();
    await run([{ maxActiveJobs: null, maxOpenPerJob: null }], 9, 9).call();
  });

  it('refuses a job already at the per job cap', async () => {
    await expect(
      run([{ maxActiveJobs: null, maxOpenPerJob: 1 }], 1, 0).call(),
    ).rejects.toThrow(/this job already has 1 open submission /);
    await expect(
      run([{ maxActiveJobs: null, maxOpenPerJob: 2 }], 2, 0).call(),
    ).rejects.toThrow(/2 open submissions/);
  });

  it('passes under the per job cap', async () => {
    await run([{ maxActiveJobs: null, maxOpenPerJob: 3 }], 2, 0).call();
  });

  it('refuses a new job beyond the active jobs cap', async () => {
    await expect(
      run([{ maxActiveJobs: 1, maxOpenPerJob: null }], 0, 1).call(),
    ).rejects.toThrow(/submissions on 1 job /);
    await expect(
      run([{ maxActiveJobs: 2, maxOpenPerJob: null }], 0, 2).call(),
    ).rejects.toThrow(/2 jobs/);
  });

  it('does not count jobs when the vendor already works on this one', async () => {
    const r = run([{ maxActiveJobs: 1, maxOpenPerJob: null }], 1, 1);
    await r.call();
    expect(r.groupBy).not.toHaveBeenCalled();
  });

  it('passes below the active jobs cap', async () => {
    await run([{ maxActiveJobs: 3, maxOpenPerJob: null }], 0, 1).call();
  });
});
