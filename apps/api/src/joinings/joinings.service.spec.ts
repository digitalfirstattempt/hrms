import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES, type Role } from '@fa/shared';
import {
  incentiveScope,
  joiningScope,
  joiningWorkScope,
  submissionWriteScope,
  joiningWriteScope,
  onboardingJoiningScope,
  vendorPayoutScope,
} from '../common/data-scope.js';
import { BILLED_JOINING } from '../common/in-force-invoice-line.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  expectedIncentivesOf,
  NOTHING_EXPECTED,
} from '../incentives/incentive-expected.js';
import { slabJoiningIds } from '../incentives/slab-membership.js';
import { DROPPED_OUTSIDE_PERIOD_JOINING } from '../incentives/incentive-sync.js';
import { DROPPED_BILLABLE_JOINING } from '../invoices/billable-page.js';
import type { OnboardingPerson } from '../clients/onboarding-owner.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { SELECTION_BILLABLE } from '../invoices/selection-fee.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import type { ListJoiningsQuery } from './dto/list-joinings.query.js';
import {
  ACTIVE_BEFORE_JOINING,
  ACTIVE_NOT_JOINED,
  ALREADY_SCHEDULED,
  CHANGED_MEANWHILE,
  DROP_DATE_NOT_CLEARED,
  DROP_DATE_NOT_DROPPED,
  STATUS_DAY_IN_FUTURE,
  AMOUNTS_FEE_SELECT,
  FEE_TOTAL_CAP,
  IN_FORCE_INVOICE_LINE,
  invoiceableFrom,
  joiningAmountsOf,
  joiningMoneyTotal,
  REPLACED_JOINING,
  moneyTotalFields,
  billableJoiningIds,
  FEE_BILLABLE_JOINING,
  BILLABLE_JOINING,
  TOTALLED_JOINING,
  TOTAL_FEE_SELECT,
  payoutIncentiveScope,
  payoutVendorScope,
  dateFilter,
  JoiningsService,
  joiningSelect,
  seesJoinerContact,
  joiningRatio,
  joiningsWhere,
  payoutHoldOf,
  previousMonthOf,
  readsPayoutStatus,
  replacementRequired,
  NOT_REMARK_WRITER,
  NOT_SELECTED,
  LAST_DAY_AFTER_JOINING,
  SAME_DATE,
  statusFilter,
} from './joinings.service.js';
import { onboardingOwnedClients } from '../clients/onboarding-owner.js';
import { joiningsReach, joiningsTotalsReach } from './joinings-reach.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';

// The drop hook (T-2365) is tested on its own; here only that `update` calls it.
vi.mock('../incentives/incentive-expected.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../incentives/incentive-expected.js')
  >()),
  expectedIncentivesOf: vi.fn(),
}));
vi.mock('../incentives/slab-membership.js', () => ({
  slabJoiningIds: vi.fn(),
}));
// Their own rules are tested next to them; here only what the joinings do with the result (T-2514).
beforeEach(() => {
  vi.mocked(expectedIncentivesOf).mockReset().mockResolvedValue(new Map());
  vi.mocked(slabJoiningIds).mockReset().mockResolvedValue(new Set());
});
vi.mock('../replacement-cases/drop-after-joining.js', () => ({
  onDropAfterJoining: vi.fn().mockResolvedValue(null),
}));

describe('dateFilter', () => {
  it('a month covers its first day to the first of the next', () => {
    const where = dateFilter({ month: '2026-12' });
    expect(where?.gte).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(where?.lt).toEqual(new Date('2027-01-01T00:00:00Z'));
  });

  it('from and to include both days', () => {
    const where = dateFilter({ from: '2026-11-03', to: '2026-11-05' });
    expect(where?.gte).toEqual(new Date('2026-11-03T00:00:00Z'));
    expect(where?.lt).toEqual(new Date('2026-11-06T00:00:00Z'));
  });

  it('a `to` on the last day of the year ends at the next year start', () => {
    expect(dateFilter({ to: '2026-12-31' })?.lt).toEqual(
      new Date('2027-01-01T00:00:00Z'),
    );
  });

  it('has no filter without a month, from or to', () => {
    expect(dateFilter({})).toBeUndefined();
  });
});

describe('dateFilter: month with from and to', () => {
  it('a from inside the month narrows it, a from before the month does not widen it', () => {
    expect(dateFilter({ month: '2026-11', from: '2026-11-10' })?.gte).toEqual(
      new Date('2026-11-10T00:00:00Z'),
    );
    expect(dateFilter({ month: '2026-11', from: '2026-10-01' })?.gte).toEqual(
      new Date('2026-11-01T00:00:00Z'),
    );
  });

  it('a to inside the month narrows it, a to after the month does not widen it', () => {
    expect(dateFilter({ month: '2026-11', to: '2026-11-10' })?.lt).toEqual(
      new Date('2026-11-11T00:00:00Z'),
    );
    expect(dateFilter({ month: '2026-11', to: '2027-02-01' })?.lt).toEqual(
      new Date('2026-12-01T00:00:00Z'),
    );
  });

  it('a single day is from = to', () => {
    expect(dateFilter({ from: '2026-11-03', to: '2026-11-03' })).toEqual({
      gte: new Date('2026-11-03T00:00:00Z'),
      lt: new Date('2026-11-04T00:00:00Z'),
    });
  });
});

// ---------------------------------------------------------------------------------------------
// schedule, move, scope and the joining_changes audit row (T-305, D-037).
// ---------------------------------------------------------------------------------------------

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const caller = (role: Role = 'MANAGER') => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
  reportsToId: null,
});
const D0 = new Date('2026-11-02T00:00:00.000Z');

const joiningRow = (
  joiningDate = D0,
  annualCtcPaise: number | null = null,
) => ({
  id: JOINING,
  joiningDate,
  annualCtcPaise,
  lastWorkingDay: null as Date | null,
  billingDays: 30,
  employeeCode: null as string | null,
  rateSnapshotAt: null as Date | null,
  rateReplacementDays: null as number | null,
  invoiceLines: [] as {
    invoice: { id: string; number: string; status: 'ISSUED' | 'VOID' };
  }[],
  replacementFor: null as {
    originalJoining: {
      id: string;
      submission: { candidate: { name: string } };
    };
  } | null,
  submission: {
    id: SUBMISSION,
    stage: 'SELECTED',
    postInterviewStatus: null as string | null,
    requirement: {
      id: 'r',
      code: 1,
      title: 'Developer',
      approvalStatus: 'APPROVED',
      replacementDays: 90 as number | null,
      client: {
        id: 'cl',
        name: 'Deepa Pvt Ltd',
        managerId: ME,
        onboardingOwner: null,
        agency: { onboardingOwner: null },
      },
    },
    owner: { id: ME, name: 'Deepa' },
    candidate: {
      id: 'c',
      code: 1,
      name: 'Deepa',
      currentCompany: null,
      phone: '9876543210' as string | undefined,
      currentLocation: 'Pune' as string | null | undefined,
      vendor: null,
    },
    referenceRemark: null as string | null,
    managerRemark: null as string | null,
    vendorRemark: null as string | null,
    stageChanges: [],
    invoiceLines: [] as {
      invoice: { id: string; number: string; status: 'ISSUED' | 'VOID' };
    }[],
    _count: { stageChanges: 0 },
  },
  createdBy: { id: ME, name: 'Deepa' },
  finalRemark: null as string | null,
  finalRemarkBy: null,
  finalRemarkAt: null,
  createdAt: new Date('2026-10-20T05:00:00.000Z'),
  _count: { documents: 2 },
});

const CLIENT_DAYS = (billingDays: number | null) => ({
  client: { billingDays },
});

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('Database refused', {
    code,
    clientVersion: '7.10.0',
  });

function mock(
  over: {
    submission?: {
      id: string;
      stage: string;
      joining: { id: string } | null;
      requirement: { client: { billingDays: number | null } };
    } | null;
    current?: ReturnType<typeof joiningRow> | null;
    create?: ReturnType<typeof vi.fn>;
    /** The client the remark check reads (T-2157): its Manager and onboarding owners. */
    client?: {
      managerId: string;
      onboardingOwner: OnboardingPerson | null;
      agency: { onboardingOwner: OnboardingPerson | null };
    };
    updated?: number;
  } = {},
) {
  const order: string[] = [];
  const tx = {
    joining: {
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('update joining');
        return { count: over.updated ?? 1 };
      }),
      // `moveDuePayout` reads whether the moved joining counts for a closure slab: not here.
      findFirst: vi.fn().mockResolvedValue(null),
    },
    joiningChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('change log');
        return {};
      }),
    },
    joiningEmployeeCodeChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('emp id log');
        return {};
      }),
    },
    // No vendor payout still due (T-764): `moveDuePayout` finds none and writes nothing.
    vendorPayout: {
      findMany: vi.fn().mockResolvedValue([]),
      // The "Liability to record" stamp a corrected drop day recomputes (`reflagDropInPeriod`).
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findFirst: vi.fn().mockImplementation(async () => {
        order.push('due payout');
        return null;
      }),
    },
  };
  const prisma = {
    submission: {
      findFirst: vi.fn().mockResolvedValue(
        over.submission === undefined
          ? {
              id: SUBMISSION,
              stage: 'SELECTED',
              joining: null,
              requirement: CLIENT_DAYS(30),
            }
          : over.submission,
      ),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.current === undefined ? joiningRow() : over.current,
        ),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: over.create ?? vi.fn().mockResolvedValue({ id: JOINING }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        submission: {
          requirement: {
            client: over.client ?? {
              managerId: ME,
              onboardingOwner: null,
              agency: { onboardingOwner: null },
            },
          },
        },
      }),
    },
    joiningChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    // The Joined confirmation and the payout status of a page (T-2361): none unless a test sets them.
    submissionStageChange: { findMany: vi.fn().mockResolvedValue([]) },
    // The outcome half of the row's Date (T-2515); its stage half is the stage log above.
    submissionPostInterviewChange: { findMany: vi.fn().mockResolvedValue([]) },
    vendorPayout: { findMany: vi.fn().mockResolvedValue([]) },
    // The Dropped tab (T-2362): no replacement case and no held incentive unless a test sets them.
    replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
    incentive: {
      findMany: vi.fn().mockResolvedValue([]),
      // The live incentive sum per joining of a page (T-2464): none unless a test sets it.
      groupBy: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi
      .fn()
      .mockImplementation(
        async (
          arg: ((t: typeof tx) => Promise<unknown>) | Promise<unknown>[],
        ) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg)),
      ),
  };
  return { prisma, tx, order };
}

// No client terms in force (T-2464): the list amounts price from the client's own fee.
const revisions = () => ({
  applyInForce: vi.fn().mockResolvedValue(new Map()),
});
const service = (
  prisma: object,
  fees: ReturnType<typeof revisions> = revisions(),
) =>
  new JoiningsService(
    prisma as unknown as PrismaService,
    fees as unknown as FeeRevisionsService,
    { get: vi.fn().mockResolvedValue(30) } as never,
  );

type CreateDto = Parameters<JoiningsService['create']>[1];
type UpdateDto = Parameters<JoiningsService['update']>[2];
const createDto = (over: Partial<CreateDto> = {}) =>
  ({
    submissionId: SUBMISSION,
    joiningDate: '2026-11-02',
    ...over,
  }) as CreateDto;
const updateDto = (over: Partial<UpdateDto> = {}) =>
  ({ joiningDate: '2026-11-09', ...over }) as UpdateDto;

describe('JoiningsService.create', () => {
  it('lets the Team Lead who owns the client’s onboarding add the date (T-2486a)', async () => {
    const { prisma } = mock();
    const lead = { ...caller('TL'), reportsToId: 'mgr' };
    await service(prisma).create(lead, createDto());
    expect(prisma.submission.findFirst.mock.calls[0]?.[0].where.AND[1]).toEqual(
      {
        OR: [
          submissionWriteScope(lead),
          { requirement: { client: onboardingOwnedClients(lead) } },
        ],
      },
    );
    expect(prisma.joining.create).toHaveBeenCalledTimes(1);
  });

  it('is 404 for a candidate outside the scope, looked up under the caller scope and the live rule', async () => {
    const { prisma } = mock({ submission: null });
    await expect(
      service(prisma).create(caller('TL'), createDto()),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(prisma.submission.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: SUBMISSION },
      joiningWorkScope(caller('TL')),
      LIVE_SUBMISSION,
    ]);
    expect(prisma.joining.create).not.toHaveBeenCalled();
  });

  it.each([
    'INTERESTED',
    'CV_SUBMITTED',
    'SCREENING',
    'INTERVIEW_SCHEDULED',
    'INTERVIEW_COMPLETED',
    'JOINED',
    'DROPPED',
  ])(
    'refuses a candidate at %s: only Selected gets a joining date',
    async (stage) => {
      const { prisma } = mock({
        submission: {
          id: SUBMISSION,
          stage,
          joining: null,
          requirement: CLIENT_DAYS(30),
        },
      });
      await expect(
        service(prisma).create(caller(), createDto()),
      ).rejects.toThrow(new BadRequestException(NOT_SELECTED));
      expect(prisma.joining.create).not.toHaveBeenCalled();
    },
  );

  it('is 409 when the candidate already has a joining date, and writes nothing', async () => {
    const { prisma } = mock({
      submission: {
        id: SUBMISSION,
        stage: 'SELECTED',
        joining: { id: 'j' },
        requirement: CLIENT_DAYS(30),
      },
    });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new ConflictException(ALREADY_SCHEDULED),
    );
    expect(prisma.joining.create).not.toHaveBeenCalled();
  });

  it('writes the joining and its first joining_changes row (from nothing) in one create', async () => {
    const { prisma } = mock();
    await service(prisma).create(
      caller(),
      createDto({ joiningDate: '2026-11-02', note: 'Offer accepted' }),
    );
    expect(prisma.joining.create.mock.calls[0]?.[0].data).toEqual({
      submissionId: SUBMISSION,
      joiningDate: D0,
      billingDays: 30,
      createdById: ME,
      changes: {
        create: {
          fromDate: null,
          toDate: D0,
          changedById: ME,
          note: 'Offer accepted',
        },
      },
    });
  });

  it("snapshots the client's billing days on the joining, none = 0 (T-802)", async () => {
    const none = mock({
      submission: {
        id: SUBMISSION,
        stage: 'SELECTED',
        joining: null,
        requirement: CLIENT_DAYS(null),
      },
    });
    await service(none.prisma).create(caller(), createDto());
    expect(none.prisma.joining.create.mock.calls[0]?.[0].data.billingDays).toBe(
      0,
    );
  });

  it('takes the creator from the session, never from the body', async () => {
    const { prisma } = mock();
    await service(prisma).create(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: '11111111-2222-4333-8444-555555555555',
        role: 'BOSS',
        reportsToId: null,
      },
      { ...createDto(), createdById: 'someone-else' } as CreateDto,
    );
    const data = prisma.joining.create.mock.calls[0]?.[0].data;
    expect(data.createdById).toBe('11111111-2222-4333-8444-555555555555');
    expect(data.changes.create.changedById).toBe(
      '11111111-2222-4333-8444-555555555555',
    );
  });

  it('never changes the stage: Joined stays a manual move', async () => {
    const { prisma } = mock();
    await service(prisma).create(caller(), createDto());
    expect(prisma.submission.update).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).not.toHaveBeenCalled();
  });

  it('returns the joining with the date as YYYY-MM-DD', async () => {
    const { prisma } = mock();
    const result = await service(prisma).create(caller(), createDto());
    expect(result).toMatchObject({ id: JOINING, joiningDate: '2026-11-02' });
  });

  it('gives a racing second schedule the same 409 (unique index on the submission)', async () => {
    const { prisma } = mock({
      create: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new ConflictException(ALREADY_SCHEDULED),
    );
  });

  it('rethrows any other database error untouched', async () => {
    const boom = prismaError('P2003');
    const { prisma } = mock({ create: vi.fn().mockRejectedValue(boom) });
    await expect(service(prisma).create(caller(), createDto())).rejects.toBe(
      boom,
    );
  });
});

describe('statusFilter (T-2157)', () => {
  it('splits Dropped by whether the stage log ever reached Joined', () => {
    expect(statusFilter('NOT_JOINED')).toEqual({
      submission: {
        stage: 'DROPPED',
        stageChanges: { none: { toStage: 'JOINED' } },
      },
    });
    expect(statusFilter('DROPPED')).toEqual({
      submission: {
        stage: 'DROPPED',
        stageChanges: { some: { toStage: 'JOINED' } },
      },
    });
    expect(statusFilter('SCHEDULED')).toEqual({
      submission: { stage: { notIn: ['JOINED', 'DROPPED'] } },
    });
  });
});

