import { recruiterRows } from '../common/vendor-scope-spec.js';
import { LATEST_ROUND } from '../common/interview-outcome.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  POST_INTERVIEW_STATUSES,
  lineupOutcomeParts,
  type Role,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import {
  incentiveScope,
  submissionScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  IN_FORCE_INVOICE_LINE,
  BILLABLE_JOINING,
  joiningAmountsOf,
  payoutIncentiveScope,
} from '../joinings/joinings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import { BILLED_SUBMISSION } from '../common/in-force-invoice-line.js';
import { INCENTIVE_EARNINGS_SELECT } from '../incentives/incentive-earnings.js';
import {
  expectedIncentivesOf,
  NOTHING_EXPECTED,
} from '../incentives/incentive-expected.js';
import { slabJoiningIds } from '../incentives/slab-membership.js';
import { lineupFeeTotal, selectionFeesOf } from './lineup-selection-fees.js';
import { LineupsQuery } from './dto/lineups.query.js';
import { SetLineupRemarkDto } from './dto/set-lineup-remark.dto.js';
import {
  LINEUP_ROW,
  NOT_MANAGER_REMARK_WRITER,
  NOT_REFERENCE_WRITER,
  assertManagerRemarkWriter,
  assertReferenceRemarkWriter,
  lineupOutcomeWhere,
  lineupReplacements,
  lineupsWhere,
  shapeLineupMoney,
} from './lineups.js';
import { lineupStates, matches } from './lineup-states-spec.js';
import { NO_SUBMISSION } from './submission-messages.js';
import { SubmissionsService, toLineupRow } from './submissions.service.js';

vi.mock('../joinings/joinings.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../joinings/joinings.service.js')>()),
  joiningAmountsOf: vi.fn(),
}));
vi.mock('./lineup-selection-fees.js', () => ({
  lineupFeeTotal: vi.fn(),
  selectionFeesOf: vi.fn(),
}));
vi.mock('../incentives/incentive-expected.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../incentives/incentive-expected.js')
  >()),
  expectedIncentivesOf: vi.fn(),
}));
vi.mock('../incentives/slab-membership.js', () => ({
  slabJoiningIds: vi.fn(),
}));

/** A filter total as `lineupFeeTotal` answers it (T-2505). */
const total = (clientFeePaise: number) => ({
  clientFeePaise,
  capped: false as const,
});
const CAPPED = { clientFeePaise: null, capped: true as const };

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '7a2d3b5f-1c8e-4d2f-8b66-3e4f5a6b7c8d';
const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const SUBMISSION_2 = '4f6c9d5e-7081-4ca3-8def-5a6b7c8d9e0f';
const CANDIDATE = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const REQUIREMENT = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';
const JOINING = '5a7d0e6f-8192-4db4-9ef0-6b7c8d9e0f1a';
const as = (role: Role, id = ME) => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});

const UPDATED = new Date('2026-12-10T05:00:00Z');
const ROUND = new Date('2026-12-05T04:30:00Z');

const lineupRow = (extra: Record<string, unknown> = {}) => ({
  id: SUBMISSION,
  stage: 'JOINED',
  status: null as string | null,
  postInterviewStatus: 'SELECTED',
  updatedAt: UPDATED,
  referenceRemark: 'Joined on time',
  vendorRemark: null as string | null,
  managerRemark: null,
  owner: { id: ME, name: 'Deepa' },
  candidate: {
    id: CANDIDATE,
    code: 7,
    name: 'Deepa',
    phone: '9876543210',
    currentLocation: 'Pune',
    vendor: null as { id: string; name: string } | null,
  },
  requirement: {
    id: REQUIREMENT,
    code: 12,
    title: 'Telecaller',
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: null as number | null,
    client: { id: CLIENT, name: 'Deepa Textiles', creditDays: 45 },
  },
  joining: {
    id: JOINING,
    joiningDate: new Date('2026-12-15T00:00:00Z'),
    employeeCode: 'EMP-9',
    lastWorkingDay: null as Date | null,
  } as {
    id: string;
    joiningDate: Date;
    employeeCode: string | null;
    lastWorkingDay: Date | null;
  } | null,
  interviews: [{ scheduledAt: ROUND, timeSet: true }] as {
    scheduledAt: Date;
    timeSet: boolean;
  }[],
  ...extra,
});

/** An incentive row of `ownPayouts`; the client has paid (a receipt row) unless `waits`. */
const incentive = (
  status: string,
  amountPaise: number,
  dueOn: string,
  { waits = false, joiningId = JOINING as string | null } = {},
) => ({
  id: `${status}-${dueOn}`,
  joiningId,
  status,
  heldAt: null,
  amountPaise,
  dueOn: new Date(`${dueOn}T00:00:00Z`),
  receiptOn: waits ? null : new Date('2026-11-01T00:00:00Z'),
  joining: { invoiceLines: [], submission: { invoiceLines: [] } },
});

const AMOUNTS = {
  clientFeePaise: 5_000_000,
  vendorPayoutPaise: 1_000_000,
  incentivePaise: 250_000,
  paymentTermsDays: 30,
};

