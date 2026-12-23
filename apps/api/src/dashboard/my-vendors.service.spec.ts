import type { PrismaService } from '../prisma/prisma.service.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  MY_VENDORS_MAX,
  MyVendorsService,
  PARTNER_APPLICATIONS_SHOWN,
} from './my-vendors.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const user = {
  id: ME,
  role: 'RECRUITER',
  reportsToId: null,
  agencyId: AGENCY,
} as Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

type Row = {
  id: string;
  createdAt: Date;
  requirement: { title: string };
  candidate: { id: string; name: string; vendor: { name: string } | null };
};

function setup(opts: {
  vendors?: { id: string; name: string }[];
  rows?: Row[];
}) {
  const db = {
    vendor: { findMany: vi.fn().mockResolvedValue(opts.vendors ?? []) },
    submission: {
      count: vi.fn().mockResolvedValue(3),
      findMany: vi.fn().mockResolvedValue(opts.rows ?? []),
    },
    interview: { count: vi.fn().mockResolvedValue(2) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)),
  };
  return {
    db,
    service: new MyVendorsService(prisma as unknown as PrismaService),
  };
}

describe('MyVendorsService (T-1795, T-2046)', () => {
  it('returns nothing when no vendor is mapped to the recruiter', async () => {
    const { service, db } = setup({});
    const res = await service.get(user);
    expect(res.items).toEqual([]);
    expect(res.truncated).toBe(false);
    // Only the partner applications count runs.
    expect(db.submission.count).toHaveBeenCalledTimes(1);
    expect(db.interview.count).not.toHaveBeenCalled();
  });

  it('reads the vendors mapped to the session recruiter, live ones in the agency', async () => {
    const { service, db } = setup({});
    await service.get(user);
    expect(db.vendor.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      archivedAt: null,
      recruiterId: ME,
    });
  });

  it('counts the own live submissions of each vendor, interviews without cancelled', async () => {
    const { service, db } = setup({
      vendors: [{ id: 'v1', name: 'Asha Staffing' }],
    });
    const res = await service.get(user);
    expect(res.items).toEqual([
      {
        vendorId: 'v1',
        name: 'Asha Staffing',
        submissions: 3,
        interviews: 2,
        selections: 3,
        joinings: 3,
      },
    ]);
    const where = db.submission.count.mock.calls[0][0].where;
    expect(where.AND).toContainEqual(LIVE_SUBMISSION);
    expect(where.AND).toContainEqual({ candidate: { vendorId: 'v1' } });
    // The recruiter's own rows only: one seen because they are put on its job is not theirs (T-2486a).
    expect(where.AND[0]).toEqual({ ownerId: ME });
    const interview = db.interview.count.mock.calls[0][0].where;
    expect(interview.status).toEqual({ not: 'CANCELLED' });
    expect(JSON.stringify(interview.submission)).toContain(ME);
  });

  it('asks for selected and joined for selections and joined for joinings', async () => {
    const { service, db } = setup({
      vendors: [{ id: 'v1', name: 'V' }],
    });
    await service.get(user);
    const stages = db.submission.count.mock.calls
      .map((c) => c[0].where.AND[1])
      .filter(Boolean);
    expect(stages).toContainEqual({ stage: { in: ['SELECTED', 'JOINED'] } });
    expect(stages).toContainEqual({ stage: 'JOINED' });
  });

  it('cuts the list at the maximum and says so', async () => {
    const vendors = Array.from({ length: MY_VENDORS_MAX + 1 }, (_, i) => ({
      id: `v${i}`,
      name: `V${i}`,
    }));
    const { service } = setup({ vendors });
    const res = await service.get(user);
    expect(res.items).toHaveLength(MY_VENDORS_MAX);
    expect(res.truncated).toBe(true);
  });

  describe('partner applications (T-2339)', () => {
    it("counts the caller's own live vendor-sent submissions at the first stage", async () => {
      const { service, db } = setup({});
      const res = await service.get(user);
      expect(res.partnerApplications.count).toBe(3);
      const where = db.submission.count.mock.calls[0][0].where;
      expect(where).toEqual(db.submission.findMany.mock.calls[0][0].where);
      expect(where.AND).toContainEqual(LIVE_SUBMISSION);
      expect(where.AND).toContainEqual({ ownerId: ME });
      expect(where.AND).toContainEqual({
        candidate: { vendorId: { not: null } },
      });
      expect(where.AND).toContainEqual({ stage: 'INTERESTED' });
    });

    it('lists the newest few with candidate, vendor and job', async () => {
      const at = new Date('2026-11-20T05:00:00.000Z');
      const { service, db } = setup({
        rows: [
          {
            id: 's1',
            createdAt: at,
            requirement: { title: 'Java developer' },
            candidate: {
              id: 'c1',
              name: 'Deepa',
              vendor: { name: 'Deepa Staffing' },
            },
          },
        ],
      });
      const res = await service.get(user);
      const args = db.submission.findMany.mock.calls[0][0];
      expect(args.take).toBe(PARTNER_APPLICATIONS_SHOWN);
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
      expect(res.partnerApplications.latest).toEqual([
        {
          id: 's1',
          candidateId: 'c1',
          candidateName: 'Deepa',
          vendorName: 'Deepa Staffing',
          jobTitle: 'Java developer',
          submittedAt: at.toISOString(),
        },
      ]);
    });
  });
});