describe('JoiningsService.update: final remark (T-2157)', () => {
  const NOW = new Date('2026-11-20T06:00:00.000Z');
  it('stores the remark with who and when, and alone is a change', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({
        joiningDate: '2026-11-02',
        finalRemark: 'Joined on day one',
      }),
      NOW,
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      finalRemark: 'Joined on day one',
      finalRemarkById: ME,
      finalRemarkAt: NOW,
    });
    expect(tx.joiningChange.create).not.toHaveBeenCalled();
  });

  it('clears who and when with the remark, and refuses the same remark', async () => {
    const current = { ...joiningRow(), finalRemark: 'Joined' };
    const { prisma, tx } = mock({ current });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', finalRemark: 'Joined' }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', finalRemark: null }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      finalRemark: null,
      finalRemarkById: null,
      finalRemarkAt: null,
    });
  });

  const TL = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const tlCaller = { ...caller('TL'), id: TL, reportsToId: 'manager-1' };
  const remark = updateDto({
    joiningDate: '2026-11-02',
    finalRemark: 'Joined',
  });
  const person = {
    id: TL,
    role: 'TL',
    reportsToId: 'manager-1',
    archivedAt: null,
  };

  it('is 403 for a writer who is not the onboarding owner, the Manager or the Owner, and writes nothing', async () => {
    const { prisma, tx } = mock({
      client: {
        managerId: 'manager-1',
        onboardingOwner: null,
        agency: { onboardingOwner: null },
      },
    });
    await expect(
      service(prisma).update(tlCaller, JOINING, remark),
    ).rejects.toThrow(new ForbiddenException(NOT_REMARK_WRITER));
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });

  it("lets the client's onboarding owner (named, or the agency's default) and the Owner write it", async () => {
    for (const client of [
      {
        managerId: 'manager-1',
        onboardingOwner: person,
        agency: { onboardingOwner: null },
      },
      {
        managerId: 'manager-1',
        onboardingOwner: null,
        agency: { onboardingOwner: person },
      },
    ]) {
      const { prisma, tx } = mock({ client });
      await service(prisma).update(tlCaller, JOINING, remark);
      expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
        finalRemarkById: TL,
      });
    }
    const { prisma } = mock({
      client: {
        managerId: 'manager-1',
        onboardingOwner: null,
        agency: { onboardingOwner: null },
      },
    });
    await service(prisma).update(caller('BOSS'), JOINING, remark);
    expect(prisma.joining.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('does not check the remark writer when the remark is unchanged', async () => {
    const { prisma } = mock();
    await service(prisma).update(tlCaller, JOINING, updateDto());
    expect(prisma.joining.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('JoiningsService.update', () => {
  it('is 404 outside the scope, looked up under joiningScope and the live rule', async () => {
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).update(caller('RECRUITER'), JOINING, updateDto()),
    ).rejects.toThrow(new NotFoundException('This joining was not found.'));
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: JOINING },
      joiningsReach(caller('RECRUITER'), true),
      { submission: LIVE_SUBMISSION },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the date it already has, and writes no log row', async () => {
    const { prisma } = mock();
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02' }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('enters the offered CTC on the same date and writes no log row (T-702)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', annualCtcPaise: 60_000_000 }),
    );
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: { id: JOINING, joiningDate: D0, employeeCode: null },
      data: {
        joiningDate: D0,
        annualCtcPaise: 60_000_000,
        lastWorkingDay: null,
      },
    });
    expect(tx.joiningChange.create).not.toHaveBeenCalled();
  });

  it('refuses the same date with the same CTC, and clears the CTC with null', async () => {
    const { prisma, tx } = mock({ current: joiningRow(D0, 60_000_000) });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', annualCtcPaise: 60_000_000 }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', annualCtcPaise: null }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toEqual({
      joiningDate: D0,
      annualCtcPaise: null,
      lastWorkingDay: null,
    });
  });

  it('sets the last working day on its own, and refuses one after the joining date (T-1649)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', lastWorkingDay: '2026-10-31' }),
    );
    expect(
      tx.joining.updateMany.mock.calls[0]?.[0].data.lastWorkingDay,
    ).toEqual(new Date('2026-10-31T00:00:00.000Z'));
    await expect(
      service(mock().prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', lastWorkingDay: '2026-11-03' }),
      ),
    ).rejects.toThrow(new BadRequestException(LAST_DAY_AFTER_JOINING));
  });

  it('moves the date, guarded by the date that was read, and logs who, from, to and why', async () => {
    const { prisma, tx, order } = mock();
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-09', note: 'Notice period' }),
    );
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: { id: JOINING, joiningDate: D0, employeeCode: null },
      data: {
        joiningDate: new Date('2026-11-09T00:00:00.000Z'),
        lastWorkingDay: null,
      },
    });
    expect(tx.joiningChange.create).toHaveBeenCalledWith({
      data: {
        joiningId: JOINING,
        fromDate: D0,
        toDate: new Date('2026-11-09T00:00:00.000Z'),
        changedById: ME,
        note: 'Notice period',
      },
    });
    expect(order).toEqual(['update joining', 'change log', 'due payout']);
  });

  it('writes a null note when none is given', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(caller(), JOINING, updateDto());
    expect(tx.joiningChange.create.mock.calls[0]?.[0].data.note).toBeNull();
  });

  it('takes the person who changed it from the session', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: '11111111-2222-4333-8444-555555555555',
        role: 'TL',
        reportsToId: null,
      },
      JOINING,
      updateDto(),
    );
    expect(tx.joiningChange.create.mock.calls[0]?.[0].data.changedById).toBe(
      '11111111-2222-4333-8444-555555555555',
    );
  });

  it('is 409 when the date moved between the read and the write, and logs nothing', async () => {
    const { prisma, tx } = mock({ updated: 0 });
    await expect(
      service(prisma).update(caller(), JOINING, updateDto()),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE));
    expect(tx.joiningChange.create).not.toHaveBeenCalled();
  });

  it('can move a date earlier as well as later', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-10-26' }),
    );
    expect(tx.joiningChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromDate: D0,
      toDate: new Date('2026-10-26T00:00:00.000Z'),
    });
  });
});

describe('JoiningsService.list: scope wiring', () => {
  const query = (over: Partial<ListJoiningsQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListJoiningsQuery;

  async function run(role: Role, over: Partial<ListJoiningsQuery> = {}) {
    const { prisma } = mock();
    await service(prisma).list(caller(role), query(over));
    const findMany = prisma.joining.findMany.mock.calls[0]?.[0];
    const count = prisma.joining.count.mock.calls[0]?.[0];
    return { findMany, count };
  }

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a %s gets joiningScope (a TL plus their onboarding clients) and the live rule, the same for the rows and the count',
    async (role) => {
      const { findMany, count } = await run(role);
      // Only a TL adds its onboarding clients; every other role reads its own scope alone, so a `{}` never sits in OR.
      expect(findMany.where.AND).toEqual([
        role === 'TL'
          ? {
              OR: [
                joiningScope(caller(role)),
                onboardingJoiningScope(caller(role)),
              ],
            }
          : joiningScope(caller(role)),
        { submission: LIVE_SUBMISSION },
      ]);
      expect(count.where).toEqual(findMany.where);
    },
  );

  it.each(['OWN', 'TEAM', 'BRANCH', 'AGENCY'] as const)(
    'a TL at record scope %s keeps the joinings of the clients they own onboarding for, vendor rows included (T-2486a)',
    (recordScope) => {
      const wideTl = {
        ...caller('TL'),
        reportsToId: ME,
        branch: 'Pune',
        recordScope,
      };
      expect(joiningsReach(wideTl)).toEqual({
        OR: [joiningScope(wideTl), onboardingJoiningScope(wideTl)],
      });
      expect(joiningsReach(wideTl, true)).toEqual({
        OR: [joiningWriteScope(wideTl), onboardingJoiningScope(wideTl)],
      });
      expect(JSON.stringify(onboardingJoiningScope(wideTl))).not.toContain(
        'vendorId',
      );
    },
  );

  it('the dashboard counts through the reach from before vendor rows were hidden (T-2486a)', () => {
    const agency = caller('TL').agencyId;
    const wideTl = {
      ...caller('TL'),
      reportsToId: ME,
      recordScope: 'AGENCY' as const,
    };
    // An agency-wide TL counts every joining: their own scope alone.
    expect(joiningsTotalsReach(wideTl)).toEqual({
      submission: { requirement: { client: { agencyId: agency } } },
    });
    const tl = { ...caller('TL'), reportsToId: ME };
    expect(joiningsTotalsReach(tl)).toEqual({
      OR: [
        {
          submission: {
            owner: { OR: [{ id: tl.id }, { reportsToId: tl.id }] },
          },
        },
        onboardingJoiningScope(tl),
      ],
    });
    expect(joiningsTotalsReach(caller('RECRUITER'))).toEqual({
      submission: { ownerId: caller('RECRUITER').id },
    });
    for (const role of ['BOSS', 'MANAGER', 'ACCOUNTS'] as const) {
      expect(joiningsTotalsReach(caller(role))).toEqual(
        joiningsReach(caller(role)),
      );
    }
  });

  it('takes the given reach in place of the list one, next to the same filters (T-2486a)', () => {
    const reach = joiningsTotalsReach(caller('TL'));
    expect(joiningsWhere(caller('TL'), { joined: true }, reach).AND).toEqual([
      reach,
      { submission: LIVE_SUBMISSION },
      JOINED_JOINING,
    ]);
  });

  it('Accounts reads no joining through this list (the billable view is separate)', async () => {
    const { findMany } = await run('ACCOUNTS');
    expect(findMany.where.AND[0]).toEqual({ submission: { id: { in: [] } } });
  });

  it('adds the month, submission and search filters next to the scope, never replacing it', async () => {
    const { findMany } = await run('MANAGER', {
      month: '2026-11',
      submissionId: SUBMISSION,
      q: 'dee',
    });
    expect(findMany.where.AND[0]).toEqual(joiningsReach(caller('MANAGER')));
    expect(findMany.where.AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
    expect(findMany.where.AND).toContainEqual({ submissionId: SUBMISSION });
    expect(findMany.where.AND).toHaveLength(5);
  });

  it('pages on the server, soonest date first with a stable tie-break', async () => {
    const { findMany } = await run('BOSS', { page: 3, pageSize: 10 });
    expect(findMany).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
    });
  });

  it('answers a Page with the date as YYYY-MM-DD', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    prisma.joining.count.mockResolvedValue(31);
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ page: 2, pageSize: 1 }),
    );
    expect(page).toMatchObject({ total: 31, page: 2, pageSize: 1 });
    expect(page.items[0]).toMatchObject({
      id: JOINING,
      joiningDate: '2026-11-02',
      billingDays: 30,
      maturesOn: '2026-12-02',
      createdAt: '2026-10-20T05:00:00.000Z',
    });
  });

  it('counts the documents still pending as the list less those ticked off (T-768)', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    prisma.joining.count.mockResolvedValue(1);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].pendingDocuments).toBe(
      JOINING_DOCUMENT_TYPES.length - 2,
    );
    expect(page.items[0]).not.toHaveProperty('_count');
  });

  it('says the client’s Manager decides Not joined but confirms Joined only while nobody else owns onboarding (T-2363)', async () => {
    const { prisma } = mock();
    const named = joiningRow();
    named.submission.requirement.client = {
      ...named.submission.requirement.client,
      onboardingOwner: {
        id: 'tl',
        role: 'TL',
        reportsToId: ME,
        archivedAt: null,
      },
    } as never;
    prisma.joining.findMany.mockResolvedValue([joiningRow(), named]);
    prisma.joining.count.mockResolvedValue(2);
    const [fallback, owned] = (
      await service(prisma).list(caller('MANAGER'), query())
    ).items;
    expect(fallback).toMatchObject({
      decidesOutcome: true,
      confirmsJoined: true,
    });
    expect(owned).toMatchObject({
      decidesOutcome: true,
      confirmsJoined: false,
    });
  });

  it('says only the client’s Manager and the Owner drop someone who joined, not the Team Lead who owns the onboarding (T-2516)', async () => {
    const { prisma } = mock();
    const named = joiningRow();
    named.submission.requirement.client = {
      ...named.submission.requirement.client,
      managerId: 'm',
      onboardingOwner: {
        id: ME,
        role: 'TL',
        reportsToId: 'm',
        archivedAt: null,
      },
    } as never;
    prisma.joining.findMany.mockResolvedValue([joiningRow(), named]);
    prisma.joining.count.mockResolvedValue(2);
    const flags = async (role: Role) =>
      (await service(prisma).list(caller(role), query())).items.map((i) => [
        i.decidesStage,
        i.confirmsJoined,
      ]);
    // The same person: the Manager of the first client only, the onboarding owner of the second.
    expect(await flags('MANAGER')).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(await flags('BOSS')).toEqual([
      [true, true],
      [true, true],
    ]);
  });
});

describe('JoiningsService.counts (T-2434, CH-39)', () => {
  const ROLES: Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'];
  const query = (over: Partial<ListJoiningsQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListJoiningsQuery;

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The eleven `where`s `counts` counted, in order: today, pending, joined (month), dropped (all time), this week, not
   * joined (month), dropped (month), last week, then joined, not joined and dropped of the month before.
   */
  async function run(
    role: Role,
    counted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    month?: string,
  ) {
    const { prisma } = mock();
    for (const n of counted) prisma.joining.count.mockResolvedValueOnce(n);
    const result = await service(prisma).counts(
      caller(role),
      month ? { month } : undefined,
    );
    const wheres = prisma.joining.count.mock.calls.map((c) => c[0].where);
    return { prisma, result, wheres };
  }

  it('returns the numbers it counted, in one transaction of eleven counts', async () => {
    const { prisma, result } = await run(
      'BOSS',
      [5, 6, 2, 8, 9, 1, 0, 4, 3, 2, 1],
    );
    expect(result).toEqual({
      today: 5,
      pending: 6,
      joinedThisMonth: 2,
      dropped: 8,
      thisWeek: 9,
      notJoinedThisMonth: 1,
      droppedThisMonth: 0,
      joiningRatio: 67,
      previous: {
        thisWeek: 4,
        joinedThisMonth: 3,
        notJoinedThisMonth: 2,
        droppedThisMonth: 1,
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.joining.count).toHaveBeenCalledTimes(11);
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
  });

  it('keeps the four T-2434 fields with their old meaning', async () => {
    const { result } = await run('BOSS', [5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0]);
    expect(result).toMatchObject({
      today: 5,
      pending: 6,
      joinedThisMonth: 7,
      dropped: 8,
    });
  });

  it('shows zeros as zeros and no ratio when the month has no joined, not joined or dropped row', async () => {
    const { result } = await run('BOSS', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(result).toEqual({
      today: 0,
      pending: 0,
      joinedThisMonth: 0,
      dropped: 0,
      thisWeek: 0,
      notJoinedThisMonth: 0,
      droppedThisMonth: 0,
      joiningRatio: null,
      previous: {
        thisWeek: 0,
        joinedThisMonth: 0,
        notJoinedThisMonth: 0,
        droppedThisMonth: 0,
      },
    });
  });

  it('the ratio counts only the chosen month, never the all-time dropped number', async () => {
    // joined 0, not joined 0, dropped this month 3 -> 0 %, while the all-time dropped is 50.
    const { result } = await run('BOSS', [0, 0, 0, 50, 0, 0, 3, 0, 9, 9, 9]);
    expect(result.joiningRatio).toBe(0);
  });

  it.each(ROLES)(
    'a %s counts every card in joiningsReach (a TL plus their onboarding clients) and the live rule',
    async (role) => {
      const { wheres } = await run(role);
      expect(wheres).toHaveLength(11);
      for (const where of wheres) {
        expect(where.AND[0]).toEqual(
          role === 'TL'
            ? {
                OR: [
                  joiningScope(caller(role)),
                  onboardingJoiningScope(caller(role)),
                ],
              }
            : joiningScope(caller(role)),
        );
        expect(where.AND[0]).toEqual(joiningsReach(caller(role)));
        expect(where.AND[1]).toEqual({ submission: LIVE_SUBMISSION });
      }
    },
  );

  it('Accounts reads no joining through the list scope, so every card is counted over the empty scope', async () => {
    const { wheres } = await run('ACCOUNTS', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(wheres).toHaveLength(11);
    for (const where of wheres) {
      expect(where.AND[0]).toEqual({ submission: { id: { in: [] } } });
    }
  });

  it('keeps the agency inside the scope builder, never as a loose filter, and never from the request', async () => {
    // The Owner's scope is the agency itself; the other roles narrow further inside it.
    const { wheres } = await run('BOSS');
    for (const where of wheres) {
      expect(JSON.stringify(where.AND.slice(2))).not.toContain('agencyId');
      expect(where.AND[0]).toEqual(joiningScope(caller('BOSS')));
    }
    expect(JSON.stringify(joiningScope(caller('BOSS')))).toContain(
      caller('BOSS').agencyId,
    );
  });

  it('only the Joined card holds JOINED_JOINING, and only the Pending card the Pending status', async () => {
    const { wheres } = await run('BOSS');
    const [today, pending, joined, dropped, week, notJoined, droppedMonth] =
      wheres;
    expect(joined.AND).toContainEqual(JOINED_JOINING);
    expect(wheres[8].AND).toContainEqual(JOINED_JOINING);
    for (const where of [
      today,
      pending,
      dropped,
      week,
      notJoined,
      droppedMonth,
    ]) {
      expect(where.AND).not.toContainEqual(JOINED_JOINING);
    }
    expect(pending.AND).toContainEqual(statusFilter('SCHEDULED'));
    expect(joined.AND).not.toContainEqual(statusFilter('SCHEDULED'));
    expect(dropped.AND).toContainEqual({ submission: { stage: 'DROPPED' } });
  });

  it('each card is the list where for the filter its view sends (same builder, so card = list total)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-12T06:00:00.000Z'));
    for (const role of ROLES) {
      const { wheres } = await run(role);
      const listWhere = async (over: Partial<ListJoiningsQuery>) => {
        const { prisma } = mock();
        await service(prisma).list(caller(role), query(over));
        return prisma.joining.count.mock.calls[0]?.[0].where;
      };
      expect(wheres[0]).toEqual(
        await listWhere({ from: '2026-11-12', to: '2026-11-12' }),
      );
      expect(wheres[1]).toEqual(await listWhere({ status: 'SCHEDULED' }));
      expect(wheres[2]).toEqual(
        await listWhere({ joined: true, month: '2026-11' }),
      );
      expect(wheres[3]).toEqual(await listWhere({ dropped: true }));
      // 12 Nov 2026 is a Thursday: this week is Mon 9 to Sun 15, last week 2 to 8.
      expect(wheres[4]).toEqual(
        await listWhere({ from: '2026-11-09', to: '2026-11-15' }),
      );
      expect(wheres[5]).toEqual(
        await listWhere({ status: 'NOT_JOINED', month: '2026-11' }),
      );
      expect(wheres[6]).toEqual(
        await listWhere({ status: 'DROPPED', month: '2026-11' }),
      );
      expect(wheres[7]).toEqual(
        await listWhere({ from: '2026-11-02', to: '2026-11-08' }),
      );
      expect(wheres[8]).toEqual(
        await listWhere({ joined: true, month: '2026-10' }),
      );
      expect(wheres[9]).toEqual(
        await listWhere({ status: 'NOT_JOINED', month: '2026-10' }),
      );
      expect(wheres[10]).toEqual(
        await listWhere({ status: 'DROPPED', month: '2026-10' }),
      );
    }
  });

  it('Today is one India day and the month is the India month', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-12T06:00:00.000Z'));
    const { wheres } = await run('BOSS');
    expect(wheres[0].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-11-12T00:00:00.000Z'),
        lt: new Date('2026-11-13T00:00:00.000Z'),
      },
    });
    expect(wheres[2].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
  });

  it('at 19:00 UTC on a month end it is already the next India day and month', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T19:00:00.000Z'));
    const { wheres } = await run('BOSS');
    expect(wheres[0].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-12-01T00:00:00.000Z'),
        lt: new Date('2026-12-02T00:00:00.000Z'),
      },
    });
    expect(wheres[2].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-12-01T00:00:00.000Z'),
        lt: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
  });

  it('just before India midnight (18:29 UTC) it is still the same day and month', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T18:29:59.000Z'));
    const { wheres } = await run('BOSS');
    expect(wheres[0].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-11-30T00:00:00.000Z'),
        lt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
    expect(wheres[2].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
  });

  it('crosses a year end: 19:00 UTC on 31 December is 1 January in India', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T19:00:00.000Z'));
    const { wheres } = await run('BOSS');
    expect(wheres[0].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2027-01-01T00:00:00.000Z'),
        lt: new Date('2027-01-02T00:00:00.000Z'),
      },
    });
    expect(wheres[2].AND).toContainEqual({
      joiningDate: {
        gte: new Date('2027-01-01T00:00:00.000Z'),
        lt: new Date('2027-02-01T00:00:00.000Z'),
      },
    });
  });

  it('adds no filter that would leave out archived rows differently from the list (the live rule covers archive)', async () => {
    const { wheres } = await run('BOSS');
    for (const where of wheres) {
      expect(where.AND).toContainEqual({ submission: LIVE_SUBMISSION });
    }
  });
});