describe('lineupsWhere (T-2471)', () => {
  const none = {};

  it('keeps rows with an outcome or at Selected, Joined or Dropped, live and in scope', () => {
    expect(LINEUP_ROW).toEqual({
      OR: [
        { postInterviewStatus: { not: null } },
        { stage: { in: ['SELECTED', 'JOINED'] } },
        {
          stage: 'DROPPED',
          OR: [
            // Its own clause: a Dropped row with no status must not be lost to SQL's null comparison (T-2505).
            { status: null },
            { status: { not: 'NO_SHOW' } },
            { joining: { isNot: null } },
            { stageChanges: { some: { toStage: 'JOINED' } } },
            // A wrong Selected result taken back leaves its move in the log: a round nobody attended wins (T-2560).
            {
              stageChanges: { some: { toStage: 'SELECTED' } },
              OR: [
                { interviews: { some: { status: 'COMPLETED' } } },
                {
                  interviews: {
                    none: { status: { in: ['SCHEDULED', 'NO_SHOW'] } },
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    // LIVE_SUBMISSION hides archived submissions, candidates and jobs.
    expect(LIVE_SUBMISSION).toMatchObject({ archivedAt: null });
    expect(lineupsWhere(as('RECRUITER'), none)).toEqual({
      AND: [
        recruiterRows(ME, as('RECRUITER').agencyId),
        LIVE_SUBMISSION,
        LINEUP_ROW,
      ],
    });
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'takes the %s scope from submissionScope',
    (role) => {
      const where = lineupsWhere(as(role), none) as { AND: unknown[] };
      expect(where.AND[0]).toEqual(submissionScope(as(role)));
    },
  );

  it('adds every filter after the scope', () => {
    expect(
      lineupsWhere(as('MANAGER'), {
        clientId: CLIENT,
        requirementId: REQUIREMENT,
        postInterviewStatus: 'HR_SELECT',
        stage: 'SELECTED',
        q: 'Deepa',
      }),
    ).toEqual({
      AND: [
        submissionScope(as('MANAGER')),
        LIVE_SUBMISSION,
        LINEUP_ROW,
        { requirement: { clientId: CLIENT } },
        { requirementId: REQUIREMENT },
        lineupOutcomeWhere('HR_SELECT'),
        { stage: 'SELECTED' },
        submissionSearch('Deepa'),
      ],
    });
  });

  it('keeps a row billed by an in-force invoice line on the submission or on its joining (OR has no scope builder)', () => {
    expect(BILLED_SUBMISSION).toEqual({
      OR: [
        { invoiceLines: { some: IN_FORCE_INVOICE_LINE } },
        { joining: { invoiceLines: { some: IN_FORCE_INVOICE_LINE } } },
      ],
    });
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'filters %s to billed rows with billed=true and to not billed rows with billed=false (T-2480)',
    (role) => {
      const base = [submissionScope(as(role)), LIVE_SUBMISSION, LINEUP_ROW];
      expect(lineupsWhere(as(role), { billed: true })).toEqual({
        AND: [...base, BILLED_SUBMISSION],
      });
      expect(lineupsWhere(as(role), { billed: false })).toEqual({
        AND: [...base, { NOT: BILLED_SUBMISSION }],
      });
    },
  );

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'ignores billed for %s, who never sees the Billed label (T-2480)',
    (role) => {
      expect(lineupsWhere(as(role), { billed: true })).toEqual(
        lineupsWhere(as(role), {}),
      );
      expect(lineupsWhere(as(role), { billed: false })).toEqual(
        lineupsWhere(as(role), {}),
      );
    },
  );

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'filters %s by the Not interested and Replacement labels, by the rules of the labels (T-2505)',
    (role) => {
      const base = [submissionScope(as(role)), LIVE_SUBMISSION, LINEUP_ROW];
      expect(lineupsWhere(as(role), { label: 'NOT_INTERESTED' })).toEqual({
        AND: [...base, { stage: 'DROPPED', status: 'NOT_INTERESTED' }],
      });
      expect(lineupsWhere(as(role), { label: 'REPLACEMENT' })).toEqual({
        AND: [
          ...base,
          {
            joining: {
              replacementCases: { some: { status: { not: 'CANCELLED' } } },
            },
          },
        ],
      });
    },
  );

  it('adds no billed clause when billed is left out', () => {
    expect(
      (lineupsWhere(as('BOSS'), {}) as { AND: unknown[] }).AND,
    ).toHaveLength(3);
  });
});

describe('lineupOutcomeWhere (T-2515): the filter returns the rows that show the outcome', () => {
  it('matches the Outcome cell for every stage, status and outcome', () => {
    for (const row of lineupStates()) {
      const parts = lineupOutcomeParts(row);
      for (const status of POST_INTERVIEW_STATUSES) {
        const shown =
          (parts.outcome && row.postInterviewStatus === status) ||
          (status === 'REJECTED' &&
            row.stage === 'DROPPED' &&
            row.status === 'REJECTED');
        expect(
          matches(lineupOutcomeWhere(status), row),
          `${status} on ${JSON.stringify(row)}`,
        ).toBe(shown);
      }
    }
  });

  it('leaves Not interested out of Rejected and finds a drop by status alone', () => {
    const drop = { stage: 'DROPPED' as const };
    const where = lineupOutcomeWhere('REJECTED');
    expect(
      matches(where, {
        ...drop,
        status: 'NOT_INTERESTED',
        postInterviewStatus: 'REJECTED',
      }),
    ).toBe(false);
    expect(
      matches(where, {
        ...drop,
        status: 'REJECTED',
        postInterviewStatus: null,
      }),
    ).toBe(true);
    // No status: SQL's null comparison must not lose it.
    expect(
      matches(where, {
        ...drop,
        status: null,
        postInterviewStatus: 'REJECTED',
      }),
    ).toBe(true);
  });
});

describe('lineupReplacements (T-2515)', () => {
  const db = (rows: object[]) => {
    const findMany = vi.fn().mockResolvedValue(rows);
    return {
      findMany,
      prisma: { submission: { findMany } } as unknown as PrismaService,
    };
  };

  it('reads nothing for an empty page', async () => {
    const { findMany, prisma } = db([]);
    expect(await lineupReplacements(prisma, [])).toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
  });

  it('gives the period of each row and names the candidate replaced, bounded by the page ids', async () => {
    const requirement = { approvalStatus: 'APPROVED', replacementDays: 60 };
    const { findMany, prisma } = db([
      {
        id: SUBMISSION,
        requirement,
        joining: {
          rateSnapshotAt: UPDATED,
          rateReplacementDays: 90,
          replacementFor: {
            originalJoining: {
              id: 'j0',
              submission: { candidate: { name: 'Deepa K' } },
            },
          },
        },
      },
      { id: SUBMISSION_2, requirement, joining: null },
    ]);
    const terms = await lineupReplacements(prisma, [SUBMISSION, SUBMISSION_2]);
    expect(terms.get(SUBMISSION)).toEqual({
      replacementDays: 90,
      replacementFor: { joiningId: 'j0', candidateName: 'Deepa K' },
    });
    expect(terms.get(SUBMISSION_2)).toEqual({
      replacementDays: 60,
      replacementFor: null,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [SUBMISSION, SUBMISSION_2] } },
        take: 2,
      }),
    );
  });
});

describe('LineupsQuery label (T-2505)', () => {
  it.each(['NOT_INTERESTED', 'REPLACEMENT', undefined])(
    'takes %s',
    async (label) => {
      expect(
        await validate(plainToInstance(LineupsQuery, { label })),
      ).toHaveLength(0);
    },
  );
  it.each(['BILLED', 'not_interested', ''])(
    'refuses %j (400)',
    async (label) => {
      const errors = await validate(plainToInstance(LineupsQuery, { label }));
      expect(errors.map((e) => e.constraints)).toEqual([
        { isIn: 'Choose a valid label.' },
      ]);
    },
  );
});

describe('LineupsQuery billed (T-2480)', () => {
  const parse = async (raw: Record<string, unknown>) => {
    const dto = plainToInstance(LineupsQuery, raw);
    return { dto, errors: await validate(dto) };
  };

  it('turns the strings true and false into booleans', async () => {
    expect((await parse({ billed: 'true' })).dto.billed).toBe(true);
    expect((await parse({ billed: 'false' })).dto.billed).toBe(false);
    expect((await parse({})).dto.billed).toBeUndefined();
  });

  it.each(['yes', '1', ''])('refuses billed=%j (400)', async (value) => {
    const { errors } = await parse({ billed: value });
    expect(errors.map((e) => e.property)).toEqual(['billed']);
  });
});

describe('shapeLineupMoney (T-2471, D-22475 lines 6 and 11)', () => {
  const pieces = (
    over: Partial<Parameters<typeof shapeLineupMoney>[1]> = {},
  ) => ({
    hasJoining: true,
    incentivePaise: 250_000,
    paymentTermsDays: null,
    clientCreditDays: 45,
    defaultDueDays: 30,
    clientFeePaise: 5_000_000,
    vendorPayout: { amountPaise: 900_000, adjustmentPaise: 100_000 },
    billed: true,
    replacement: false,
    inMonthlySlab: false,
    expected: NOTHING_EXPECTED,
    billable: true,
    payoutBucket: null,
    dueOn: null as string | null,
    today: '2026-12-16',
    ...over,
  });

  it.each<Role>(['RECRUITER', 'TL'])(
    'leaves the fee, vendor payout, billed and billable keys out for %s',
    (role) => {
      const res = shapeLineupMoney(role, pieces());
      expect(res).toEqual({
        payoutPaise: 250_000,
        paymentTermsDays: 45,
        payoutBucket: null,
        dueOn: null,
        dueInDays: null,
        replacement: false,
        inMonthlySlab: false,
        ...NOTHING_EXPECTED,
      });
      expect('clientFeePaise' in res).toBe(false);
      expect('billed' in res).toBe(false);
      expect('billable' in res).toBe(false);
      expect('vendorPayoutPaise' in res).toBe(false);
    },
  );

  it.each<Role>(['RECRUITER', 'TL', 'BOSS', 'MANAGER'])(
    'shows %s the Replacement label on a replaced joining (D-22496)',
    (role) => {
      const res = shapeLineupMoney(role, pieces({ replacement: true }));
      expect(res.replacement).toBe(true);
      // Never on a row with no joining.
      expect(
        shapeLineupMoney(role, pieces({ replacement: true, hasJoining: false }))
          .replacement,
      ).toBe(false);
    },
  );

  it.each<Role>(['RECRUITER', 'TL'])(
    'sends %s the Replacement label with no fee or money key (D-22496)',
    (role) => {
      const res = shapeLineupMoney(role, pieces({ replacement: true }));
      expect(Object.keys(res).sort()).toEqual([
        'dueInDays',
        'dueOn',
        'expectedDueInDays',
        'expectedDueOn',
        'expectedPaise',
        'expectedState',
        'expectedWaitingPaise',
        'inMonthlySlab',
        'paymentTermsDays',
        'payoutBucket',
        'payoutPaise',
        'replacement',
      ]);
    },
  );

  it.each([
    ['in the future', '2026-12-26', 10],
    ['today', '2026-12-16', 0],
    ['overdue', '2026-12-13', -3],
    ['across a month end', '2027-01-01', 16],
  ] as const)(
    'counts the days to a due day %s (T-2496)',
    (_label, dueOn, days) => {
      expect(shapeLineupMoney('RECRUITER', pieces({ dueOn }))).toMatchObject({
        dueOn,
        dueInDays: days,
      });
    },
  );

  it('has no due day before a joining, even if one is passed (T-2496)', () => {
    expect(
      shapeLineupMoney(
        'MANAGER',
        pieces({
          hasJoining: false,
          dueOn: '2026-12-20',
          payoutBucket: 'DUE',
        }),
      ),
    ).toMatchObject({ dueOn: null, dueInDays: null, payoutBucket: null });
  });

  it.each<Role>(['BOSS', 'MANAGER'])('adds them for %s', (role) => {
    expect(shapeLineupMoney(role, pieces())).toEqual({
      payoutPaise: 250_000,
      paymentTermsDays: 45,
      payoutBucket: null,
      dueOn: null,
      dueInDays: null,
      clientFeePaise: 5_000_000,
      vendorPayoutPaise: 1_000_000,
      billed: true,
      replacement: false,
      inMonthlySlab: false,
      ...NOTHING_EXPECTED,
      billable: true,
      // Null when no terms were read (T-2515), never left out for these roles.
      replacementDays: null,
      replacementFor: null,
    });
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'gives a %s the replacement terms, also before a joining (T-2515)',
    (role) => {
      const terms = {
        replacementDays: 90,
        replacementFor: { joiningId: 'j0', candidateName: 'Deepa K' },
      };
      expect(shapeLineupMoney(role, pieces({ terms }))).toMatchObject(terms);
      expect(
        shapeLineupMoney(role, pieces({ terms, hasJoining: false }))
          .replacementDays,
      ).toBe(90);
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'never sends a %s the replacement terms, even if read (T-2515)',
    (role) => {
      const shaped = shapeLineupMoney(
        role,
        pieces({ terms: { replacementDays: 90, replacementFor: null } }),
      );
      expect(shaped).not.toHaveProperty('replacementDays');
      expect(shaped).not.toHaveProperty('replacementFor');
    },
  );

  it.each<Role>(['RECRUITER', 'TL', 'BOSS', 'MANAGER'])(
    'gives %s no payout before a joining or with no live incentive (T-2484), and a live ₹0 as 0',
    (role) => {
      expect(
        shapeLineupMoney(role, pieces({ hasJoining: false })).payoutPaise,
      ).toBeNull();
      expect(
        shapeLineupMoney(role, pieces({ incentivePaise: null })).payoutPaise,
      ).toBeNull();
      expect(
        shapeLineupMoney(role, pieces({ incentivePaise: 0 })).payoutPaise,
      ).toBe(0);
    },
  );

  it('flags a non-billable joining, and a selection with no joining as billable (T-2484, T-2505)', () => {
    expect(
      shapeLineupMoney('MANAGER', pieces({ billable: false })),
    ).toMatchObject({ clientFeePaise: 5_000_000, billable: false });
    expect(
      shapeLineupMoney('BOSS', pieces({ hasJoining: false, billable: true }))
        .billable,
    ).toBe(true);
    expect(
      'billable' in shapeLineupMoney('TL', pieces({ billable: false })),
    ).toBe(false);
  });

  it('prefers the job payment days, even 0, over the client credit days, then the agency default (T-2508)', () => {
    expect(
      shapeLineupMoney('RECRUITER', pieces({ paymentTermsDays: 0 }))
        .paymentTermsDays,
    ).toBe(0);
    expect(
      shapeLineupMoney(
        'RECRUITER',
        pieces({ paymentTermsDays: null, clientCreditDays: null }),
      ).paymentTermsDays,
    ).toBe(30);
  });

  it('keeps an unpriced fee and a missing vendor payout as null, never 0 (and no due day as null)', () => {
    expect(
      shapeLineupMoney(
        'MANAGER',
        pieces({ clientFeePaise: null, vendorPayout: null }),
      ),
    ).toMatchObject({ clientFeePaise: null, vendorPayoutPaise: null });
  });
});

describe('remark writer guards (T-2471)', () => {
  it('lets only the submission owner write the remark by reference', () => {
    expect(() => assertReferenceRemarkWriter({ id: ME }, ME)).not.toThrow();
    expect(() => assertReferenceRemarkWriter({ id: OTHER }, ME)).toThrow(
      new ForbiddenException(NOT_REFERENCE_WRITER),
    );
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'lets %s write the remark by manager',
    (role) => {
      expect(() => assertManagerRemarkWriter({ role })).not.toThrow();
    },
  );

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'refuses the remark by manager to %s',
    (role) => {
      expect(() => assertManagerRemarkWriter({ role })).toThrow(
        new ForbiddenException(NOT_MANAGER_REMARK_WRITER),
      );
    },
  );
});

describe('toLineupRow (T-2471)', () => {
  it('sends dates as days, the latest round time and the reference parts, never the credit days', () => {
    const row = toLineupRow(
      lineupRow({
        joining: {
          id: JOINING,
          joiningDate: new Date('2026-12-15T00:00:00Z'),
          employeeCode: null,
          lastWorkingDay: new Date('2027-01-31T00:00:00Z'),
        },
        candidate: {
          ...lineupRow().candidate,
          vendor: { id: OTHER, name: 'Deepa Staffing' },
        },
      }) as never,
      'Client liked her',
    );
    expect(row).toEqual({
      id: SUBMISSION,
      interviewAt: ROUND.toISOString(),
      interviewTimeSet: true,
      updatedAt: UPDATED.toISOString(),
      candidate: {
        id: CANDIDATE,
        code: 7,
        name: 'Deepa',
        phone: '9876543210',
        currentLocation: 'Pune',
      },
      requirement: {
        id: REQUIREMENT,
        code: 12,
        title: 'Telecaller',
        client: { id: CLIENT, name: 'Deepa Textiles' },
      },
      owner: { id: ME, name: 'Deepa' },
      vendor: { id: OTHER, name: 'Deepa Staffing' },
      stage: 'JOINED',
      status: null,
      postInterviewStatus: 'SELECTED',
      postInterviewNote: 'Client liked her',
      joiningDate: '2026-12-15',
      employeeCode: null,
      lastWorkingDay: '2027-01-31',
      referenceRemark: 'Joined on time',
      vendorRemark: null,
      managerRemark: null,
    });
  });

  it('sends the status within the stage, so Dropped / Not interested can be named (T-2484)', () => {
    const row = toLineupRow(
      lineupRow({ stage: 'DROPPED', status: 'NOT_INTERESTED' }) as never,
      null,
    );
    expect(row).toMatchObject({ stage: 'DROPPED', status: 'NOT_INTERESTED' });
  });

  it('sends the vendor remark apart from the staff remark by reference (T-2480)', () => {
    const row = toLineupRow(
      lineupRow({ vendorRemark: 'Candidate confirmed DOJ' }) as never,
      null,
    );
    expect(row).toMatchObject({
      referenceRemark: 'Joined on time',
      vendorRemark: 'Candidate confirmed DOJ',
    });
  });

  it('says when only the day of the interview is known (T-2507)', () => {
    const row = toLineupRow(
      lineupRow({
        interviews: [{ scheduledAt: ROUND, timeSet: false }],
      }) as never,
      null,
    );
    expect(row).toMatchObject({
      interviewAt: ROUND.toISOString(),
      interviewTimeSet: false,
    });
  });

  it('has nulls with no joining and no interview', () => {
    const row = toLineupRow(
      lineupRow({ joining: null, interviews: [] }) as never,
      null,
    );
    expect(row).toMatchObject({
      interviewAt: null,
      joiningDate: null,
      employeeCode: null,
      lastWorkingDay: null,
    });
  });
});

describe('SubmissionsService lineups and remarks (T-2471)', () => {
  let prisma: {
    submission: Record<
      'findMany' | 'count' | 'findFirst' | 'update',
      ReturnType<typeof vi.fn>
    >;
    submissionPostInterviewChange: { findMany: ReturnType<typeof vi.fn> };
    submissionStageChange: { findMany: ReturnType<typeof vi.fn> };
    incentive: { findMany: ReturnType<typeof vi.fn> };
    joining: { findMany: ReturnType<typeof vi.fn> };
    invoiceLine: { findMany: ReturnType<typeof vi.fn> };
    replacementCase: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: SubmissionsService;
  const revisions = {} as FeeRevisionsService;
  const query = { page: 1, pageSize: 20 };
  // Today in India is 2026-12-16 (T-2496).
  const NOW = new Date('2026-12-16T06:00:00Z');
  // 20:00 UTC is already the next day in India.
  const OUTCOME_AT = new Date('2026-12-12T20:00:00Z');
  const MOVED_AT = new Date('2026-12-09T05:00:00Z');

  const visibleRow = (ownerId = ME) => ({
    id: SUBMISSION,
    stage: 'SELECTED',
    status: null,
    customStage: null,
    postInterviewStatus: 'HR_SELECT',
    createdAt: UPDATED,
    candidate: {
      id: CANDIDATE,
      code: 7,
      name: 'Deepa',
      currentCompany: null,
      vendor: null,
    },
    requirement: {
      id: REQUIREMENT,
      code: 12,
      title: 'Telecaller',
      client: {
        id: CLIENT,
        name: 'Deepa Textiles',
        managerId: ME,
        manager: { id: ME, name: 'Deepa' },
        onboardingOwner: null,
        agency: { onboardingOwner: null },
        submissionCustomFields: [],
      },
    },
    owner: { id: ownerId, name: 'Deepa' },
    rejectionReason: null,
    clientFieldAnswers: null,
    _count: { stageChanges: 0 },
    stageChanges: [],
    stageRequests: [],
    interviews: [] as { id: string }[],
  });

  beforeEach(() => {
    vi.mocked(joiningAmountsOf).mockReset();
    vi.mocked(lineupFeeTotal).mockReset();
    vi.mocked(selectionFeesOf).mockReset().mockResolvedValue(new Map());
    vi.mocked(slabJoiningIds).mockReset().mockResolvedValue(new Set());
    vi.mocked(expectedIncentivesOf).mockReset().mockResolvedValue(new Map());
    prisma = {
      submission: {
        findMany: vi.fn().mockResolvedValue([
          lineupRow(),
          lineupRow({
            id: SUBMISSION_2,
            stage: 'INTERVIEW_COMPLETED',
            postInterviewStatus: 'SHORTLISTED',
            joining: null,
          }),
        ]),
        count: vi.fn().mockResolvedValue(2),
        findFirst: vi.fn().mockResolvedValue(visibleRow()),
        update: vi.fn().mockResolvedValue({}),
      },
      submissionPostInterviewChange: {
        findMany: vi.fn().mockResolvedValue([
          {
            submissionId: SUBMISSION,
            note: 'Good fit',
            createdAt: OUTCOME_AT,
          },
        ]),
      },
      // The latest move into the current stage (T-2496): only the second row has one here.
      submissionStageChange: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { submissionId: SUBMISSION_2, createdAt: MOVED_AT },
          ]),
      },
      incentive: {
        findMany: vi
          .fn()
          .mockResolvedValue([incentive('PENDING', 150_000, '2026-12-26')]),
      },
      // `billableJoiningIds` (T-2484): the page's joining is billable unless a test says otherwise.
      joining: {
        findMany: vi.fn().mockResolvedValue([{ id: JOINING }]),
      },
      invoiceLine: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ submissionId: null, joiningId: JOINING }]),
      },
      replacementCase: {
        findMany: vi.fn().mockResolvedValue([{ originalJoiningId: JOINING }]),
      },
      $transaction: vi.fn((arg: unknown) => Promise.all(arg as unknown[])),
    };
    service = new SubmissionsService(
      prisma as unknown as PrismaService,
      {} as PrescreeningService,
      revisions,
      { get: vi.fn().mockResolvedValue(30) } as never,
    );
  });

  it('pages over lineupsWhere, newest change first, with the same where for the count', async () => {
    const res = await service.lineups(as('RECRUITER'), {
      ...query,
      page: 2,
      pageSize: 10,
    });
    const where = lineupsWhere(as('RECRUITER'), {});
    expect(prisma.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(prisma.submission.count).toHaveBeenCalledWith({ where });
    expect(res).toMatchObject({ total: 2, page: 2, pageSize: 10 });
  });

  it('gives a Recruiter their own payout and the payment days, and no money keys or fee total', async () => {
    const res = await service.lineups(as('RECRUITER'), query);
    expect(joiningAmountsOf).not.toHaveBeenCalled();
    expect(lineupFeeTotal).not.toHaveBeenCalled();
    expect(prisma.invoiceLine.findMany).not.toHaveBeenCalled();
    expect(prisma.incentive.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { joiningId: { in: [JOINING] } },
          { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
          incentiveScope(as('RECRUITER')),
        ],
      },
      select: { ...INCENTIVE_EARNINGS_SELECT, joiningId: true },
      orderBy: { id: 'asc' },
      take: 500,
    });
    expect(res.items[0]).toMatchObject({
      payoutPaise: 150_000,
      paymentTermsDays: 45,
      postInterviewNote: 'Good fit',
    });
    expect(res.items[1]).toMatchObject({ payoutPaise: null });
    for (const item of res.items) {
      expect('clientFeePaise' in item).toBe(false);
      expect('billed' in item).toBe(false);
      expect('billable' in item).toBe(false);
      expect('vendorPayoutPaise' in item).toBe(false);
    }
    expect('clientFeeTotalPaise' in res).toBe(false);
    expect('clientFeeTotalCapped' in res).toBe(false);
  });

  it('counts the job payment days only while they are in force, or as copied at Joined (T-2508)', async () => {
    const base = lineupRow();
    const job = { ...base.requirement, paymentTermsDays: 10 };
    const held = { ...job, commercialStatus: 'PENDING' };
    const copied = {
      ...base.joining,
      rateSnapshotAt: new Date('2026-12-15T06:00:00Z'),
      rateFeeSlabs: null,
      ratePaymentTermsDays: 20,
    } as unknown as typeof base.joining;
    prisma.submission.findMany.mockResolvedValue([
      lineupRow({ requirement: job }),
      lineupRow({ requirement: held }),
      lineupRow({ requirement: held, joining: null }),
      lineupRow({ requirement: held, joining: copied }),
      lineupRow({
        requirement: {
          ...held,
          client: { ...held.client, creditDays: null as unknown as number },
        },
      }),
    ]);
    const res = await service.lineups(as('RECRUITER'), query);
    expect(res.items.map((i) => i.paymentTermsDays)).toEqual([
      10, 45, 45, 20, 30,
    ]);
    // Neither the approval nor the fee columns reach the caller.
    expect(res.items[0].requirement).not.toHaveProperty('commercialStatus');
    expect(res.items[0].requirement).not.toHaveProperty('feeSlabs');
  });

  it('reads no incentive when the page has no joining', async () => {
    prisma.submission.findMany.mockResolvedValue([
      lineupRow({ joining: null }),
    ]);
    const res = await service.lineups(as('TL'), query);
    expect(prisma.incentive.findMany).not.toHaveBeenCalled();
    expect(lineupFeeTotal).not.toHaveBeenCalled();
    expect('clientFeeTotalPaise' in res).toBe(false);
    expect(res.items[0].payoutPaise).toBeNull();
  });

  it('takes the interview date from the latest round that was not cancelled (T-2508)', async () => {
    vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    await service.lineups(as('BOSS'), query);
    const select = prisma.submission.findMany.mock.calls[0][0].select;
    expect(select.interviews).toEqual(LATEST_ROUND);
    expect(LATEST_ROUND).toMatchObject({
      where: { status: { not: 'CANCELLED' } },
      take: 1,
    });
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'gives %s the fee, vendor payout, Billed, Replacement and the fee total over the whole filter',
    async (role) => {
      vi.mocked(joiningAmountsOf).mockResolvedValue(
        new Map([[JOINING, AMOUNTS]]),
      );
      // More than this page's fee: the total covers rows on other pages too.
      vi.mocked(lineupFeeTotal).mockResolvedValue(total(12_500_000));
      const filter = { ...query, clientId: CLIENT, q: 'Deepa' };
      const res = await service.lineups(as(role), filter);
      expect(joiningAmountsOf).toHaveBeenCalledWith(
        prisma,
        revisions,
        as(role),
        [JOINING],
        30,
      );
      expect(lineupFeeTotal).toHaveBeenCalledWith(
        prisma,
        revisions,
        as(role),
        lineupsWhere(as(role), filter),
      );
      // Their payout is read like everyone's, so a joining with no live incentive is null (T-2484).
      expect(prisma.incentive.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { joiningId: { in: [JOINING] } },
            { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
            payoutIncentiveScope(as(role)),
          ],
        },
        select: { ...INCENTIVE_EARNINGS_SELECT, joiningId: true },
        orderBy: { id: 'asc' },
        take: 500,
      });
      expect(prisma.joining.findMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: [JOINING] } }, BILLABLE_JOINING] },
        select: { id: true },
      });
      expect(prisma.invoiceLine.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            IN_FORCE_INVOICE_LINE,
            {
              OR: [
                { submissionId: { in: [SUBMISSION, SUBMISSION_2] } },
                { joiningId: { in: [JOINING] } },
              ],
            },
          ],
        },
        select: { submissionId: true, joiningId: true },
        take: 4,
      });
      expect(prisma.replacementCase.findMany).toHaveBeenCalledWith({
        where: {
          originalJoiningId: { in: [JOINING] },
          status: { not: 'CANCELLED' },
        },
        select: { originalJoiningId: true },
        take: 1,
      });
      expect(res.items[0]).toMatchObject({
        payoutPaise: 150_000,
        paymentTermsDays: 45,
        clientFeePaise: 5_000_000,
        vendorPayoutPaise: 1_000_000,
        billed: true,
        replacement: true,
        billable: true,
      });
      expect(res.items[1]).toMatchObject({
        payoutPaise: null,
        clientFeePaise: null,
        vendorPayoutPaise: null,
        billed: false,
        replacement: false,
        billable: false,
      });
      expect(res.clientFeeTotalPaise).toBe(12_500_000);
      expect(res.clientFeeTotalCapped).toBe(false);
    },
  );

  it.each<Role>(['BOSS', 'MANAGER'])(
    'sends %s no fee total and clientFeeTotalCapped when the filter is over the cap (T-2480)',
    async (role) => {
      vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
      vi.mocked(lineupFeeTotal).mockResolvedValue(CAPPED);
      const res = await service.lineups(as(role), query);
      expect(res.clientFeeTotalCapped).toBe(true);
      expect('clientFeeTotalPaise' in res).toBe(false);
    },
  );

  it('passes the billed filter into the fee total, so the total matches the list (T-2480)', async () => {
    vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
    vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    const filter = { ...query, billed: false };
    await service.lineups(as('MANAGER'), filter);
    const where = lineupsWhere(as('MANAGER'), filter);
    expect((where as { AND: unknown[] }).AND).toContainEqual({
      NOT: BILLED_SUBMISSION,
    });
    expect(prisma.submission.count).toHaveBeenCalledWith({ where });
    expect(lineupFeeTotal).toHaveBeenCalledWith(
      prisma,
      revisions,
      as('MANAGER'),
      where,
    );
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'gives %s a null payout for a joining with no live incentive, not 0 (T-2484)',
    async (role) => {
      vi.mocked(joiningAmountsOf).mockResolvedValue(
        new Map([[JOINING, { ...AMOUNTS, incentivePaise: 0 }]]),
      );
      vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
      prisma.incentive.findMany.mockResolvedValue([]);
      const res = await service.lineups(as(role), query);
      expect(res.items[0].payoutPaise).toBeNull();
    },
  );

  it('gives a Recruiter a null payout with no live incentive, and ₹0 for a live one of 0 (T-2484)', async () => {
    prisma.incentive.findMany.mockResolvedValue([]);
    let res = await service.lineups(as('RECRUITER'), query);
    expect(res.items[0].payoutPaise).toBeNull();
    prisma.incentive.findMany.mockResolvedValue([
      incentive('PENDING', 0, '2026-12-26'),
    ]);
    res = await service.lineups(as('RECRUITER'), query);
    expect(res.items[0].payoutPaise).toBe(0);
  });

  it('flags a joining dropped inside the replacement period not billable, keeping its fee (T-2484)', async () => {
    prisma.submission.findMany.mockResolvedValue([
      lineupRow({ stage: 'DROPPED', status: 'NOT_INTERESTED' }),
    ]);
    vi.mocked(joiningAmountsOf).mockResolvedValue(
      new Map([[JOINING, AMOUNTS]]),
    );
    vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    prisma.joining.findMany.mockResolvedValue([]);
    const res = await service.lineups(as('MANAGER'), query);
    expect(res.items[0]).toMatchObject({
      clientFeePaise: 5_000_000,
      billable: false,
      status: 'NOT_INTERESTED',
    });
    expect(res.clientFeeTotalPaise).toBe(0);
  });

  it('reads no billable flag for a Recruiter or TL', async () => {
    await service.lineups(as('TL'), query);
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
    const res = await service.lineups(as('RECRUITER'), query);
    expect('billable' in res.items[0]).toBe(false);
  });

  it('marks a selection billed by its own invoice line', async () => {
    vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
    vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    prisma.invoiceLine.findMany.mockResolvedValue([
      { submissionId: SUBMISSION_2, joiningId: null },
    ]);
    const res = await service.lineups(as('BOSS'), query);
    expect(res.items.map((i) => i.billed)).toEqual([false, true]);
    expect(res.clientFeeTotalPaise).toBe(0);
  });

  describe('selection fees and monthly slab (T-2505, D-22505)', () => {
    const selected = () =>
      lineupRow({ id: SUBMISSION_2, stage: 'SELECTED', joining: null });

    beforeEach(() => {
      vi.mocked(joiningAmountsOf).mockResolvedValue(
        new Map([[JOINING, AMOUNTS]]),
      );
      vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    });

    it.each<Role>(['BOSS', 'MANAGER'])(
      'shows %s the fee of a selection with no joining, billable',
      async (role) => {
        prisma.submission.findMany.mockResolvedValue([lineupRow(), selected()]);
        vi.mocked(selectionFeesOf).mockResolvedValue(
          new Map([[SUBMISSION_2, { feePaise: 4_200_000, billable: true }]]),
        );
        const res = await service.lineups(as(role), query);
        expect(selectionFeesOf).toHaveBeenCalledWith(prisma, revisions, [
          SUBMISSION,
          SUBMISSION_2,
        ]);
        expect(res.items[1]).toMatchObject({
          clientFeePaise: 4_200_000,
          billable: true,
          payoutPaise: null,
        });
        // A row billed per joining keeps its joining's fee.
        expect(res.items[0].clientFeePaise).toBe(5_000_000);
      },
    );

    it('prefers the selection fee and its billable flag over the joining, even an unpriced one', async () => {
      prisma.submission.findMany.mockResolvedValue([lineupRow()]);
      vi.mocked(selectionFeesOf).mockResolvedValue(
        new Map([[SUBMISSION, { feePaise: null, billable: false }]]),
      );
      const res = await service.lineups(as('MANAGER'), query);
      expect(res.items[0]).toMatchObject({
        clientFeePaise: null,
        billable: false,
      });
    });

    it.each<Role>(['TL', 'RECRUITER'])(
      'reads no selection fee and no total for %s',
      async (role) => {
        const res = await service.lineups(as(role), query);
        expect(selectionFeesOf).not.toHaveBeenCalled();
        expect(lineupFeeTotal).not.toHaveBeenCalled();
        expect('clientFeePaise' in res.items[0]).toBe(false);
      },
    );

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      'tells %s a joining is in a monthly slab, with no amount',
      async (role) => {
        prisma.incentive.findMany.mockResolvedValue([]);
        vi.mocked(slabJoiningIds).mockResolvedValue(new Set([JOINING]));
        const res = await service.lineups(as(role), query, NOW);
        expect(slabJoiningIds).toHaveBeenCalledWith(
          prisma,
          as(role),
          [JOINING],
          NOW,
        );
        expect(res.items[0]).toMatchObject({
          inMonthlySlab: true,
          payoutPaise: null,
          dueOn: null,
        });
        expect(res.items[1].inMonthlySlab).toBe(false);
      },
    );

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      'sends %s the expected payout in its own fields, read once for the page’s joinings (T-2514)',
      async (role) => {
        prisma.incentive.findMany.mockResolvedValue([]);
        vi.mocked(expectedIncentivesOf).mockResolvedValue(
          new Map([
            [
              JOINING,
              [
                {
                  recipient: { id: 'rec', name: 'Deepa', role: 'RECRUITER' },
                  ruleName: 'Flat',
                  state: 'EXPECTED',
                  amountPaise: 100_000,
                  dueOn: '2027-01-04',
                  dueInDays: 19,
                },
                {
                  recipient: { id: 'rec', name: 'Deepa', role: 'RECRUITER' },
                  ruleName: 'Receipts',
                  state: 'WAITS_FOR_CLIENT',
                  amountPaise: 50_000,
                  dueOn: null,
                  dueInDays: null,
                },
              ],
            ],
          ]),
        );
        const res = await service.lineups(as(role), query, NOW);
        expect(expectedIncentivesOf).toHaveBeenCalledTimes(1);
        expect(expectedIncentivesOf).toHaveBeenCalledWith(
          prisma,
          revisions,
          as(role),
          [JOINING],
          NOW,
        );
        expect(res.items[0]).toMatchObject({
          payoutPaise: null,
          dueOn: null,
          expectedPaise: 100_000,
          expectedDueOn: '2027-01-04',
          expectedDueInDays: 19,
          expectedState: 'EXPECTED',
          expectedWaitingPaise: 50_000,
        });
        expect(res.items[1]).toMatchObject(NOTHING_EXPECTED);
      },
    );

    it('uses the label filter for the list, the count and the total alike', async () => {
      const filter = { ...query, label: 'REPLACEMENT' as const };
      await service.lineups(as('MANAGER'), filter);
      const where = lineupsWhere(as('MANAGER'), filter);
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.submission.count).toHaveBeenCalledWith({ where });
      expect(lineupFeeTotal).toHaveBeenCalledWith(
        prisma,
        revisions,
        as('MANAGER'),
        where,
      );
    });
  });

  it('returns an empty page and reads no money with no rows', async () => {
    prisma.submission.findMany.mockResolvedValue([]);
    prisma.submission.count.mockResolvedValue(0);
    vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
    vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
    const res = await service.lineups(as('MANAGER'), query);
    expect(res).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      clientFeeTotalPaise: 0,
      clientFeeTotalCapped: false,
    });
    expect(prisma.invoiceLine.findMany).not.toHaveBeenCalled();
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
    expect(prisma.incentive.findMany).not.toHaveBeenCalled();
    expect(
      prisma.submissionPostInterviewChange.findMany,
    ).not.toHaveBeenCalled();
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
  });

  describe('due day, Replacement label and Date (T-2496, D-22496)', () => {
    it('gives a Recruiter the due day of their own live incentive, and null with no joining', async () => {
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: 150_000,
        payoutBucket: 'DUE',
        dueOn: '2026-12-26',
        dueInDays: 10,
      });
      expect(res.items[1]).toMatchObject({ dueOn: null, dueInDays: null });
    });

    it('shows an overdue incentive as negative days, and due today as 0', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('APPROVED', 150_000, '2026-12-11'),
      ]);
      let res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0].dueInDays).toBe(-5);
      prisma.incentive.findMany.mockResolvedValue([
        incentive('APPROVED', 150_000, '2026-12-16'),
      ]);
      res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0].dueInDays).toBe(0);
    });

    it('gives no due day while the incentive waits for the client, however old its stored day (T-2508, D-22508c)', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('APPROVED', 150_000, '2026-10-01', { waits: true }),
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: 150_000,
        payoutBucket: 'EXPECTED',
        dueOn: null,
        dueInDays: null,
      });
    });

    it('reads every batch of the page’s incentives', async () => {
      const full = Array.from({ length: 500 }, (_, i) => ({
        ...incentive('PENDING', 100, '2026-12-26'),
        id: `i${i}`,
      }));
      prisma.incentive.findMany
        .mockResolvedValueOnce(full)
        .mockResolvedValueOnce([incentive('PENDING', 1, '2026-12-20')]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(prisma.incentive.findMany.mock.calls[1][0]).toMatchObject({
        cursor: { id: 'i499' },
        skip: 1,
      });
      expect(res.items[0]).toMatchObject({
        payoutPaise: 50_001,
        dueOn: '2026-12-20',
      });
    });

    it('gives no due day once every live incentive is paid, keeping the payout (never "overdue")', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('PAID', 150_000, '2026-12-01'),
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: 150_000,
        dueOn: null,
        dueInDays: null,
      });
    });

    it('sums paid and unpaid parts but takes the due day of the unpaid part only', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('PAID', 100_000, '2026-12-01'),
        incentive('PENDING', 50_000, '2026-12-21'),
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: 150_000,
        dueOn: '2026-12-21',
        dueInDays: 5,
      });
    });

    it('takes the earliest due day across pending and approved parts, in either order', async () => {
      const pending = incentive('PENDING', 40_000, '2026-12-30');
      const approved = incentive('APPROVED', 60_000, '2026-12-14');
      for (const groups of [
        [pending, approved],
        [approved, pending],
      ]) {
        prisma.incentive.findMany.mockResolvedValue(groups);
        const res = await service.lineups(as('RECRUITER'), query, NOW);
        expect(res.items[0]).toMatchObject({
          payoutPaise: 100_000,
          dueOn: '2026-12-14',
          dueInDays: -2,
        });
      }
    });

    it('keeps the unpaid due day when a paid part follows it', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('APPROVED', 50_000, '2026-12-20'),
        incentive('PAID', 10_000, '2026-12-01'),
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: 60_000,
        dueOn: '2026-12-20',
      });
    });

    it('skips an incentive with no joining', async () => {
      prisma.incentive.findMany.mockResolvedValue([
        incentive('PENDING', 9_000, '2026-12-20', { joiningId: null }),
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0]).toMatchObject({ payoutPaise: null, dueOn: null });
    });

    it('gives no due day when the joining has no live incentive in the caller’s scope', async () => {
      prisma.incentive.findMany.mockResolvedValue([]);
      const res = await service.lineups(as('TL'), query, NOW);
      expect(res.items[0]).toMatchObject({
        payoutPaise: null,
        dueOn: null,
        dueInDays: null,
      });
    });

    it.each<Role>(['BOSS', 'MANAGER'])(
      'takes %s’s due day from the incentives of the payout shown (payoutIncentiveScope)',
      async (role) => {
        vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
        vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
        const res = await service.lineups(as(role), query, NOW);
        const args = prisma.incentive.findMany.mock.calls[0][0];
        expect(args.where.AND).toContainEqual(payoutIncentiveScope(as(role)));
        expect(res.items[0]).toMatchObject({
          dueOn: '2026-12-26',
          dueInDays: 10,
        });
      },
    );

    it.each<Role>(['RECRUITER', 'TL', 'BOSS', 'MANAGER'])(
      'reads the Replacement label for %s and sends it on the replaced joining only',
      async (role) => {
        vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
        vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
        const res = await service.lineups(as(role), query, NOW);
        expect(prisma.replacementCase.findMany).toHaveBeenCalledWith({
          where: {
            originalJoiningId: { in: [JOINING] },
            status: { not: 'CANCELLED' },
          },
          select: { originalJoiningId: true },
          take: 1,
        });
        expect(res.items.map((i) => i.replacement)).toEqual([true, false]);
      },
    );

    it.each<Role>(['RECRUITER', 'TL'])(
      'sends %s the Replacement label with no fee or money key',
      async (role) => {
        const res = await service.lineups(as(role), query, NOW);
        expect(res.items[0].replacement).toBe(true);
        for (const key of [
          'clientFeePaise',
          'vendorPayoutPaise',
          'billed',
          'billable',
        ])
          expect(key in res.items[0]).toBe(false);
      },
    );

    it.each<Role>(['BOSS', 'MANAGER'])(
      'reads the replacement terms of the page for a %s (T-2515)',
      async (role) => {
        vi.mocked(joiningAmountsOf).mockResolvedValue(new Map());
        vi.mocked(lineupFeeTotal).mockResolvedValue(total(0));
        prisma.submission.findMany.mockImplementation(
          async (args: { select: { joining: { select: object } } }) =>
            'replacementFor' in args.select.joining.select
              ? [
                  {
                    id: SUBMISSION,
                    requirement: {
                      approvalStatus: 'APPROVED',
                      replacementDays: 60,
                    },
                    joining: null,
                  },
                ]
              : [lineupRow()],
        );
        const res = await service.lineups(as(role), query, NOW);
        expect(res.items[0]).toMatchObject({
          replacementDays: 60,
          replacementFor: null,
        });
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'does not read them for a %s (T-2515)',
      async (role) => {
        const res = await service.lineups(as(role), query, NOW);
        expect(prisma.submission.findMany).toHaveBeenCalledTimes(1);
        expect(res.items[0]).not.toHaveProperty('replacementDays');
      },
    );

    it('gives no Replacement label when the case is cancelled (none read back)', async () => {
      prisma.replacementCase.findMany.mockResolvedValue([]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0].replacement).toBe(false);
    });

    it('dates a row by its latest outcome change (India day), else its move into the current stage', async () => {
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith({
        where: {
          OR: [
            {
              submissionId: SUBMISSION,
              toStage: 'JOINED',
              OR: [{ fromStage: null }, { fromStage: { not: 'JOINED' } }],
            },
            {
              submissionId: SUBMISSION_2,
              toStage: 'INTERVIEW_COMPLETED',
              OR: [
                { fromStage: null },
                { fromStage: { not: 'INTERVIEW_COMPLETED' } },
              ],
            },
          ],
        },
        distinct: ['submissionId'],
        orderBy: [
          { submissionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { submissionId: true, createdAt: true },
      });
      // The outcome change at 20:00 UTC on 12 Dec is 13 Dec in India.
      expect(res.items[0].lineupDate).toBe('2026-12-13');
      expect(res.items[1].lineupDate).toBe('2026-12-09');
    });

    it('prefers the outcome change over the stage move when both exist', async () => {
      prisma.submissionStageChange.findMany.mockResolvedValue([
        { submissionId: SUBMISSION, createdAt: MOVED_AT },
      ]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items[0].lineupDate).toBe('2026-12-13');
    });

    it('has no Date when neither an outcome change nor a stage move is recorded', async () => {
      prisma.submissionPostInterviewChange.findMany.mockResolvedValue([]);
      prisma.submissionStageChange.findMany.mockResolvedValue([]);
      const res = await service.lineups(as('RECRUITER'), query, NOW);
      expect(res.items.map((i) => i.lineupDate)).toEqual([null, null]);
      expect(res.items[0].postInterviewNote).toBeNull();
    });
  });

  describe('remark by reference', () => {
    it('lets the owner write it, under the write scope, trimmed by the DTO', async () => {
      await service.setReferenceRemark(as('RECRUITER'), SUBMISSION, {
        remark: 'Asked for a later DOJ',
      });
      expect(prisma.submission.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: SUBMISSION },
              submissionWriteScope(as('RECRUITER')),
              LIVE_SUBMISSION,
            ],
          },
        }),
      );
      expect(prisma.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: { referenceRemark: 'Asked for a later DOJ' },
      });
      // Only the staff column: the vendor's own remark is never touched (T-2480).
      const [[{ data }]] = prisma.submission.update.mock.calls as [
        [{ data: Record<string, unknown> }],
      ];
      expect(Object.keys(data)).toEqual(['referenceRemark']);
    });

    it('clears it with null', async () => {
      await service.setReferenceRemark(as('RECRUITER'), SUBMISSION, {
        remark: null,
      });
      expect(prisma.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: { referenceRemark: null },
      });
    });

    it.each<Role>(['RECRUITER', 'TL', 'MANAGER', 'BOSS'])(
      'refuses %s who can see the row but does not own it (403)',
      async (role) => {
        prisma.submission.findFirst.mockResolvedValue(visibleRow(OTHER));
        await expect(
          service.setReferenceRemark(as(role), SUBMISSION, { remark: 'x' }),
        ).rejects.toThrow(new ForbiddenException(NOT_REFERENCE_WRITER));
        expect(prisma.submission.update).not.toHaveBeenCalled();
      },
    );

    it('answers 404 for a row out of scope', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      await expect(
        service.setReferenceRemark(as('RECRUITER'), SUBMISSION, {
          remark: 'x',
        }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.submission.update).not.toHaveBeenCalled();
    });

    it('refuses more than 500 characters at the boundary (400)', async () => {
      const dto = plainToInstance(SetLineupRemarkDto, {
        remark: 'a'.repeat(501),
      });
      expect((await validate(dto)).length).toBe(1);
    });
  });

  describe('remark by manager', () => {
    it.each<Role>(['BOSS', 'MANAGER'])(
      'lets %s write it on a row in their write scope',
      async (role) => {
        await service.setManagerRemark(as(role), SUBMISSION, {
          remark: 'Billed in January',
        });
        expect(prisma.submission.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                { id: SUBMISSION },
                submissionWriteScope(as(role)),
                LIVE_SUBMISSION,
              ],
            },
          }),
        );
        expect(prisma.submission.update).toHaveBeenCalledWith({
          where: { id: SUBMISSION },
          data: { managerRemark: 'Billed in January' },
        });
      },
    );

    it.each<Role>(['RECRUITER', 'TL'])(
      'refuses %s (403) before any read',
      async (role) => {
        await expect(
          service.setManagerRemark(as(role), SUBMISSION, { remark: 'x' }),
        ).rejects.toThrow(new ForbiddenException(NOT_MANAGER_REMARK_WRITER));
        expect(prisma.submission.findFirst).not.toHaveBeenCalled();
        expect(prisma.submission.update).not.toHaveBeenCalled();
      },
    );

    it('answers 404 for a Manager outside the client', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      await expect(
        service.setManagerRemark(as('MANAGER'), SUBMISSION, { remark: 'x' }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.submission.update).not.toHaveBeenCalled();
    });
  });
});