describe('JoiningsService.counts: month switch and weeks (T-2463)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function wheresFor(month?: string) {
    const { prisma } = mock();
    await service(prisma).counts(caller('BOSS'), month ? { month } : undefined);
    return prisma.joining.count.mock.calls.map((c) => c[0].where);
  }
  const range = (gte: string, lt: string) => ({
    joiningDate: {
      gte: new Date(`${gte}T00:00:00.000Z`),
      lt: new Date(`${lt}T00:00:00.000Z`),
    },
  });

  it('counts the chosen month and the month before it; today and the week stay current', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-12T06:00:00.000Z'));
    const wheres = await wheresFor('2026-08');
    for (const i of [2, 5, 6]) {
      expect(wheres[i].AND).toContainEqual(range('2026-08-01', '2026-09-01'));
    }
    for (const i of [8, 9, 10]) {
      expect(wheres[i].AND).toContainEqual(range('2026-07-01', '2026-08-01'));
    }
    expect(wheres[0].AND).toContainEqual(range('2026-11-12', '2026-11-13'));
    expect(wheres[4].AND).toContainEqual(range('2026-11-09', '2026-11-16'));
  });

  it('defaults the month to the India month (19:00 UTC on 31 December is January in India)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T19:00:00.000Z'));
    const wheres = await wheresFor();
    expect(wheres[5].AND).toContainEqual(range('2027-01-01', '2027-02-01'));
    // The month before January 2027 is December 2026.
    expect(wheres[8].AND).toContainEqual(range('2026-12-01', '2027-01-01'));
    // Fri 1 Jan 2027: the week runs Mon 28 Dec to Sun 3 Jan, the one before from 21 Dec.
    expect(wheres[4].AND).toContainEqual(range('2026-12-28', '2027-01-04'));
    expect(wheres[7].AND).toContainEqual(range('2026-12-21', '2026-12-28'));
  });

  it('a chosen January compares with December of the year before', async () => {
    const wheres = await wheresFor('2027-01');
    expect(wheres[10].AND).toContainEqual(range('2026-12-01', '2027-01-01'));
  });

  it('a month ends before the first of the next (February in a non-leap year)', async () => {
    const wheres = await wheresFor('2027-02');
    expect(wheres[2].AND).toContainEqual(range('2027-02-01', '2027-03-01'));
    expect(wheres[8].AND).toContainEqual(range('2027-01-01', '2027-02-01'));
  });

  it('a Sunday belongs to the week that started the Monday before', async () => {
    vi.useFakeTimers();
    // Sun 15 Nov 2026, 10:00 India.
    vi.setSystemTime(new Date('2026-11-15T04:30:00.000Z'));
    const wheres = await wheresFor();
    expect(wheres[4].AND).toContainEqual(range('2026-11-09', '2026-11-16'));
    expect(wheres[7].AND).toContainEqual(range('2026-11-02', '2026-11-09'));
  });

  it('a Monday starts a new week, in India time (Sun 18:30 UTC is already Monday)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-15T18:30:00.000Z'));
    const wheres = await wheresFor();
    expect(wheres[0].AND).toContainEqual(range('2026-11-16', '2026-11-17'));
    expect(wheres[4].AND).toContainEqual(range('2026-11-16', '2026-11-23'));
    expect(wheres[7].AND).toContainEqual(range('2026-11-09', '2026-11-16'));
  });

  it('splits not joined and dropped by status so the two never overlap', async () => {
    const wheres = await wheresFor('2026-11');
    expect(wheres[5].AND).toContainEqual(statusFilter('NOT_JOINED'));
    expect(wheres[5].AND).not.toContainEqual(statusFilter('DROPPED'));
    expect(wheres[6].AND).toContainEqual(statusFilter('DROPPED'));
    expect(wheres[6].AND).not.toContainEqual(statusFilter('NOT_JOINED'));
  });
});

describe('JoiningsService.counts: one client (T-2562)', () => {
  const ofClient = { submission: { requirement: { clientId: 'cl-9' } } };

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'narrows all eleven counts to the client inside the reach of a %s',
    async (role) => {
      const { prisma } = mock();
      await service(prisma).counts(caller(role), {
        clientId: 'cl-9',
        month: '2026-08',
      });
      const wheres = prisma.joining.count.mock.calls.map((c) => c[0].where);
      expect(wheres).toHaveLength(11);
      for (const where of wheres) {
        // ANDed with the reach and the live rule: a client outside the scope counts nothing.
        expect(where.AND.slice(0, 2)).toEqual(
          joiningsWhere(caller(role), {}).AND,
        );
        expect(where.AND).toContainEqual(ofClient);
      }
      // A card equals the list total of its view with the same client.
      expect(wheres[2]).toEqual(
        joiningsWhere(caller(role), {
          joined: true,
          month: '2026-08',
          clientId: 'cl-9',
        }),
      );
    },
  );

  it('counts every client when none is named', async () => {
    const { prisma } = mock();
    await service(prisma).counts(caller('BOSS'), { month: '2026-08' });
    for (const [args] of prisma.joining.count.mock.calls) {
      expect(JSON.stringify(args.where)).not.toContain('clientId');
    }
  });
});

describe('joiningRatio (T-2463)', () => {
  it('is null when the month has no joined, not joined or dropped row', () => {
    expect(joiningRatio(0, 0, 0)).toBeNull();
  });

  it('rounds to a whole percent, half up', () => {
    expect(joiningRatio(2, 1, 0)).toBe(67);
    expect(joiningRatio(1, 3, 2)).toBe(17);
    expect(joiningRatio(1, 1, 0)).toBe(50);
    expect(joiningRatio(1, 7, 0)).toBe(13); // 12.5 -> 13
  });

  it('is 0 with no joined and 100 with only joined', () => {
    expect(joiningRatio(0, 1, 1)).toBe(0);
    expect(joiningRatio(4, 0, 0)).toBe(100);
  });
});

describe('previousMonthOf (T-2463)', () => {
  it('steps back one month, across a year end', () => {
    expect(previousMonthOf('2026-11')).toBe('2026-10');
    expect(previousMonthOf('2027-01')).toBe('2026-12');
    expect(previousMonthOf('2026-03')).toBe('2026-02');
  });
});

describe('joiningsWhere', () => {
  it('is the reach and the live rule alone for an empty query', () => {
    expect(joiningsWhere(caller('BOSS'), {})).toEqual({
      AND: [joiningsReach(caller('BOSS')), { submission: LIVE_SUBMISSION }],
    });
  });
});

describe('JoiningsService.changes', () => {
  const query = { page: 1, pageSize: 20 } as PaginationQuery;

  it('is 404 for a joining the caller cannot see, and reads no log', async () => {
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).changes(caller('RECRUITER'), JOINING, query),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.joiningChange.findMany).not.toHaveBeenCalled();
  });

  it("reads this joining's log newest first and shows the dates as YYYY-MM-DD", async () => {
    const { prisma } = mock();
    prisma.joiningChange.findMany.mockResolvedValue([
      {
        id: 'c2',
        fromDate: D0,
        toDate: new Date('2026-11-09T00:00:00.000Z'),
        note: 'Notice period',
        changedBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-10-25T05:00:00.000Z'),
      },
      {
        id: 'c1',
        fromDate: null,
        toDate: D0,
        note: null,
        changedBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-10-20T05:00:00.000Z'),
      },
    ]);
    prisma.joiningChange.count.mockResolvedValue(2);
    const page = await service(prisma).changes(caller(), JOINING, query);
    expect(prisma.joiningChange.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { joiningId: JOINING },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(page.total).toBe(2);
    expect(page.items.map((i) => [i.fromDate, i.toDate])).toEqual([
      ['2026-11-02', '2026-11-09'],
      [null, '2026-11-02'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// The Joined tab and the EMP ID (T-2361, D-22361).
// ---------------------------------------------------------------------------------------------

describe('JoiningsService.list: the Joined tab (T-2361)', () => {
  const query = (over: Partial<ListJoiningsQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListJoiningsQuery;
  const joinedRow = () => {
    const row = joiningRow(D0, 120_000_000);
    row.submission.stage = 'JOINED';
    row.employeeCode = 'EMP-0042';
    return row;
  };
  const MOVE = {
    submissionId: SUBMISSION,
    changedBy: { id: 'tl', name: 'Deepa TL' },
    createdAt: new Date('2026-11-02T06:30:00.000Z'),
  };

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'joined=true adds JOINED_JOINING next to the %s scope and the live rule, for rows and count',
    async (role) => {
      const { prisma } = mock();
      await service(prisma).list(caller(role), query({ joined: true }));
      const findMany = prisma.joining.findMany.mock.calls[0]?.[0];
      expect(findMany.where.AND).toEqual([
        joiningsReach(caller(role)),
        { submission: LIVE_SUBMISSION },
        JOINED_JOINING,
      ]);
      expect(prisma.joining.count.mock.calls[0]?.[0].where).toEqual(
        findMany.where,
      );
    },
  );

  it('joined=false or left out adds no Joined filter', async () => {
    const { prisma } = mock();
    await service(prisma).list(caller('BOSS'), query({ joined: false }));
    expect(prisma.joining.findMany.mock.calls[0]?.[0].where.AND).toHaveLength(
      2,
    );
  });

  it('maps the EMP ID, the CTC, the replacement days and who confirmed the joining when', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joinedRow()]);
    prisma.joining.count.mockResolvedValue(1);
    prisma.submissionStageChange.findMany.mockResolvedValue([MOVE]);
    const page = await service(prisma).list(
      caller('MANAGER'),
      query({ joined: true }),
    );
    expect(page.items[0]).toMatchObject({
      employeeCode: 'EMP-0042',
      annualCtcPaise: 120_000_000,
      replacementDays: 90,
      joinedConfirmation: {
        by: { id: 'tl', name: 'Deepa TL' },
        at: '2026-11-02T06:30:00.000Z',
      },
    });
    // The snapshot and the live JD fields are read, never returned.
    expect(page.items[0]).not.toHaveProperty('rateSnapshotAt');
    expect(page.items[0]).not.toHaveProperty('rateReplacementDays');
    expect(page.items[0].submission.requirement).not.toHaveProperty(
      'approvalStatus',
    );
    // The latest move to Joined of each submission on the page, one query.
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith({
      where: { submissionId: { in: [SUBMISSION] }, toStage: 'JOINED' },
      distinct: ['submissionId'],
      orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        submissionId: true,
        changedBy: { select: { id: true, name: true } },
        createdAt: true,
      },
    });
  });

  it('reads no confirmation for rows not at Joined, and gives null', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    const page = await service(prisma).list(caller('BOSS'), query());
    // Only the row's Date reads the stage log (T-2515).
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ toStage: 'JOINED' }),
      }),
    );
    expect(page.items[0].joinedConfirmation).toBeNull();
    expect(page.items[0].employeeCode).toBeNull();
  });

  it('gives a null confirmation to a Joined row whose move is not found', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joinedRow()]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].joinedConfirmation).toBeNull();
  });

  it('takes the snapshot replacement days over the live JD once at Joined', async () => {
    const { prisma } = mock();
    const row = joinedRow();
    row.rateSnapshotAt = new Date('2026-11-02T06:30:00.000Z');
    row.rateReplacementDays = 60;
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].replacementDays).toBe(60);
  });

  it('a snapshot with no days stays null, never falling back to the live JD', async () => {
    const { prisma } = mock();
    const row = joinedRow();
    row.rateSnapshotAt = new Date('2026-11-02T06:30:00.000Z');
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].replacementDays).toBeNull();
  });

  it('gives no replacement days from a JD that is not approved', async () => {
    const { prisma } = mock();
    const row = joinedRow();
    row.submission.requirement.approvalStatus = 'PENDING';
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].replacementDays).toBeNull();
  });

  it('selects the replacement days only for a role that may read them, and gives a Recruiter null', async () => {
    expect(joiningSelect(caller('RECRUITER')).rateReplacementDays).toBe(false);
    expect(
      joiningSelect(caller('RECRUITER')).submission.select.requirement.select
        .replacementDays,
    ).toBe(false);
    for (const role of ['BOSS', 'MANAGER', 'TL'] as const) {
      expect(joiningSelect(caller(role)).rateReplacementDays).toBe(true);
    }
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joinedRow()]);
    const page = await service(prisma).list(caller('RECRUITER'), query());
    expect(prisma.joining.findMany.mock.calls[0]?.[0].select).toEqual(
      joiningSelect(caller('RECRUITER')),
    );
    expect(page.items[0].replacementDays).toBeNull();
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'a %s reads the latest payout status of each joining in their payout scope',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([joinedRow()]);
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: JOINING, status: 'PAID' },
      ]);
      const page = await service(prisma).list(caller(role), query());
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { joiningId: { in: [JOINING] } },
            vendorPayoutScope(caller(role)),
          ],
        },
        distinct: ['joiningId'],
        orderBy: [{ joiningId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { joiningId: true, status: true, holdReason: true },
      });
      expect(page.items[0].payoutStatus).toBe('PAID');
    },
  );

  it('gives null when the joining has no payout the caller may read', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joinedRow()]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0]).toHaveProperty('payoutStatus', null);
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s reads no payout and the response leaves the key out (D-22361)',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([joinedRow()]);
      const page = await service(prisma).list(caller(role), query());
      expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
      expect(page.items[0]).not.toHaveProperty('payoutStatus');
    },
  );

  it('reads nothing more for an empty page', async () => {
    const { prisma } = mock();
    await service(prisma).list(caller('BOSS'), query({ joined: true }));
    expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
  });

  it('readsPayoutStatus is exactly VENDOR_PAYOUT_READ_ROLES', () => {
    expect(
      (['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const).filter(
        readsPayoutStatus,
      ),
    ).toEqual(['BOSS', 'MANAGER', 'ACCOUNTS']);
  });
});

describe('JoiningsService.update: EMP ID (T-2361)', () => {
  const withCode = (code: string | null) => {
    const row = joiningRow();
    row.employeeCode = code;
    return row;
  };

  it('writes the code, guarded by the one read, and logs from and to with the caller in the same transaction', async () => {
    const { prisma, tx, order } = mock();
    await service(prisma).update(
      caller('RECRUITER'),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', employeeCode: 'EMP-0042' }),
    );
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: { id: JOINING, joiningDate: D0, employeeCode: null },
      data: expect.objectContaining({ employeeCode: 'EMP-0042' }),
    });
    expect(tx.joiningEmployeeCodeChange.create).toHaveBeenCalledWith({
      data: {
        joiningId: JOINING,
        fromCode: null,
        toCode: 'EMP-0042',
        changedById: ME,
      },
    });
    expect(order).toEqual(['update joining', 'emp id log']);
    // An EMP ID alone keeps the date: no date log row.
    expect(tx.joiningChange.create).not.toHaveBeenCalled();
  });

  it('clears the code with null and logs it', async () => {
    const { prisma, tx } = mock({ current: withCode('EMP-0042') });
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', employeeCode: null }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { employeeCode: 'EMP-0042' },
      data: { employeeCode: null },
    });
    expect(tx.joiningEmployeeCodeChange.create).toHaveBeenCalledWith({
      data: {
        joiningId: JOINING,
        fromCode: 'EMP-0042',
        toCode: null,
        changedById: ME,
      },
    });
  });

  it('refuses the same code alone, and writes nothing', async () => {
    const { prisma, tx } = mock({ current: withCode('EMP-0042') });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', employeeCode: 'EMP-0042' }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the code and writes no EMP ID row when the body leaves it out or repeats it', async () => {
    const { prisma, tx } = mock({ current: withCode('EMP-0042') });
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ employeeCode: 'EMP-0042' }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).not.toHaveProperty(
      'employeeCode',
    );
    expect(tx.joiningEmployeeCodeChange.create).not.toHaveBeenCalled();
  });

  it('is 404 for a joining outside the write scope, and writes nothing', async () => {
    const { prisma, tx } = mock({ current: null });
    await expect(
      service(prisma).update(
        caller('TL'),
        JOINING,
        updateDto({ employeeCode: 'EMP-0042' }),
      ),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].where.AND[1]).toEqual(
      joiningsReach(caller('TL'), true),
    );
    expect(tx.joiningEmployeeCodeChange.create).not.toHaveBeenCalled();
  });

  it('is 409 when the code changed between the read and the write, and logs nothing', async () => {
    const { prisma, tx } = mock({ updated: 0 });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', employeeCode: 'EMP-0042' }),
      ),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE));
    expect(tx.joiningEmployeeCodeChange.create).not.toHaveBeenCalled();
  });
});

describe('JoiningsService.list: the Dropped tab (T-2362)', () => {
  const query = (over: Partial<ListJoiningsQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListJoiningsQuery;
  const OTHER_JOINING = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const OTHER_SUBMISSION = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  /** Joined on 2 Nov 2026 with 90 replacement days (the period ends 31 Jan 2027). */
  const droppedRow = (
    droppedOn: Date | null = new Date('2026-11-20T00:00:00.000Z'),
    everJoined = true,
  ) => {
    const row = joiningRow();
    row.submission.stage = 'DROPPED';
    row.submission._count = { stageChanges: everJoined ? 1 : 0 };
    return {
      ...row,
      droppedOn,
      activeSince: null,
      submission: { ...row.submission, rejectionReason: { label: 'Offer' } },
    };
  };
  const beforeJoining = () => {
    const row = droppedRow(new Date('2026-10-28T00:00:00.000Z'), false);
    return {
      ...row,
      id: OTHER_JOINING,
      submission: { ...row.submission, id: OTHER_SUBMISSION },
    };
  };

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'dropped=true adds the Dropped stage next to the %s reach and the live rule, for rows and count',
    async (role) => {
      const { prisma } = mock();
      await service(prisma).list(caller(role), query({ dropped: true }));
      const findMany = prisma.joining.findMany.mock.calls[0]?.[0];
      expect(findMany.where.AND).toEqual([
        joiningsReach(caller(role)),
        { submission: LIVE_SUBMISSION },
        { submission: { stage: 'DROPPED' } },
      ]);
      expect(prisma.joining.count.mock.calls[0]?.[0].where).toEqual(
        findMany.where,
      );
    },
  );

  it('a Recruiter reads only their own placements, a TL also their onboarding clients, Accounts none', async () => {
    for (const role of ['RECRUITER', 'TL', 'ACCOUNTS'] as const) {
      const { prisma } = mock();
      await service(prisma).list(caller(role), query({ dropped: true }));
      const reach = prisma.joining.findMany.mock.calls[0]?.[0].where.AND[0];
      if (role === 'TL') {
        expect(reach).toEqual({
          OR: [
            joiningScope(caller('TL')),
            onboardingJoiningScope(caller('TL')),
          ],
        });
      } else {
        expect(reach).toEqual(joiningScope(caller(role)));
      }
    }
    expect(joiningScope(caller('ACCOUNTS'))).toEqual({
      submission: { id: { in: [] } },
    });
  });

  it('does not ask for a drop before or after joining: both are listed (no stage-log filter)', async () => {
    const { prisma } = mock();
    await service(prisma).list(caller('BOSS'), query({ dropped: true }));
    const where = prisma.joining.findMany.mock.calls[0]?.[0].where;
    expect(JSON.stringify(where)).not.toContain('stageChanges');
  });

  it('dropped=false or left out adds no Dropped filter and keeps the soonest-first order', async () => {
    const { prisma } = mock();
    await service(prisma).list(caller('BOSS'), query({ dropped: false }));
    const findMany = prisma.joining.findMany.mock.calls[0]?.[0];
    expect(findMany.where.AND).toHaveLength(2);
    expect(findMany.orderBy).toEqual([{ joiningDate: 'asc' }, { id: 'asc' }]);
  });

  it('pages on the server, latest drop day first and a drop with no day last', async () => {
    const { prisma } = mock();
    await service(prisma).list(
      caller('BOSS'),
      query({ dropped: true, page: 2, pageSize: 5 }),
    );
    expect(prisma.joining.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 5,
      take: 5,
      orderBy: [
        { droppedOn: { sort: 'desc', nulls: 'last' } },
        { joiningDate: 'desc' },
        { id: 'asc' },
      ],
    });
  });

  it('lists a drop before joining and a drop after joining, each with its previous stage from the stage log', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([droppedRow(), beforeJoining()]);
    prisma.joining.count.mockResolvedValue(2);
    prisma.submissionStageChange.findMany.mockResolvedValue([
      { submissionId: SUBMISSION, fromStage: 'JOINED' },
      { submissionId: OTHER_SUBMISSION, fromStage: 'SELECTED' },
    ]);
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ dropped: true }),
    );
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      status: 'DROPPED',
      droppedAfterJoining: true,
      previousStage: 'JOINED',
      droppedOn: '2026-11-20',
      dropReason: 'Offer',
      recruiter: { id: ME, name: 'Deepa' },
      vendor: null,
      submission: {
        requirement: { title: 'Developer', client: { name: 'Deepa Pvt Ltd' } },
      },
    });
    expect(page.items[1]).toMatchObject({
      status: 'NOT_JOINED',
      droppedAfterJoining: false,
      previousStage: 'SELECTED',
      droppedOn: '2026-10-28',
    });
    // The latest move to Dropped of each dropped submission on the page, one query.
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith({
      where: {
        submissionId: { in: [SUBMISSION, OTHER_SUBMISSION] },
        toStage: 'DROPPED',
      },
      distinct: ['submissionId'],
      orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { submissionId: true, fromStage: true },
    });
  });

  it('gives a null previous stage when no move to Dropped is logged, or the first stage had none', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([droppedRow(), beforeJoining()]);
    prisma.submissionStageChange.findMany.mockResolvedValue([
      { submissionId: SUBMISSION, fromStage: null },
    ]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items.map((i) => i.previousStage)).toEqual([null, null]);
  });

  it('reads no drop log and no case for rows not at Dropped, and gives them null', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ toStage: 'DROPPED' }),
      }),
    );
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
    expect(page.items[0]).toMatchObject({
      previousStage: null,
      replacementRequired: null,
    });
  });

  it('replacement is required when a case that is not cancelled exists, even outside the period', async () => {
    const { prisma } = mock();
    const late = droppedRow(new Date('2027-03-01T00:00:00.000Z'));
    prisma.joining.findMany.mockResolvedValue([late]);
    prisma.replacementCase.findMany.mockResolvedValue([
      { originalJoiningId: JOINING },
    ]);
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ dropped: true }),
    );
    expect(prisma.replacementCase.findMany).toHaveBeenCalledWith({
      where: {
        originalJoiningId: { in: [JOINING] },
        status: { not: 'CANCELLED' },
      },
      select: { originalJoiningId: true },
    });
    expect(page.items[0].replacementRequired).toBe(true);
  });

  it.each([
    ['on the joining day', '2026-11-02', true],
    ['inside the period', '2026-11-20', true],
    ['on the last day of the period', '2027-01-31', true],
    ['the day after the period', '2027-02-01', false],
    ['before the joining date', '2026-10-28', false],
  ])('with no case, a drop %s is %s', async (_label, day, required) => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([
      droppedRow(new Date(`${day}T00:00:00.000Z`)),
    ]);
    const page = await service(prisma).list(caller('MANAGER'), query());
    expect(page.items[0].replacementRequired).toBe(required);
  });

  it('with no case, no drop day or no approved replacement days owes none', async () => {
    const { prisma } = mock();
    const noDay = droppedRow(null);
    const noDays = droppedRow();
    noDays.submission.requirement.approvalStatus = 'PENDING';
    prisma.joining.findMany.mockResolvedValue([noDay, noDays]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items.map((i) => i.replacementRequired)).toEqual([
      false,
      false,
    ]);
  });

  it('uses the Joined snapshot days for the period, not the live JD', async () => {
    const { prisma } = mock();
    const row = droppedRow(new Date('2026-11-20T00:00:00.000Z'));
    row.rateSnapshotAt = new Date('2026-11-02T06:30:00.000Z');
    row.rateReplacementDays = 10;
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].replacementRequired).toBe(false);
  });

  it('a Recruiter, who may not read replacement days, gets true from a case and false for a candidate who never joined (T-2508)', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([droppedRow(), beforeJoining()]);
    prisma.replacementCase.findMany.mockResolvedValue([
      { originalJoiningId: JOINING },
    ]);
    const page = await service(prisma).list(
      caller('RECRUITER'),
      query({ dropped: true }),
    );
    expect(page.items.map((i) => i.replacementRequired)).toEqual([true, false]);
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'a %s reads the vendor payout hold and the held incentives in their own scopes',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([
        droppedRow(),
        beforeJoining(),
      ]);
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: JOINING, status: 'DUE', holdReason: 'Dropped in period' },
      ]);
      prisma.incentive.findMany.mockResolvedValue([
        { joiningId: JOINING, holdReason: 'Candidate dropped' },
        { joiningId: OTHER_JOINING, holdReason: 'Candidate dropped' },
      ]);
      const page = await service(prisma).list(
        caller(role),
        query({ dropped: true }),
      );
      expect(prisma.incentive.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { joiningId: { in: [JOINING, OTHER_JOINING] } },
            { heldAt: { not: null } },
            incentiveScope(caller(role)),
          ],
        },
        distinct: ['joiningId'],
        orderBy: [{ joiningId: 'asc' }, { heldAt: 'desc' }, { id: 'desc' }],
        select: { joiningId: true, holdReason: true },
      });
      expect(page.items[0].payoutHold).toEqual({
        vendorPayoutHeld: true,
        incentiveHeld: true,
        reason: 'Dropped in period',
      });
      expect(page.items[1].payoutHold).toEqual({
        vendorPayoutHeld: false,
        incentiveHeld: true,
        reason: 'Candidate dropped',
      });
    },
  );

  it('says nothing is held when there is no held payout or incentive', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([droppedRow()]);
    prisma.vendorPayout.findMany.mockResolvedValue([
      { joiningId: JOINING, status: 'DUE', holdReason: null },
    ]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].payoutHold).toEqual({
      vendorPayoutHeld: false,
      incentiveHeld: false,
      reason: null,
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s reads no payout or incentive hold and the response leaves the key out (D-22362)',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([droppedRow()]);
      const page = await service(prisma).list(
        caller(role),
        query({ dropped: true }),
      );
      expect(prisma.incentive.findMany).not.toHaveBeenCalled();
      expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
      expect(page.items[0]).not.toHaveProperty('payoutHold');
    },
  );

  it('an empty page reads nothing more and answers items [] with total 0', async () => {
    const { prisma } = mock();
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ dropped: true }),
    );
    // The Owner also gets the filter totals (T-2484): zero for a filter with no billable joining.
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      clientFeeTotalPaise: 0,
      vendorPayoutTotalPaise: 0,
      recruiterPayoutTotalPaise: 0,
      moneyTotalCapped: false,
    });
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
    expect(prisma.incentive.findMany).not.toHaveBeenCalled();
  });

  it('a page past the end answers items [] with the real total', async () => {
    const { prisma } = mock();
    prisma.joining.count.mockResolvedValue(3);
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ dropped: true, page: 9, pageSize: 20 }),
    );
    expect(prisma.joining.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 160,
      take: 20,
    });
    expect(page).toEqual({
      items: [],
      total: 3,
      page: 9,
      pageSize: 20,
      clientFeeTotalPaise: 0,
      vendorPayoutTotalPaise: 0,
      recruiterPayoutTotalPaise: 0,
      moneyTotalCapped: false,
    });
  });
});

describe('replacementRequired (T-2362)', () => {
  it('a case answers true whatever the caller may see', () => {
    expect(
      replacementRequired(true, true, false, '2026-11-02', null, null),
    ).toBe(true);
  });

  it('without a case and without the days it is not known (null)', () => {
    expect(
      replacementRequired(false, true, false, '2026-11-02', '2026-11-03', 90),
    ).toBeNull();
  });

  it('without a case it follows the replacement period, both ends included', () => {
    expect(
      replacementRequired(false, true, true, '2026-11-02', '2026-11-02', 0),
    ).toBe(true);
    expect(
      replacementRequired(false, true, true, '2026-11-02', '2026-11-03', 0),
    ).toBe(false);
    expect(
      replacementRequired(false, true, true, '2026-11-02', '2026-11-30', null),
    ).toBe(false);
  });

  it('owes none to a client whose candidate never joined, whatever the planned dates or the caller (T-2508)', () => {
    expect(
      replacementRequired(false, false, true, '2026-11-02', '2026-11-20', 90),
    ).toBe(false);
    expect(
      replacementRequired(false, false, false, '2026-11-02', '2026-11-20', 90),
    ).toBe(false);
  });
});

describe('the billable flag of a joinings row (T-2508, D-22508a)', () => {
  const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;

  it('is the rule of the filter total: the selection for a per-selection client, else a billable joining', () => {
    expect(FEE_BILLABLE_JOINING).toEqual({
      OR: [
        {
          AND: [
            {
              submission: {
                requirement: { client: { feeModel: { not: 'PER_SELECTION' } } },
              },
            },
            BILLABLE_JOINING,
          ],
        },
        { submission: SELECTION_BILLABLE },
      ],
    });
  });

  it('reads the page ids under the rule it is given', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([{ id: 'j-1' }]);
    const ids = await billableJoiningIds(
      prisma as unknown as PrismaService,
      ['j-1', 'j-2'],
      FEE_BILLABLE_JOINING,
    );
    expect(ids).toEqual(new Set(['j-1']));
    expect(prisma.joining.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['j-1', 'j-2'] } }, FEE_BILLABLE_JOINING] },
      select: { id: true },
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets no flag, as no money, and the read is not made',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([joiningRow()]);
      const page = await service(prisma).list(caller(role), query);
      expect(page.items[0]).not.toHaveProperty('billable');
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
    },
  );
});

describe('payoutHoldOf (T-2362)', () => {
  it('prefers the vendor payout hold reason over the incentive one', () => {
    expect(
      payoutHoldOf(
        { status: 'DUE', holdReason: 'Vendor' },
        { held: true, reason: 'Incentive' },
      ),
    ).toEqual({
      vendorPayoutHeld: true,
      incentiveHeld: true,
      reason: 'Vendor',
    });
  });

  it('a missing payout with no held incentive holds nothing', () => {
    expect(payoutHoldOf(undefined, { held: false, reason: null })).toEqual({
      vendorPayoutHeld: false,
      incentiveHeld: false,
      reason: null,
    });
  });
});

describe('JoiningsService.update: drop day of a drop after joining (T-2365)', () => {
  const NOW = new Date('2026-11-26T06:00:00.000Z');
  const dropped = (droppedOn: Date | null) => {
    const row = joiningRow();
    return {
      ...row,
      activeSince: null,
      droppedOn,
      submission: { ...row.submission, stage: 'DROPPED' },
    };
  };
  const withDropLog = (m: ReturnType<typeof mock>) => {
    Object.assign(m.tx, {
      joiningDropChange: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([]),
    });
    return m;
  };

  beforeEach(() => vi.mocked(onDropAfterJoining).mockClear());

  it('calls the hook once in the transaction when the drop day moves, by the caller', async () => {
    const { prisma, tx } = withDropLog(
      mock({
        current: dropped(
          new Date('2027-03-01T00:00:00.000Z'),
        ) as unknown as ReturnType<typeof joiningRow>,
      }),
    );
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', droppedOn: '2026-11-20' }),
      NOW,
    );
    expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
    expect(onDropAfterJoining).toHaveBeenCalledWith(tx, {
      submissionId: SUBMISSION,
      changedById: ME,
      trigger: 'DROP_DAY',
      now: NOW,
    });
  });

  it('does not call it when the drop day stays the same', async () => {
    const { prisma } = withDropLog(
      mock({
        current: dropped(
          new Date('2026-11-20T00:00:00.000Z'),
        ) as unknown as ReturnType<typeof joiningRow>,
      }),
    );
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({
        joiningDate: '2026-11-02',
        droppedOn: '2026-11-20',
        lastWorkingDay: '2026-10-31',
      }),
      NOW,
    );
    expect(onDropAfterJoining).not.toHaveBeenCalled();
  });

  it('does not call it for a change that is not the drop day', async () => {
    const { prisma } = mock();
    await service(prisma).update(caller(), JOINING, updateDto(), NOW);
    expect(onDropAfterJoining).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// R2-19: the active day and the drop day of a PATCH (T-2061), the filters and the write reach.
// ---------------------------------------------------------------------------------------------

describe('JoiningsService.update: active day and drop day (statusDay)', () => {
  /** 06 Dec 2026, 10:00 India. */
  const NOW = new Date('2026-12-06T04:30:00.000Z');
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

  /** A joining of 2 Nov 2026 at `stage`, with the given active and drop days. */
  const at = (
    stage: string,
    days: { activeSince?: Date | null; droppedOn?: Date | null } = {},
  ) => {
    const row = joiningRow();
    return {
      ...row,
      activeSince: days.activeSince ?? null,
      droppedOn: days.droppedOn ?? null,
      submission: { ...row.submission, stage },
    } as unknown as ReturnType<typeof joiningRow>;
  };
  const withLogs = (m: ReturnType<typeof mock>) => {
    Object.assign(m.tx, {
      joiningActiveChange: { create: vi.fn().mockResolvedValue({}) },
      joiningDropChange: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([]),
    });
    return m as ReturnType<typeof mock> & {
      tx: {
        joiningActiveChange: { create: ReturnType<typeof vi.fn> };
        joiningDropChange: { create: ReturnType<typeof vi.fn> };
      };
    };
  };
  const dto = (over: Partial<UpdateDto>) =>
    updateDto({ joiningDate: '2026-11-02', ...over });

  beforeEach(() => vi.mocked(onDropAfterJoining).mockClear());

  describe('active day', () => {
    it.each(['SELECTED', 'DROPPED'])(
      'is refused with 400 when the candidate is at %s, and nothing is written',
      async (stage) => {
        const m = withLogs(mock({ current: at(stage) }));
        await expect(
          service(m.prisma).update(
            caller(),
            JOINING,
            dto({ activeSince: '2026-11-10' }),
            NOW,
          ),
        ).rejects.toThrow(new BadRequestException(ACTIVE_NOT_JOINED));
        expect(m.prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('is refused even to clear it while the candidate is not Joined', async () => {
      const m = withLogs(mock({ current: at('SELECTED') }));
      await expect(
        service(m.prisma).update(
          caller(),
          JOINING,
          dto({ activeSince: null }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(ACTIVE_NOT_JOINED));
    });

    it('sets the day at Joined, guarded by the day read, and logs it from nothing', async () => {
      const m = withLogs(mock({ current: at('JOINED') }));
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ activeSince: '2026-11-10' }),
        NOW,
      );
      const call = m.tx.joining.updateMany.mock.calls[0]?.[0];
      expect(call.where).toEqual({
        id: JOINING,
        joiningDate: D0,
        activeSince: null,
        droppedOn: null,
        employeeCode: null,
      });
      expect(call.data.activeSince).toEqual(day('2026-11-10'));
      expect(m.tx.joiningActiveChange.create).toHaveBeenCalledWith({
        data: {
          joiningId: JOINING,
          fromDate: null,
          toDate: day('2026-11-10'),
          changedById: ME,
        },
      });
      expect(m.tx.joiningChange.create).not.toHaveBeenCalled();
      expect(m.tx.joiningDropChange.create).not.toHaveBeenCalled();
    });

    it('clears the day with null at Joined and logs from the old day to nothing', async () => {
      const m = withLogs(
        mock({ current: at('JOINED', { activeSince: day('2026-11-10') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ activeSince: null }),
        NOW,
      );
      expect(m.tx.joining.updateMany.mock.calls[0]?.[0].data.activeSince).toBe(
        null,
      );
      expect(m.tx.joiningActiveChange.create).toHaveBeenCalledWith({
        data: {
          joiningId: JOINING,
          fromDate: day('2026-11-10'),
          toDate: null,
          changedById: ME,
        },
      });
    });

    it('keeps the day and writes no active row when the field is left out', async () => {
      const m = withLogs(
        mock({ current: at('JOINED', { activeSince: day('2026-11-10') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ lastWorkingDay: '2026-10-31' }),
        NOW,
      );
      expect(
        m.tx.joining.updateMany.mock.calls[0]?.[0].data.activeSince,
      ).toEqual(day('2026-11-10'));
      expect(m.tx.joiningActiveChange.create).not.toHaveBeenCalled();
    });

    it('refuses a day before the joining date, and accepts the joining date itself', async () => {
      const early = withLogs(mock({ current: at('JOINED') }));
      await expect(
        service(early.prisma).update(
          caller(),
          JOINING,
          dto({ activeSince: '2026-11-01' }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(ACTIVE_BEFORE_JOINING));
      expect(early.prisma.$transaction).not.toHaveBeenCalled();
      const same = withLogs(mock({ current: at('JOINED') }));
      await service(same.prisma).update(
        caller(),
        JOINING,
        dto({ activeSince: '2026-11-02' }),
        NOW,
      );
      expect(same.tx.joiningActiveChange.create).toHaveBeenCalledTimes(1);
    });

    it('refuses a day in the future, and accepts today in India time', async () => {
      const future = withLogs(mock({ current: at('JOINED') }));
      await expect(
        service(future.prisma).update(
          caller(),
          JOINING,
          dto({ activeSince: '2026-12-07' }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(STATUS_DAY_IN_FUTURE));
      const today = withLogs(mock({ current: at('JOINED') }));
      await service(today.prisma).update(
        caller(),
        JOINING,
        dto({ activeSince: '2026-12-06' }),
        NOW,
      );
      expect(today.tx.joiningActiveChange.create).toHaveBeenCalledTimes(1);
    });

    it('reads "today" as the India day: 20:00 UTC on 5 Dec is already 6 Dec', async () => {
      const late = new Date('2026-12-05T20:00:00.000Z');
      const m = withLogs(mock({ current: at('JOINED') }));
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ activeSince: '2026-12-06' }),
        late,
      );
      expect(m.tx.joiningActiveChange.create).toHaveBeenCalledTimes(1);
      await expect(
        service(withLogs(mock({ current: at('JOINED') })).prisma).update(
          caller(),
          JOINING,
          dto({ activeSince: '2026-12-07' }),
          late,
        ),
      ).rejects.toThrow(new BadRequestException(STATUS_DAY_IN_FUTURE));
    });
  });

  describe('drop day', () => {
    it.each(['JOINED', 'SELECTED'])(
      'cannot be set while the candidate is at %s',
      async (stage) => {
        const m = withLogs(mock({ current: at(stage) }));
        await expect(
          service(m.prisma).update(
            caller(),
            JOINING,
            dto({ droppedOn: '2026-12-05' }),
            NOW,
          ),
        ).rejects.toThrow(new BadRequestException(DROP_DATE_NOT_DROPPED));
        expect(m.prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('cannot be cleared while the candidate is not Dropped', async () => {
      const m = withLogs(mock({ current: at('JOINED') }));
      await expect(
        service(m.prisma).update(
          caller(),
          JOINING,
          dto({ droppedOn: null }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_NOT_DROPPED));
    });

    it('cannot be cleared on a Dropped candidate, and nothing is written', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await expect(
        service(m.prisma).update(
          caller(),
          JOINING,
          dto({ droppedOn: null }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_NOT_CLEARED));
      expect(m.prisma.$transaction).not.toHaveBeenCalled();
      expect(m.tx.joining.updateMany).not.toHaveBeenCalled();
    });

    it('cannot be in the future, but today is accepted', async () => {
      const future = withLogs(mock({ current: at('DROPPED') }));
      await expect(
        service(future.prisma).update(
          caller(),
          JOINING,
          dto({ droppedOn: '2026-12-07' }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(STATUS_DAY_IN_FUTURE));
      const today = withLogs(mock({ current: at('DROPPED') }));
      await service(today.prisma).update(
        caller(),
        JOINING,
        dto({ droppedOn: '2026-12-06' }),
        NOW,
      );
      expect(today.tx.joiningDropChange.create).toHaveBeenCalledTimes(1);
    });

    it('logs a new drop day from the old one and runs the drop-after-joining hook in the transaction', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ droppedOn: '2026-12-03' }),
        NOW,
      );
      expect(m.tx.joining.updateMany.mock.calls[0]?.[0].where).toMatchObject({
        droppedOn: day('2026-12-01'),
      });
      expect(m.tx.joiningDropChange.create).toHaveBeenCalledWith({
        data: {
          joiningId: JOINING,
          fromDate: day('2026-12-01'),
          toDate: day('2026-12-03'),
          changedById: ME,
        },
      });
      expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
      expect(onDropAfterJoining).toHaveBeenCalledWith(m.tx, {
        submissionId: SUBMISSION,
        changedById: ME,
        trigger: 'DROP_DAY',
        now: NOW,
      });
    });

    it('moves the vendor payout to the new joining date before it weighs the corrected drop day (the payout audit)', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      const calls: string[] = [];
      Object.assign(m.tx, {
        $queryRaw: vi.fn(async (sql: TemplateStringsArray, id: string) => {
          expect(sql.join('?')).toContain('"replacement_cases"');
          expect(id).toBe(SUBMISSION);
          calls.push('lock case');
          return [];
        }),
      });
      m.tx.vendorPayout.findMany.mockImplementation(async () => {
        calls.push('move payout');
        return [];
      });
      vi.mocked(onDropAfterJoining).mockImplementationOnce(async () => {
        calls.push('drop hook');
        return null;
      });
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ joiningDate: '2026-11-05', droppedOn: '2026-12-03' }),
        NOW,
      );
      // The case before any payout, so a link at the same moment is seen (T-2546).
      expect(calls).toEqual(['lock case', 'move payout', 'drop hook']);
      expect(m.tx.joiningChange.create).toHaveBeenCalledTimes(1);
      expect(m.tx.joiningDropChange.create).toHaveBeenCalledTimes(1);
    });

    it('weighs the drop again when only the joining date of a dropped candidate moves; no drop row', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ joiningDate: '2026-11-05' }),
        NOW,
      );
      expect(m.tx.joiningDropChange.create).not.toHaveBeenCalled();
      expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
      expect(onDropAfterJoining).toHaveBeenCalledWith(m.tx, {
        submissionId: SUBMISSION,
        changedById: ME,
        trigger: 'DROP_DAY',
        now: NOW,
      });
    });

    it('calls no drop hook when the joining date of a candidate with no drop day moves', async () => {
      const m = withLogs(mock({ current: at('JOINED') }));
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ joiningDate: '2026-11-05' }),
        NOW,
      );
      expect(onDropAfterJoining).not.toHaveBeenCalled();
    });

    it("recomputes the paid payout's in-period stamp on the corrected day: cleared, then set where the period holds it", async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ droppedOn: '2026-12-03' }),
        NOW,
      );
      const calls = m.tx.vendorPayout.updateMany.mock.calls.map((c) => c[0]);
      expect(calls).toEqual([
        {
          where: { joiningId: JOINING, droppedInPeriodOn: { not: null } },
          data: { droppedInPeriodOn: null },
        },
        {
          where: {
            joiningId: JOINING,
            status: { not: 'CANCELLED' },
            paidPaise: { gt: 0 },
            replacementEndsOn: { gte: day('2026-12-03') },
          },
          data: { droppedInPeriodOn: day('2026-12-03') },
        },
      ]);
    });

    it('logs the first drop day from nothing', async () => {
      const m = withLogs(mock({ current: at('DROPPED') }));
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ droppedOn: '2026-12-03' }),
        NOW,
      );
      expect(
        m.tx.joiningDropChange.create.mock.calls[0]?.[0].data.fromDate,
      ).toBeNull();
    });

    it('writes no drop row and no hook call when the day is repeated alongside another change', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await service(m.prisma).update(
        caller(),
        JOINING,
        dto({ droppedOn: '2026-12-01', lastWorkingDay: '2026-10-31' }),
        NOW,
      );
      expect(m.tx.joiningDropChange.create).not.toHaveBeenCalled();
      expect(onDropAfterJoining).not.toHaveBeenCalled();
    });

    it('refuses an edit that repeats the drop day and changes nothing else', async () => {
      const m = withLogs(
        mock({ current: at('DROPPED', { droppedOn: day('2026-12-01') }) }),
      );
      await expect(
        service(m.prisma).update(
          caller(),
          JOINING,
          dto({ droppedOn: '2026-12-01' }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(SAME_DATE));
      expect(m.prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('vendor payout and the same-date guard', () => {
    it('moves the due vendor payout only when the joining date moved', async () => {
      const ctc = mock();
      await service(ctc.prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', annualCtcPaise: 60_000_000 }),
        NOW,
      );
      expect(ctc.tx.vendorPayout.findFirst).not.toHaveBeenCalled();
      expect(ctc.tx.joiningChange.create).not.toHaveBeenCalled();
      const moved = mock();
      await service(moved.prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-09' }),
        NOW,
      );
      expect(moved.tx.vendorPayout.findFirst).toHaveBeenCalledTimes(1);
    });

    it('refuses an edit whose every field equals the stored one, remark included', async () => {
      const current = { ...joiningRow(), finalRemark: 'Joined well' };
      const { prisma } = mock({ current });
      await expect(
        service(prisma).update(
          caller(),
          JOINING,
          updateDto({
            joiningDate: '2026-11-02',
            finalRemark: 'Joined well',
            lastWorkingDay: null,
          }),
          NOW,
        ),
      ).rejects.toThrow(new BadRequestException(SAME_DATE));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('statusFilter: every status', () => {
  it.each([
    ['ACTIVE', { submission: { stage: 'JOINED' }, activeSince: { not: null } }],
    ['JOINED', { submission: { stage: 'JOINED' }, activeSince: null }],
    [
      'DROPPED',
      {
        submission: {
          stage: 'DROPPED',
          stageChanges: { some: { toStage: 'JOINED' } },
        },
      },
    ],
    [
      'NOT_JOINED',
      {
        submission: {
          stage: 'DROPPED',
          stageChanges: { none: { toStage: 'JOINED' } },
        },
      },
    ],
    ['SCHEDULED', { submission: { stage: { notIn: ['JOINED', 'DROPPED'] } } }],
  ] as const)('%s', (status, where) => {
    expect(statusFilter(status)).toEqual(where);
  });
});

describe('dateFilter: one-sided bounds', () => {
  it('a from alone has only a lower bound', () => {
    expect(dateFilter({ from: '2026-12-01' })).toEqual({
      gte: new Date('2026-12-01T00:00:00Z'),
    });
  });

  it('a to alone is inclusive through the next day, across a month end', () => {
    expect(dateFilter({ to: '2026-12-31' })).toEqual({
      lt: new Date('2027-01-01T00:00:00Z'),
    });
    expect(dateFilter({ to: '2026-02-28' })).toEqual({
      lt: new Date('2026-03-01T00:00:00Z'),
    });
  });

  it('a month in December ends at the next January', () => {
    expect(dateFilter({ month: '2026-12' })).toEqual({
      gte: new Date('2026-12-01T00:00:00Z'),
      lt: new Date('2027-01-01T00:00:00Z'),
    });
  });
});

describe('joiningsWhere: each filter next to the reach and the live rule', () => {
  const base = (role: Role = 'BOSS') => [
    joiningsReach(caller(role)),
    { submission: LIVE_SUBMISSION },
  ];
  const where = (q: Parameters<typeof joiningsWhere>[1], role: Role = 'BOSS') =>
    joiningsWhere(caller(role), q);

  it('always puts the reach first and the live rule second', () => {
    for (const q of [{}, { q: 'dee' }, { replacementChoice: true }]) {
      expect((where(q).AND as unknown[]).slice(0, 2)).toEqual(base());
    }
  });

  it('replacementChoice adds Joined and "not yet the replacement of a case"', () => {
    expect(where({ replacementChoice: true }).AND).toEqual([
      ...base(),
      JOINED_JOINING,
      { replacementFor: null },
    ]);
  });

  it('droppedAfterJoining adds Dropped with a move to Joined in the log', () => {
    expect(where({ droppedAfterJoining: true }).AND).toEqual([
      ...base(),
      {
        submission: {
          stage: 'DROPPED',
          stageChanges: { some: { toStage: 'JOINED' } },
        },
      },
    ]);
  });

  it('dropped adds the Dropped stage alone, joined adds the shared Joined rule', () => {
    expect(where({ dropped: true }).AND).toEqual([
      ...base(),
      { submission: { stage: 'DROPPED' } },
    ]);
    expect(where({ joined: true }).AND).toEqual([...base(), JOINED_JOINING]);
  });

  it('candidate and client filters go through the submission', () => {
    expect(where({ candidateId: 'c1', clientId: 'cl1' }).AND).toEqual([
      ...base(),
      { submission: { candidateId: 'c1' } },
      { submission: { requirement: { clientId: 'cl1' } } },
    ]);
  });

  it('status adds its own filter', () => {
    expect(where({ status: 'ACTIVE' }).AND).toEqual([
      ...base(),
      statusFilter('ACTIVE'),
    ]);
  });

  it('keeps a Recruiter on their own reach whatever the filters', () => {
    expect((where({ dropped: true }, 'RECRUITER').AND as unknown[])[0]).toEqual(
      joiningsReach(caller('RECRUITER')),
    );
  });
});

describe('JoiningsService.assertVisible', () => {
  const run = async (
    c: Parameters<JoiningsService['assertVisible']>[0] & {
      recordScope?: 'AGENCY';
    },
    forWrite: boolean,
  ) => {
    const { prisma } = mock();
    await service(prisma).assertVisible(c, JOINING, forWrite);
    return prisma.joining.findFirst.mock.calls[0]?.[0];
  };

  it('is 404 when nothing is visible, asking only for the id', async () => {
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).assertVisible(caller('RECRUITER'), JOINING),
    ).rejects.toThrow(new NotFoundException('This joining was not found.'));
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].select).toEqual({
      id: true,
    });
  });

  it('reads with the read reach and the live rule', async () => {
    const call = await run(caller('MANAGER'), false);
    expect(call.where).toEqual({
      AND: [
        { id: JOINING },
        joiningScope(caller('MANAGER')),
        { submission: LIVE_SUBMISSION },
      ],
    });
  });

  it('a write for a TL is the write scope or an onboarding client, in OR', async () => {
    const call = await run(caller('TL'), true);
    expect(call.where.AND[1]).toEqual({
      OR: [
        joiningWriteScope(caller('TL')),
        onboardingJoiningScope(caller('TL')),
      ],
    });
  });

  it('a read for an agency-wide TL still adds the onboarding clients (T-2486a)', async () => {
    const wideTl = {
      ...caller('TL'),
      reportsToId: ME,
      recordScope: 'AGENCY' as const,
    };
    expect((await run(wideTl, false)).where.AND[1]).toEqual({
      OR: [joiningScope(wideTl), onboardingJoiningScope(wideTl)],
    });
    expect((await run(wideTl, true)).where.AND[1]).toHaveProperty('OR');
  });

  it('a write for any other role is the write scope alone', async () => {
    for (const role of ['BOSS', 'MANAGER', 'RECRUITER', 'ACCOUNTS'] as const) {
      expect((await run(caller(role), true)).where.AND[1]).toEqual(
        joiningWriteScope(caller(role)),
      );
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Last working day, empty remark, incentive hold fallback (r2-19 gaps).
// ---------------------------------------------------------------------------------------------

describe('JoiningsService.update: last working day boundaries', () => {
  const LAST = new Date('2026-10-31T00:00:00.000Z');
  const withLastDay = () => ({ ...joiningRow(), lastWorkingDay: LAST });

  it('clears the last working day with null on its own, and writes no joining_changes row', async () => {
    const { prisma, tx } = mock({ current: withLastDay() });
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', lastWorkingDay: null }),
    );
    expect(tx.joining.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      joiningDate: D0,
      lastWorkingDay: null,
    });
    expect(tx.joiningChange.create).not.toHaveBeenCalled();
  });

  it('keeps a stored last working day when the field is left out, so the same date alone is refused', async () => {
    const { prisma, tx } = mock({ current: withLastDay() });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-11-02' }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a date moved earlier than the stored last working day, and writes nothing', async () => {
    const { prisma, tx } = mock({ current: withLastDay() });
    await expect(
      service(prisma).update(
        caller(),
        JOINING,
        updateDto({ joiningDate: '2026-10-30' }),
      ),
    ).rejects.toThrow(new BadRequestException(LAST_DAY_AFTER_JOINING));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a date moved to exactly the stored last working day (boundary)', async () => {
    const { prisma, tx } = mock({ current: withLastDay() });
    await service(prisma).update(
      caller(),
      JOINING,
      updateDto({ joiningDate: '2026-10-31' }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      joiningDate: LAST,
      lastWorkingDay: LAST,
    });
    expect(tx.joiningChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromDate: D0, toDate: LAST }),
    });
  });
});

describe('JoiningsService.update: an empty final remark', () => {
  it('clears the remark, its writer and its time (an empty string is not a remark)', async () => {
    const current = { ...joiningRow(), finalRemark: 'Joined' };
    const { prisma, tx } = mock({ current });
    await service(prisma).update(
      caller('BOSS'),
      JOINING,
      updateDto({ joiningDate: '2026-11-02', finalRemark: '' }),
    );
    expect(tx.joining.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      finalRemark: null,
      finalRemarkById: null,
      finalRemarkAt: null,
    });
  });
});

describe('JoiningsService.update: an empty remark on a joining with none', () => {
  it('is no change: the same date with an empty remark is refused and writes nothing', async () => {
    const { prisma, tx } = mock();
    await expect(
      service(prisma).update(
        caller('BOSS'),
        JOINING,
        updateDto({ joiningDate: '2026-11-02', finalRemark: '' }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_DATE));
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });
});

describe('payoutHoldOf: the incentive reason', () => {
  it('falls back to the incentive reason when the vendor payout has no hold reason', () => {
    expect(
      payoutHoldOf(
        { status: 'DUE', holdReason: null },
        { held: true, reason: 'Pending docs' },
      ),
    ).toEqual({
      vendorPayoutHeld: false,
      incentiveHeld: true,
      reason: 'Pending docs',
    });
  });

  it('holds nothing and gives no reason for a payout with no hold and no held incentive', () => {
    expect(
      payoutHoldOf(
        { status: 'DUE', holdReason: null },
        { held: false, reason: null },
      ),
    ).toEqual({
      vendorPayoutHeld: false,
      incentiveHeld: false,
      reason: null,
    });
  });
});

describe('JoiningsService.changes: past the end', () => {
  it('answers an empty page with the real total', async () => {
    const { prisma } = mock();
    prisma.joiningChange.count.mockResolvedValue(7);
    const page = await service(prisma).changes(caller(), JOINING, {
      page: 5,
      pageSize: 3,
    } as PaginationQuery);
    expect(prisma.joiningChange.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 12,
      take: 3,
    });
    expect(page).toEqual({ items: [], total: 7, page: 5, pageSize: 3 });
  });
});

// ---------------------------------------------------------------------------------------------
// Billed, replacement and money on the list (T-2464, D-22464a).
// ---------------------------------------------------------------------------------------------

describe('joiningsWhere: billed (T-2464)', () => {
  const base = (role: Role) => [
    joiningsReach(caller(role)),
    { submission: LIVE_SUBMISSION },
  ];

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'billed=true keeps the %s reach and the live rule, then needs an in-force line',
    (role) => {
      expect(joiningsWhere(caller(role), { billed: true }).AND).toEqual([
        ...base(role),
        BILLED_JOINING,
      ]);
    },
  );

  it('billed=false needs no in-force line', () => {
    expect(joiningsWhere(caller('MANAGER'), { billed: false }).AND).toEqual([
      ...base('MANAGER'),
      { NOT: BILLED_JOINING },
    ]);
  });

  it('billed counts an invoice line on the joining or, billed per selection, on its submission (T-2508)', () => {
    expect(BILLED_JOINING).toEqual({
      submission: {
        OR: [
          { invoiceLines: { some: IN_FORCE_INVOICE_LINE } },
          { joining: { invoiceLines: { some: IN_FORCE_INVOICE_LINE } } },
        ],
      },
    });
  });

  it('billed left out adds no clause', () => {
    expect(joiningsWhere(caller('BOSS'), {}).AND).toEqual(base('BOSS'));
  });

  it('the in-force rule leaves out archived lines and void invoices', () => {
    expect(IN_FORCE_INVOICE_LINE).toEqual({
      archivedAt: null,
      invoice: { status: { not: 'VOID' } },
    });
  });

  it('the reach is bound to the caller agency', () => {
    expect(
      JSON.stringify(joiningsWhere(caller('BOSS'), { billed: true })),
    ).toContain(caller().agencyId);
  });

  it('list and count read the same billed where', async () => {
    const { prisma } = mock();
    await service(prisma).list(caller('TL'), {
      page: 1,
      pageSize: 20,
      billed: false,
    } as ListJoiningsQuery);
    const where = prisma.joining.findMany.mock.calls[0]?.[0].where;
    expect(where.AND).toContainEqual({ NOT: BILLED_JOINING });
    expect(prisma.joining.count.mock.calls[0]?.[0].where).toEqual(where);
  });
});

describe('JoiningsService.list: billing and replacementFor (T-2464)', () => {
  const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;

  it('selects at most one in-force line, its invoice only, and the original of a replacement case', () => {
    const select = joiningSelect(caller('RECRUITER'));
    expect(select.submission.select.invoiceLines).toEqual(select.invoiceLines);
    expect(select.invoiceLines).toEqual({
      where: IN_FORCE_INVOICE_LINE,
      select: { invoice: { select: { id: true, number: true, status: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1,
    });
    expect(select.replacementFor).toEqual({
      select: {
        originalJoining: {
          select: {
            id: true,
            submission: { select: { candidate: { select: { name: true } } } },
          },
        },
      },
    });
  });

  it('gives null billing and replacementFor when there is no line and no case', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    const page = await service(prisma).list(caller('RECRUITER'), query);
    expect(page.items[0]).toMatchObject({
      billing: null,
      replacementFor: null,
    });
    expect(page.items[0]).not.toHaveProperty('invoiceLines');
  });

  it('maps the in-force line to its invoice id, number and status', async () => {
    const { prisma } = mock();
    const row = joiningRow();
    row.invoiceLines = [
      { invoice: { id: 'inv-1', number: 'FA/26-27/0007', status: 'ISSUED' } },
    ];
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('TL'), query);
    expect(page.items[0].billing).toEqual({
      invoiceId: 'inv-1',
      invoiceNumber: 'FA/26-27/0007',
      invoiceStatus: 'ISSUED',
    });
  });

  it('maps the in-force line of a per-selection invoice, which names the submission (T-2508)', async () => {
    const { prisma } = mock();
    const row = joiningRow();
    row.submission.invoiceLines = [
      { invoice: { id: 'inv-2', number: 'FA/26-27/0008', status: 'ISSUED' } },
    ];
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('TL'), query);
    expect(page.items[0].billing).toEqual({
      invoiceId: 'inv-2',
      invoiceNumber: 'FA/26-27/0008',
      invoiceStatus: 'ISSUED',
    });
    expect(page.items[0].submission).not.toHaveProperty('invoiceLines');
  });

  it('maps the replaced joining and its candidate', async () => {
    const { prisma } = mock();
    const row = joiningRow();
    row.replacementFor = {
      originalJoining: {
        id: 'orig-1',
        submission: { candidate: { name: 'Deepa Original' } },
      },
    };
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('MANAGER'), query);
    expect(page.items[0].replacementFor).toEqual({
      joiningId: 'orig-1',
      candidateName: 'Deepa Original',
    });
  });
});

describe('replacementFor of a vendor’s candidate the caller may not see (T-2486a)', () => {
  const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;
  const setup = (shown: { id: string }[]) => {
    const { prisma } = mock();
    const row = joiningRow();
    row.replacementFor = {
      originalJoining: {
        id: 'orig-1',
        submission: { candidate: { name: 'Deepa Original' } },
      },
    };
    prisma.joining.findMany
      .mockResolvedValueOnce([row])
      .mockResolvedValue(shown);
    return prisma;
  };

  it.each(['TL', 'RECRUITER'] as const)(
    'a %s is told only of a staff candidate or one in their reach, in one read bounded by the page',
    async (role) => {
      const hidden = setup([]);
      const page = await service(hidden).list(caller(role), query);
      expect(page.items[0].replacementFor).toBeNull();
      expect(JSON.stringify(page)).not.toContain('Deepa Original');
      expect(hidden.joining.findMany).toHaveBeenCalledTimes(2);
      expect(hidden.joining.findMany.mock.calls[1]?.[0]).toEqual({
        where: {
          AND: [
            { id: { in: ['orig-1'] } },
            {
              OR: [
                { submission: { candidate: { vendorId: null } } },
                joiningsReach(caller(role)),
              ],
            },
          ],
        },
        select: { id: true },
        take: 1,
      });
      const shown = await service(setup([{ id: 'orig-1' }])).list(
        caller(role),
        query,
      );
      expect(shown.items[0].replacementFor).toEqual({
        joiningId: 'orig-1',
        candidateName: 'Deepa Original',
      });
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)(
    'a %s is told as before, with no read',
    async (role) => {
      const prisma = setup([]);
      const page = await service(prisma).list(caller(role), query);
      expect(page.items[0].replacementFor?.joiningId).toBe('orig-1');
      // The money roles read their billable joinings here; none is the read of linked ones.
      expect(JSON.stringify(prisma.joining.findMany.mock.calls)).not.toContain(
        'orig-1',
      );
    },
  );

  it('reads nothing for a page that replaces nobody', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    await service(prisma).list(caller('TL'), query);
    expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('invoiceableFrom (T-2515): the day of the raise list', () => {
  const row = (
    feeModel: 'PER_JOINING' | 'PER_SELECTION',
    selectedAt: string[],
    clientDays: number | null = 45,
  ) => ({
    joiningDate: new Date('2026-12-15T00:00:00Z'),
    billingDays: 30,
    submission: {
      stageChanges: selectedAt.map((at) => ({ createdAt: new Date(at) })),
      requirement: { client: { feeModel, billingDays: clientDays } },
    },
  });

  it('is the maturity day for a client billed per joining, whatever the client days are now', () => {
    expect(invoiceableFrom(row('PER_JOINING', []))).toBe('2027-01-14');
  });

  it('counts from the India day of the latest move to Selected for a client billed per selection', () => {
    // 19:00 UTC on 1 Dec is 2 Dec in India.
    const at = '2026-12-01T19:00:00Z';
    expect(invoiceableFrom(row('PER_SELECTION', [at], 10))).toBe('2026-12-12');
    expect(invoiceableFrom(row('PER_SELECTION', [at], 0))).toBe('2026-12-02');
    expect(invoiceableFrom(row('PER_SELECTION', [at], null))).toBe(
      '2026-12-02',
    );
  });

  it('is null with no move to Selected in the log', () => {
    expect(invoiceableFrom(row('PER_SELECTION', []))).toBeNull();
  });
});

describe('JoiningsService.list: the Date column (T-2515, D-22515)', () => {
  const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;
  const at = (submissionId: string, createdAt: string) => ({
    submissionId,
    note: null,
    createdAt: new Date(createdAt),
  });
  const withOutcome = () => {
    const row = joiningRow();
    row.submission.postInterviewStatus = 'SELECTED';
    return row;
  };

  it.each<Role>(['BOSS', 'MANAGER', 'TL'])(
    'gives a %s the India day of the latest outcome change, over the stage move, as Lineups does',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([withOutcome()]);
      prisma.submissionPostInterviewChange.findMany.mockResolvedValue([
        at(SUBMISSION, '2026-12-12T20:00:00Z'),
      ]);
      prisma.submissionStageChange.findMany.mockResolvedValue([
        at(SUBMISSION, '2026-12-20T05:00:00Z'),
      ]);
      const page = await service(prisma).list(caller(role), query);
      expect(page.items[0].lineupDate).toBe('2026-12-13');
      // The outcome is read for the Date only, never returned.
      expect(page.items[0].submission).not.toHaveProperty(
        'postInterviewStatus',
      );
    },
  );

  it('falls back to the move into the current stage, and is null with neither', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([joiningRow()]);
    prisma.submissionStageChange.findMany.mockResolvedValue([
      at(SUBMISSION, '2026-12-09T05:00:00Z'),
    ]);
    expect(
      (await service(prisma).list(caller('TL'), query)).items[0].lineupDate,
    ).toBe('2026-12-09');
    expect(
      prisma.submissionPostInterviewChange.findMany,
    ).not.toHaveBeenCalled();
    prisma.submissionStageChange.findMany.mockResolvedValue([]);
    expect(
      (await service(prisma).list(caller('TL'), query)).items[0].lineupDate,
    ).toBeNull();
  });
});

describe('JoiningsService.list: amounts (T-2464, D-22464a)', () => {
  const query = { page: 1, pageSize: 20 } as ListJoiningsQuery;
  const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const rowOf = (id: string) => ({ ...joiningRow(), id });
  /** A joining priced from its client's flat fee, no JD fee and no snapshot. */
  const feeRow = (
    id: string,
    over: {
      clientFeePaise?: number | null;
      creditDays?: number | null;
      ratePaymentTermsDays?: number | null;
      rateSnapshotAt?: Date | null;
    } = {},
  ) => ({
    id,
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: over.rateSnapshotAt ?? null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: over.ratePaymentTermsDays ?? null,
    invoiceLines: [] as { feePaise: number }[],
    submission: {
      invoiceLines: [] as { feePaise: number }[],
      requirement: {
        approvalStatus: 'APPROVED',
        commercialStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: 90,
        feeCtcBasis: null,
        feeSlabs: null,
        paymentTermsDays: null,
        client: {
          id: 'cl',
          feePaise:
            over.clientFeePaise === undefined ? 5_000_000 : over.clientFeePaise,
          serviceType: 'RECRUITMENT',
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          sourcingFeeCtcBasis: null,
          feeCtcBasis: null,
          creditDays: over.creditDays === undefined ? 30 : over.creditDays,
        },
      },
    },
  });

  /**
   * A list read answering each `joining.findMany` by its shape: the filter total (`take` the cap plus one, T-2484), the
   * page's fee rows (`AMOUNTS_FEE_SELECT` by id) and the page itself.
   */
  function page(
    rows: ReturnType<typeof rowOf>[],
    fees: ReturnType<typeof feeRow>[],
    totals: ReturnType<typeof feeRow>[] = [],
  ) {
    const m = mock();
    m.prisma.joining.findMany.mockImplementation(
      async (args: { select: unknown; take?: number }) => {
        if (args.take === FEE_TOTAL_CAP + 1) return totals;
        if (args.select === AMOUNTS_FEE_SELECT) return fees;
        return rows;
      },
    );
    return m;
  }

  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'a %s reads the fee rows, the live vendor payouts and the incentive sums once per page, by the page ids and payout scopes',
    async (role) => {
      const { prisma } = page(
        [rowOf(JOINING), rowOf(OTHER)],
        [feeRow(JOINING), feeRow(OTHER)],
      );
      const fees = revisions();
      await service(prisma, fees).list(caller(role), query);
      // The page, its fee rows, its billable ids (T-2508) and the two reads of the filter total (T-2484, T-2533).
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(5);
      expect(prisma.joining.findMany).toHaveBeenCalledWith({
        where: {
          AND: [{ id: { in: [JOINING, OTHER] } }, FEE_BILLABLE_JOINING],
        },
        select: { id: true },
      });
      expect(prisma.joining.findMany).toHaveBeenCalledWith({
        where: { id: { in: [JOINING, OTHER] } },
        select: AMOUNTS_FEE_SELECT,
      });
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { joiningId: { in: [JOINING, OTHER] } },
            { status: { not: 'CANCELLED' } },
            payoutVendorScope(caller(role)),
          ],
        },
        distinct: ['joiningId'],
        orderBy: [{ joiningId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { joiningId: true, amountPaise: true, adjustmentPaise: true },
      });
      expect(prisma.incentive.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.incentive.groupBy).toHaveBeenCalledWith({
        by: ['joiningId'],
        where: {
          AND: [
            { joiningId: { in: [JOINING, OTHER] } },
            { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
            payoutIncentiveScope(caller(role)),
          ],
        },
        _sum: { amountPaise: true },
      });
      // The client terms are read once for the page.
      expect(fees.applyInForce).toHaveBeenCalledTimes(1);
    },
  );

  it('a Manager reads every agency payout and incentive on the joining, as GET /joinings/:id/payouts', () => {
    expect(payoutVendorScope(caller('MANAGER'))).toEqual({
      vendor: { agencyId: caller().agencyId },
    });
    expect(payoutIncentiveScope(caller('MANAGER'))).toEqual({
      recipient: { agencyId: caller().agencyId },
    });
    expect(payoutVendorScope(caller('BOSS'))).toEqual(
      vendorPayoutScope(caller('BOSS')),
    );
    expect(payoutIncentiveScope(caller('ACCOUNTS'))).toEqual(
      incentiveScope(caller('ACCOUNTS')),
    );
  });

  it('maps the fee, vendor amount plus adjustment, the incentive sum and the payment terms', async () => {
    const { prisma } = page([rowOf(JOINING)], [feeRow(JOINING)]);
    prisma.vendorPayout.findMany.mockResolvedValue([
      { joiningId: JOINING, amountPaise: 1_000_000, adjustmentPaise: -50_000 },
    ]);
    prisma.incentive.groupBy.mockResolvedValue([
      { joiningId: JOINING, _sum: { amountPaise: 750_000 } },
    ]);
    const res = await service(prisma).list(caller('BOSS'), query);
    expect(res.items[0].amounts).toEqual({
      clientFeePaise: 5_000_000,
      vendorPayoutPaise: 950_000,
      incentivePaise: 750_000,
      paymentTermsDays: 30,
      inMonthlySlab: false,
      ...NOTHING_EXPECTED,
    });
  });

  const EXPECTED = {
    recipient: { id: 'rec', name: 'Deepa', role: 'RECRUITER' as Role },
    ruleName: 'Flat',
    state: 'EXPECTED' as const,
    amountPaise: 100_000,
    dueOn: '2027-01-04',
    dueInDays: 19,
  };

  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'reads what is expected and the slab label once per page for a %s, for the page ids only (T-2514)',
    async (role) => {
      const { prisma } = page(
        [rowOf(JOINING), rowOf(OTHER)],
        [feeRow(JOINING), feeRow(OTHER)],
      );
      await service(prisma).list(caller(role), query);
      expect(expectedIncentivesOf).toHaveBeenCalledTimes(1);
      expect(vi.mocked(expectedIncentivesOf).mock.calls[0]?.[2]).toEqual(
        caller(role),
      );
      expect(vi.mocked(expectedIncentivesOf).mock.calls[0]?.[3]).toEqual([
        JOINING,
        OTHER,
      ]);
      expect(slabJoiningIds).toHaveBeenCalledTimes(1);
    },
  );

  it('sends the expected amount in its own field, never as raised and never in the totals (T-2514)', async () => {
    const { prisma } = page(
      [rowOf(JOINING), rowOf(OTHER)],
      [feeRow(JOINING), feeRow(OTHER)],
      [feeRow(JOINING), feeRow(OTHER)],
    );
    prisma.incentive.groupBy.mockResolvedValue([
      { joiningId: OTHER, _sum: { amountPaise: 0 } },
    ]);
    vi.mocked(expectedIncentivesOf).mockResolvedValue(
      new Map([
        [
          JOINING,
          [
            EXPECTED,
            {
              ...EXPECTED,
              state: 'WAITS_FOR_CLIENT',
              amountPaise: 50_000,
              dueOn: null,
              dueInDays: null,
            },
          ],
        ],
      ]),
    );
    vi.mocked(slabJoiningIds).mockResolvedValue(new Set([OTHER]));
    const res = await service(prisma).list(caller('BOSS'), query);
    expect(res.items[0].amounts).toMatchObject({
      incentivePaise: null,
      expectedPaise: 100_000,
      expectedDueOn: '2027-01-04',
      expectedDueInDays: 19,
      expectedState: 'EXPECTED',
      expectedWaitingPaise: 50_000,
      inMonthlySlab: false,
    });
    // A real incentive of 0 stays 0.
    expect(res.items[1].amounts).toMatchObject({
      incentivePaise: 0,
      inMonthlySlab: true,
      ...NOTHING_EXPECTED,
    });
    expect(res.recruiterPayoutTotalPaise).toBe(0);
  });

  it('flags each row billable or not next to its amounts (T-2508)', async () => {
    const m = mock();
    m.prisma.joining.findMany.mockImplementation(
      async (args: { select: unknown; take?: number; skip?: number }) => {
        if (args.take === FEE_TOTAL_CAP + 1) return [];
        if (args.select === AMOUNTS_FEE_SELECT)
          return [feeRow(JOINING), feeRow(OTHER)];
        if (args.take === undefined) return [{ id: JOINING }];
        return [rowOf(JOINING), rowOf(OTHER)];
      },
    );
    const res = await service(m.prisma).list(caller('ACCOUNTS'), query);
    expect(res.items.map((i) => i.billable)).toEqual([true, false]);
  });

  describe('billableOn (T-2515)', () => {
    const list = async (
      role: Role,
      billableIds: string[],
      over: {
        invoiceLines?: ReturnType<typeof joiningRow>['invoiceLines'];
      } = {},
    ) => {
      const m = mock();
      const row = {
        ...rowOf(JOINING),
        ...over,
        submission: {
          ...joiningRow().submission,
          stage: 'DROPPED',
          requirement: {
            ...joiningRow().submission.requirement,
            client: {
              ...joiningRow().submission.requirement.client,
              feeModel: 'PER_JOINING',
              billingDays: 45,
            },
          },
        },
      };
      m.prisma.joining.findMany.mockImplementation(
        async (args: { select: unknown; take?: number }) => {
          if (args.take === FEE_TOTAL_CAP + 1) return [];
          if (args.select === AMOUNTS_FEE_SELECT) return [feeRow(JOINING)];
          if (args.take === undefined) return billableIds.map((id) => ({ id }));
          return [row];
        },
      );
      return (await service(m.prisma).list(caller(role), query)).items[0];
    };

    it('is the maturity day of a billable placement, one dropped after its replacement period included', async () => {
      // 2 Nov 2026 plus the 30 days on the joining, not the client's 45 now.
      const item = await list('BOSS', [JOINING]);
      expect(item.billableOn).toBe('2026-12-02');
      expect(item.submission.requirement.client).toEqual({
        id: 'cl',
        name: 'Deepa Pvt Ltd',
      });
    });

    it('is null when not billable, or already on an invoice', async () => {
      expect((await list('BOSS', [])).billableOn).toBeNull();
      const billed = await list('BOSS', [JOINING], {
        invoiceLines: [
          { invoice: { id: 'i', number: 'FA/1', status: 'ISSUED' } },
        ],
      });
      expect(billed.billable).toBe(true);
      expect(billed.billableOn).toBeNull();
    });

    it.each<Role>(['TL', 'RECRUITER'])('is not sent to a %s', async (role) => {
      expect(await list(role, [JOINING])).not.toHaveProperty('billableOn');
    });
  });

  it('gives null fee, vendor and incentive (never ₹0, T-2514) and the agency default days when none are known (T-2508)', async () => {
    const { prisma } = page(
      [rowOf(JOINING)],
      [feeRow(JOINING, { clientFeePaise: null, creditDays: null })],
    );
    const res = await service(prisma).list(caller('MANAGER'), query);
    expect(res.items[0].amounts).toEqual({
      clientFeePaise: null,
      vendorPayoutPaise: null,
      incentivePaise: null,
      paymentTermsDays: 30,
      inMonthlySlab: false,
      ...NOTHING_EXPECTED,
    });
  });

  it('the payment terms copied at Joined win over the client credit days', async () => {
    const { prisma } = page(
      [rowOf(JOINING)],
      [
        feeRow(JOINING, {
          rateSnapshotAt: new Date('2026-11-02T06:30:00.000Z'),
          ratePaymentTermsDays: 45,
          creditDays: 30,
        }),
      ],
    );
    const res = await service(prisma).list(caller('ACCOUNTS'), query);
    expect(res.items[0].amounts?.paymentTermsDays).toBe(45);
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s reads no amounts and the key is left out, never null',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([rowOf(JOINING)]);
      const fees = revisions();
      const res = await service(prisma, fees).list(caller(role), query);
      expect(res.items[0]).not.toHaveProperty('amounts');
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.incentive.groupBy).not.toHaveBeenCalled();
      expect(fees.applyInForce).not.toHaveBeenCalled();
    },
  );

  it('reads no amounts for an empty page (only the filter total, T-2484)', async () => {
    const { prisma } = mock();
    const fees = revisions();
    await service(prisma, fees).list(caller('BOSS'), query);
    expect(prisma.joining.findMany).toHaveBeenCalledTimes(3);
    for (const call of [1, 2]) {
      expect(prisma.joining.findMany.mock.calls[call]?.[0]).toMatchObject({
        take: FEE_TOTAL_CAP + 1,
      });
    }
    expect(prisma.incentive.groupBy).not.toHaveBeenCalled();
    expect(fees.applyInForce).not.toHaveBeenCalled();
  });

  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'a %s gets the money totals over the whole filter, billable joinings only (T-2484)',
    async (role) => {
      const { prisma } = page(
        [rowOf(JOINING)],
        [feeRow(JOINING)],
        [feeRow(JOINING), feeRow(OTHER, { clientFeePaise: 2_000_000 })],
      );
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: OTHER, amountPaise: 300_000, adjustmentPaise: 0 },
      ]);
      prisma.incentive.groupBy.mockResolvedValue([
        { joiningId: JOINING, _sum: { amountPaise: 100_000 } },
      ]);
      const q = { ...query, clientId: OTHER } as ListJoiningsQuery;
      const res = await service(prisma).list(caller(role), q);
      expect(prisma.joining.findMany).toHaveBeenCalledWith({
        where: { AND: [joiningsWhere(caller(role), q), TOTALLED_JOINING] },
        select: TOTAL_FEE_SELECT,
        orderBy: { id: 'asc' },
        take: FEE_TOTAL_CAP + 1,
      });
      expect(res).toMatchObject({
        clientFeeTotalPaise: 7_000_000,
        vendorPayoutTotalPaise: 300_000,
        recruiterPayoutTotalPaise: 100_000,
        moneyTotalCapped: false,
      });
    },
  );

  it('sends only moneyTotalCapped over the cap, never a partial sum (T-2484)', async () => {
    const { prisma } = page(
      [rowOf(JOINING)],
      [feeRow(JOINING)],
      Array.from({ length: FEE_TOTAL_CAP + 1 }, (_, i) => feeRow(`j-${i}`)),
    );
    const res = await service(prisma).list(caller('MANAGER'), query);
    expect(res.moneyTotalCapped).toBe(true);
    expect('clientFeeTotalPaise' in res).toBe(false);
    expect('vendorPayoutTotalPaise' in res).toBe(false);
    expect('recruiterPayoutTotalPaise' in res).toBe(false);
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets no money total keys and no total read (T-2484)',
    async (role) => {
      const { prisma } = page([rowOf(JOINING)], []);
      const res = await service(prisma).list(caller(role), query);
      for (const key of [
        'clientFeeTotalPaise',
        'vendorPayoutTotalPaise',
        'recruiterPayoutTotalPaise',
        'moneyTotalCapped',
      ]) {
        expect(key in res).toBe(false);
      }
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [
      'its joining line',
      { invoiceLines: [{ feePaise: 4_200_000 }] },
      4_200_000,
    ],
    ['a zero line', { invoiceLines: [{ feePaise: 0 }] }, 0],
    ['no line in force', {}, 5_000_000],
  ])(
    'shows the client fee of %s (T-2522)',
    async (_name, over, clientFeePaise) => {
      const { prisma } = page(
        [rowOf(JOINING)],
        [{ ...feeRow(JOINING), ...over }],
      );
      const { items } = await service(prisma, revisions()).list(
        caller('ACCOUNTS'),
        query,
      );
      expect(items[0]?.amounts?.clientFeePaise).toBe(clientFeePaise);
    },
  );

  it('findOne gives the amounts of the one joining', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([feeRow(JOINING)]);
    const res = await service(prisma).findOne(caller('BOSS'), JOINING);
    // The amounts read, next to the billable read (T-2508): both only ever ask for the one joining.
    const wheres = prisma.joining.findMany.mock.calls.map((c) => c[0].where);
    expect(wheres).toHaveLength(2);
    expect(wheres).toContainEqual({ id: { in: [JOINING] } });
    expect(wheres).toContainEqual({
      AND: [{ id: { in: [JOINING] } }, expect.anything()],
    });
    expect(res.amounts).toMatchObject({ clientFeePaise: 5_000_000 });
  });
});

describe('joiningMoneyTotal (T-2471, T-2480, T-2484: the billable money totals over the filter, capped)', () => {
  const WHERE = { submission: { ownerId: 'deepa' } };
  /** A joining priced from its client's flat fee, no JD fee and no snapshot. */
  const feeRow = (
    id: string,
    clientId = 'cl-1',
    feePaise: number | null = 100,
  ) => ({
    id,
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
    invoiceLines: [] as { feePaise: number }[],
    submission: {
      invoiceLines: [] as { feePaise: number }[],
      requirement: {
        approvalStatus: 'APPROVED',
        commercialStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: 90,
        feeCtcBasis: null,
        feeSlabs: null,
        paymentTermsDays: null,
        client: {
          id: clientId,
          feePaise,
          serviceType: 'RECRUITMENT',
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          sourcingFeeCtcBasis: null,
          feeCtcBasis: null,
          creditDays: 30,
        },
      },
    },
  });
  /** A total with this fee and no payouts (the mocks read none unless a test sets them). */
  const fee = (clientFeePaise: number) => ({
    clientFeePaise,
    vendorPayoutPaise: 0,
    recruiterPayoutPaise: 0,
    capped: false,
  });
  const CAPPED = {
    clientFeePaise: null,
    vendorPayoutPaise: null,
    recruiterPayoutPaise: null,
    capped: true,
  };
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `j-${String(i).padStart(4, '0')}`);
  const total = (
    prisma: ReturnType<typeof mock>['prisma'],
    f: ReturnType<typeof revisions>,
    role: Role = 'BOSS',
  ) =>
    joiningMoneyTotal(
      prisma as unknown as PrismaService,
      f as unknown as FeeRevisionsService,
      caller(role),
      WHERE,
    );

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets null and nothing is read',
    async (role) => {
      const { prisma } = mock();
      const f = revisions();
      expect(await total(prisma, f, role)).toBeNull();
      expect(prisma.joining.findMany).not.toHaveBeenCalled();
      expect(f.applyInForce).not.toHaveBeenCalled();
    },
  );

  it.each<Role>(['BOSS', 'MANAGER'])(
    'a %s gets 0 for a filter with no joining, after its two reads and no terms read',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([]);
      const f = revisions();
      expect(await total(prisma, f, role)).toEqual(fee(0));
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(2);
      expect(f.applyInForce).not.toHaveBeenCalled();
    },
  );

  it('reads the filter once, bounded at the cap plus one, and adds each fee; an unpriced one adds nothing', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([
      feeRow('j-1', 'cl-1', 5_000_000),
      feeRow('j-2', 'cl-2', null),
      feeRow('j-3', 'cl-1', 5_000_000),
    ]);
    const f = revisions();
    expect(await total(prisma, f)).toEqual(fee(10_000_000));
    expect(prisma.joining.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.joining.findMany).toHaveBeenCalledWith({
      where: { AND: [WHERE, TOTALLED_JOINING] },
      select: TOTAL_FEE_SELECT,
      orderBy: { id: 'asc' },
      take: FEE_TOTAL_CAP + 1,
    });
    expect(prisma.joining.findMany).toHaveBeenCalledWith({
      where: { AND: [WHERE, REPLACED_JOINING] },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: FEE_TOTAL_CAP + 1,
    });
    // One terms read for the whole total, over every row's client (applyInForce reads each client once).
    expect(f.applyInForce).toHaveBeenCalledTimes(1);
    expect(
      f.applyInForce.mock.calls[0]?.[0].map(
        (c: { id: string; feePaise: number | null }) => [c.id, c.feePaise],
      ),
    ).toEqual([
      ['cl-1', 5_000_000],
      ['cl-2', null],
      ['cl-1', 5_000_000],
    ]);
  });

  describe('a dropped joining whose seat a replacement filled (T-2533, D-22533)', () => {
    /** The billable rows, then the replaced ones, as the two reads ask for them. */
    const reads = (billable: unknown[], replaced: { id: string }[]) => {
      const m = mock();
      m.prisma.joining.findMany.mockImplementation(
        ({ where }: { where: { AND: unknown[] } }) =>
          Promise.resolve(
            where.AND.includes(REPLACED_JOINING) ? replaced : billable,
          ),
      );
      return m.prisma;
    };

    it('counts its payouts and not its fee: the replacement carries the fee', async () => {
      const prisma = reads(
        [feeRow('replacement', 'cl-1', 5_000_000)],
        [{ id: 'original' }],
      );
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: 'original', amountPaise: 1_000_000, adjustmentPaise: -1 },
      ]);
      prisma.incentive.groupBy.mockResolvedValue([
        { joiningId: 'original', _sum: { amountPaise: 200_000 } },
      ]);
      expect(await total(prisma, revisions())).toEqual({
        clientFeePaise: 5_000_000,
        vendorPayoutPaise: 999_999,
        recruiterPayoutPaise: 200_000,
        capped: false,
      });
      expect(
        prisma.vendorPayout.findMany.mock.calls[0]?.[0].where.AND[0],
      ).toEqual({ joiningId: { in: ['replacement', 'original'] } });
    });

    it('counts its payouts when the filter leaves the replacement out', async () => {
      const prisma = reads([], [{ id: 'original' }]);
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: 'original', amountPaise: 700, adjustmentPaise: 0 },
      ]);
      expect(await total(prisma, revisions())).toEqual({
        ...fee(0),
        vendorPayoutPaise: 700,
      });
    });

    it('reads a billed drop of a Full client once, though it is in both reads', async () => {
      const prisma = reads([feeRow('both', 'cl-1', 100)], [{ id: 'both' }]);
      await total(prisma, revisions());
      expect(
        prisma.vendorPayout.findMany.mock.calls[0]?.[0].where.AND[0],
      ).toEqual({ joiningId: { in: ['both'] } });
    });

    it('is capped on both kinds together', async () => {
      const prisma = reads(
        ids(FEE_TOTAL_CAP).map((id) => feeRow(id)),
        [{ id: 'one-more' }],
      );
      expect(await total(prisma, revisions())).toEqual(CAPPED);
    });
  });

  it('totals exactly the cap: FEE_TOTAL_CAP rows are summed, not capped', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue(
      ids(FEE_TOTAL_CAP).map((id) => feeRow(id, 'cl-1', 100)),
    );
    expect(await total(prisma, revisions())).toEqual(fee(FEE_TOTAL_CAP * 100));
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'a %s gets capped with no total (never a partial sum) and no terms read past the cap',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue(
        ids(FEE_TOTAL_CAP + 1).map((id) => feeRow(id, 'cl-1', 100)),
      );
      const f = revisions();
      expect(await total(prisma, f, role)).toEqual(CAPPED);
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
      expect(f.applyInForce).not.toHaveBeenCalled();
    },
  );

  it('a single joining totals its own fee; a fee of zero totals zero', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValueOnce([feeRow('j-1', 'cl-1', 1)]);
    expect(await total(prisma, revisions())).toEqual(fee(1));
    prisma.joining.findMany.mockResolvedValueOnce([feeRow('j-2', 'cl-1', 0)]);
    expect(await total(prisma, revisions())).toEqual(fee(0));
  });

  it("prices a list row of a per-selection client with the invoice's own price, as Lineups does (T-2505a, T-2507)", async () => {
    const { prisma } = mock();
    const base = feeRow('j-1', 'cl-1', 3_000_000);
    const { requirement } = base.submission;
    prisma.joining.findMany.mockResolvedValue([
      {
        ...base,
        annualCtcPaise: 36_000_000,
        submission: {
          ...base.submission,
          requirement: {
            ...requirement,
            feePercentBp: 1_000,
            client: { ...requirement.client, feeModel: 'PER_SELECTION' },
          },
        },
      },
    ]);
    const amounts = await joiningAmountsOf(
      prisma as unknown as PrismaService,
      revisions() as unknown as FeeRevisionsService,
      caller('BOSS'),
      ['j-1'],
      30,
    );
    expect(amounts?.get('j-1')?.clientFeePaise).toBe(3_000_000);
  });

  it('prices on the fee in force that applyInForce sets for every row of the client', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue(
      ids(3).map((id) => feeRow(id, 'cl-1', 100)),
    );
    const f = revisions();
    f.applyInForce.mockImplementation(
      async (clients: { id: string; feePaise: number | null }[]) => {
        for (const c of clients) c.feePaise = 300;
        return new Map();
      },
    );
    expect(await total(prisma, f)).toEqual(fee(900));
    expect(f.applyInForce).toHaveBeenCalledTimes(1);
  });

  it('adds a billed joining at the fee on its invoice, whatever the client pays now (T-2522)', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([
      {
        ...feeRow('j-1', 'cl-1', 9_000_000),
        invoiceLines: [{ feePaise: 4_000_000 }],
      },
      feeRow('j-2', 'cl-1', 9_000_000),
    ]);
    expect((await total(prisma, revisions()))?.clientFeePaise).toBe(13_000_000);
  });

  describe('a client billed per selection (T-2505a, T-2507)', () => {
    /** A per-selection placement of a client at ₹30,000 with this stage, job fee and approval. */
    const selection = (
      id: string,
      over: {
        stage?: string;
        moved?: boolean;
        archivedAt?: Date | null;
        feePaise?: number | null;
        feePercentBp?: number | null;
        commercialStatus?: string;
      } = {},
    ) => {
      const base = feeRow(id, 'cl-sel', 3_000_000);
      const { requirement } = base.submission;
      return {
        ...base,
        annualCtcPaise: 36_000_000,
        submission: {
          invoiceLines: base.submission.invoiceLines,
          stage: over.stage ?? 'JOINED',
          archivedAt: over.archivedAt ?? null,
          stageChanges: over.moved === false ? [] : [{ id: 'move-1' }],
          requirement: {
            ...requirement,
            feePaise: over.feePaise ?? null,
            feePercentBp: over.feePercentBp ?? null,
            commercialStatus: over.commercialStatus ?? 'APPROVED',
            client: { ...requirement.client, feeModel: 'PER_SELECTION' },
          },
        },
      };
    };
    const totalOf = async (...rows: unknown[]) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue(rows);
      return (await total(prisma, revisions()))?.clientFeePaise;
    };

    it('counts Selected and Joined, as billing and Lineups do', async () => {
      expect(
        await totalOf(
          selection('j-1'),
          selection('j-2', { stage: 'SELECTED' }),
        ),
      ).toBe(6_000_000);
    });

    it('adds a billed selection at the fee on its own invoice line (T-2522)', async () => {
      const billed = selection('j-1', { feePaise: 4_000_000 });
      billed.submission.invoiceLines = [{ feePaise: 2_500_000 }];
      expect(await totalOf(billed)).toBe(2_500_000);
    });

    it('leaves out a drop after the period, an archived one and one never moved to Selected', async () => {
      expect(await totalOf(selection('j-1', { stage: 'DROPPED' }))).toBe(0);
      expect(
        await totalOf(selection('j-1', { archivedAt: new Date('2026-12-01') })),
      ).toBe(0);
      expect(await totalOf(selection('j-1', { moved: false }))).toBe(0);
    });

    it('prices with the approved job fee, else the client fee, never a percent of the CTC', async () => {
      expect(await totalOf(selection('j-1', { feePaise: 4_000_000 }))).toBe(
        4_000_000,
      );
      expect(
        await totalOf(
          selection('j-1', {
            feePaise: 4_000_000,
            commercialStatus: 'PENDING',
          }),
        ),
      ).toBe(3_000_000);
      expect(await totalOf(selection('j-1', { feePercentBp: 1_000 }))).toBe(
        3_000_000,
      );
    });

    it('reads the billable selections next to the billable joinings, in the one capped read', () => {
      expect(TOTALLED_JOINING).toEqual({
        OR: [BILLABLE_JOINING, { submission: SELECTION_BILLABLE }],
      });
    });

    it('still counts the vendor payout of a drop after the period', async () => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([
        selection('j-1', { stage: 'DROPPED' }),
      ]);
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: 'j-1', amountPaise: 500_000, adjustmentPaise: 0 },
      ]);
      expect(await total(prisma, revisions())).toEqual({
        ...fee(0),
        vendorPayoutPaise: 500_000,
      });
    });
  });

  it('reads the client terms on the India day, not the UTC day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T20:00:00.000Z'));
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([feeRow('j-1')]);
    const f = revisions();
    await total(prisma, f);
    expect(f.applyInForce.mock.calls[0]?.[1]).toBe('2027-01-01');
  });

  it('counts only billable joinings: Joined, or a drop whose fee is owed (D-22470, T-2523)', () => {
    // The one definition (`billable-page.spec.ts` pins the drops): a Zero or Pro rata client's drop inside the period has
    // a case that is not the drop-day-correction cancel; a scheduled joining is not at Joined. A Selected row has no joining.
    expect(BILLABLE_JOINING).toEqual({
      OR: [JOINED_JOINING, DROPPED_BILLABLE_JOINING],
    });
    expect(DROPPED_OUTSIDE_PERIOD_JOINING).toMatchObject({
      droppedOn: { not: null },
      replacementCases: { every: { status: 'CANCELLED' } },
    });
  });

  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'a %s gets the vendor payout and recruiter payout of the same joinings, read once each in its payout scope',
    async (role) => {
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([
        feeRow('j-1', 'cl-1', 5_000_000),
        feeRow('j-2', 'cl-1', 2_000_000),
      ]);
      prisma.vendorPayout.findMany.mockResolvedValue([
        { joiningId: 'j-1', amountPaise: 1_000_000, adjustmentPaise: -50_000 },
        { joiningId: 'j-2', amountPaise: 400_000, adjustmentPaise: 0 },
      ]);
      prisma.incentive.groupBy.mockResolvedValue([
        { joiningId: 'j-1', _sum: { amountPaise: 150_000 } },
        { joiningId: 'j-2', _sum: { amountPaise: null } },
      ]);
      expect(await total(prisma, revisions(), role)).toEqual({
        clientFeePaise: 7_000_000,
        vendorPayoutPaise: 1_350_000,
        recruiterPayoutPaise: 150_000,
        capped: false,
      });
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { joiningId: { in: ['j-1', 'j-2'] } },
            { status: { not: 'CANCELLED' } },
            payoutVendorScope(caller(role)),
          ],
        },
        distinct: ['joiningId'],
        orderBy: [{ joiningId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { joiningId: true, amountPaise: true, adjustmentPaise: true },
      });
      expect(prisma.incentive.groupBy).toHaveBeenCalledWith({
        by: ['joiningId'],
        where: {
          AND: [
            { joiningId: { in: ['j-1', 'j-2'] } },
            { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
            payoutIncentiveScope(caller(role)),
          ],
        },
        _sum: { amountPaise: true },
      });
    },
  );

  it('reads no payout over the cap or with no joining', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValueOnce([]);
    expect(await total(prisma, revisions())).toEqual(fee(0));
    prisma.joining.findMany.mockResolvedValueOnce(
      ids(FEE_TOTAL_CAP + 1).map((id) => feeRow(id)),
    );
    expect(await total(prisma, revisions())).toEqual(CAPPED);
    expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
    expect(prisma.incentive.groupBy).not.toHaveBeenCalled();
  });
});

describe('moneyTotalFields (T-2484)', () => {
  it('sends no key for a role that may not see the totals', () => {
    expect(moneyTotalFields(null)).toEqual({});
  });

  it('sends only the capped flag over the cap', () => {
    expect(
      moneyTotalFields({
        clientFeePaise: null,
        vendorPayoutPaise: null,
        recruiterPayoutPaise: null,
        capped: true,
      }),
    ).toEqual({ moneyTotalCapped: true });
  });

  it('sends the three sums, zeros included, with capped false', () => {
    expect(
      moneyTotalFields({
        clientFeePaise: 0,
        vendorPayoutPaise: 0,
        recruiterPayoutPaise: 0,
        capped: false,
      }),
    ).toEqual({
      clientFeeTotalPaise: 0,
      vendorPayoutTotalPaise: 0,
      recruiterPayoutTotalPaise: 0,
      moneyTotalCapped: false,
    });
  });
});

describe('billableJoiningIds (T-2484)', () => {
  it('reads nothing with no ids', async () => {
    const { prisma } = mock();
    expect(
      await billableJoiningIds(prisma as unknown as PrismaService, []),
    ).toEqual(new Set());
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
  });

  it('reads the ids under BILLABLE_JOINING once', async () => {
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([{ id: 'j-1' }]);
    expect(
      await billableJoiningIds(prisma as unknown as PrismaService, [
        'j-1',
        'j-2',
      ]),
    ).toEqual(new Set(['j-1']));
    expect(prisma.joining.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['j-1', 'j-2'] } }, BILLABLE_JOINING] },
      select: { id: true },
    });
  });
});

describe('JoiningsService.list: number, location and remarks (T-2482, D-22482)', () => {
  const query = () => ({ page: 1, pageSize: 20 }) as ListJoiningsQuery;
  const remarked = () => {
    const row = joiningRow();
    row.submission.referenceRemark = 'Deepa referred by a friend';
    row.submission.managerRemark = 'Joined on time';
    return row;
  };

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'a %s (a Lineups role) gets the number and location: selected and returned',
    async (role) => {
      expect(seesJoinerContact(role)).toBe(true);
      const select = joiningSelect(caller(role)).submission.select;
      expect(select.candidate.select.phone).toBe(true);
      expect(select.candidate.select.currentLocation).toBe(true);
      const { prisma } = mock();
      prisma.joining.findMany.mockResolvedValue([remarked()]);
      const page = await service(prisma).list(caller(role), query());
      expect(page.items[0]).toMatchObject({
        candidatePhone: '9876543210',
        candidateLocation: 'Pune',
        referenceRemark: 'Deepa referred by a friend',
        managerRemark: 'Joined on time',
      });
    },
  );

  it('Accounts never has the number or location selected and the keys are absent', async () => {
    expect(seesJoinerContact('ACCOUNTS')).toBe(false);
    const select = joiningSelect(caller('ACCOUNTS')).submission.select;
    expect(select.candidate.select.phone).toBe(false);
    expect(select.candidate.select.currentLocation).toBe(false);
    const { prisma } = mock();
    const row = remarked();
    // What Prisma returns when the column is not selected.
    row.submission.candidate.phone = undefined;
    row.submission.candidate.currentLocation = undefined;
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('ACCOUNTS'), query());
    expect(prisma.joining.findMany.mock.calls[0]?.[0].select).toEqual(
      joiningSelect(caller('ACCOUNTS')),
    );
    expect(page.items[0]).not.toHaveProperty('candidatePhone');
    expect(page.items[0]).not.toHaveProperty('candidateLocation');
    expect(page.items[0].referenceRemark).toBe('Deepa referred by a friend');
    expect(page.items[0].managerRemark).toBe('Joined on time');
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a %s gets the vendor remark next to the other two, off the nested submission (T-2484)',
    async (role) => {
      expect(joiningSelect(caller(role)).submission.select.vendorRemark).toBe(
        true,
      );
      const { prisma } = mock();
      const row = remarked();
      row.submission.vendorRemark = 'Candidate confirmed DOJ';
      prisma.joining.findMany.mockResolvedValue([row]);
      const page = await service(prisma).list(caller(role), query());
      expect(page.items[0].vendorRemark).toBe('Candidate confirmed DOJ');
      expect(page.items[0].submission).not.toHaveProperty('vendorRemark');
    },
  );

  it('a candidate with no location and no remarks gives nulls', async () => {
    const { prisma } = mock();
    const row = joiningRow();
    row.submission.candidate.currentLocation = null;
    prisma.joining.findMany.mockResolvedValue([row]);
    const page = await service(prisma).list(caller('TL'), query());
    expect(page.items[0]).toMatchObject({
      candidatePhone: '9876543210',
      candidateLocation: null,
      referenceRemark: null,
      managerRemark: null,
      vendorRemark: null,
    });
  });

  it('the remarks are selected for every role and kept off the nested submission and candidate', async () => {
    for (const role of [
      'BOSS',
      'MANAGER',
      'TL',
      'RECRUITER',
      'ACCOUNTS',
    ] as const) {
      const select = joiningSelect(caller(role)).submission.select;
      expect(select.referenceRemark).toBe(true);
      expect(select.managerRemark).toBe(true);
    }
    const { prisma } = mock();
    prisma.joining.findMany.mockResolvedValue([remarked()]);
    const page = await service(prisma).list(caller('BOSS'), query());
    expect(page.items[0].submission).not.toHaveProperty('referenceRemark');
    expect(page.items[0].submission).not.toHaveProperty('managerRemark');
    expect(page.items[0].submission.candidate).not.toHaveProperty('phone');
    expect(page.items[0].submission.candidate).not.toHaveProperty(
      'currentLocation',
    );
  });

  it('reads the columns in the one page query: no query per row', async () => {
    const { prisma } = mock();
    const other = remarked();
    other.id = 'j2';
    prisma.joining.findMany.mockResolvedValue([remarked(), other]);
    prisma.joining.count.mockResolvedValue(2);
    const page = await service(prisma).list(caller('MANAGER'), query());
    expect(page.items.map((i) => i.candidatePhone)).toEqual([
      '9876543210',
      '9876543210',
    ]);
    // The page query itself carries the columns, so the rows need no read of their own.
    const select = prisma.joining.findMany.mock.calls[0]?.[0].select;
    expect(select.submission.select.candidate.select.phone).toBe(true);
    expect(select.submission.select.referenceRemark).toBe(true);
  });
});
