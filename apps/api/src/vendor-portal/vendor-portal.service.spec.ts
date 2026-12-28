import { matchesRow } from '../common/vendor-scope-spec.js';
import { LATEST_ROUND } from '../common/interview-outcome.js';
import { seatLines } from '../common/seat-invoice-line.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  FIELD_GONE,
  missingRequiredSentence,
} from '../custom-fields/custom-fields.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_SUBMITTED,
  type SubmissionsService,
} from '../submissions/submissions.service.js';
import { LINEUP_LABEL_WHERE, LINEUP_ROW } from '../submissions/lineups.js';
import {
  lineupStates,
  matches,
  type LineupState,
} from '../submissions/lineup-states-spec.js';
import type { Prisma } from '../generated/prisma/client.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListVendorLineupsQuery } from './dto/list-vendor-lineups.query.js';
import { vendorSubmitNote } from '../submissions/post-interview-status.js';
import type { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import type { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import type { SubmitToRequirementDto } from './dto/submit-to-requirement.dto.js';
import {
  EARNINGS_LINE,
  EARNINGS_SELECT,
} from '../vendor-payouts/payout-earnings-read.js';
import {
  ALREADY_IN_DATABASE,
  REQUIREMENT_UNAVAILABLE,
  SUBMISSIONS_UNAVAILABLE,
  VendorPortalService,
  lineupJoiningDate,
  vendorJoiningDate,
  vendorLineupsWhere,
} from './vendor-portal.service.js';
import {
  CLIENT_FIELDS_MISSING,
  POST_INTERVIEW_STATUSES,
  POST_INTERVIEW_STATUS_LABEL,
  REJECTION_VENDOR_STATUSES,
  STAGE_LABEL,
  VENDOR_CANDIDATE_STATUS_LABEL,
  lineupOutcomeLabel,
  vendorCandidateStatus,
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_REQUIRED,
  VENDOR_NOT_APPROVED_MESSAGE,
  VENDOR_VERIFICATION_STEPS,
} from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { candidateCreditScope, peopleScope } from '../common/data-scope.js';
import { vendorOnboardingState } from '../vendor-onboarding/vendor-onboarding.sql.js';
import { notifyVendorOnboarding } from '../vendors/vendor-onboarding-notices.js';
import { vendorCaps } from '../vendors/vendor-caps.js';
import type { PortalVerificationResponse } from '../vendors/dto/vendor-verification.response.js';
import { submissionCheck } from './submit-for-approval.js';

// The checks behind the onboarding screens have their own specs; here they are markers.
vi.mock('./submit-for-approval.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./submit-for-approval.js')>()),
  submissionCheck: vi.fn(),
}));
vi.mock(
  '../vendor-onboarding/vendor-onboarding.sql.js',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../vendor-onboarding/vendor-onboarding.sql.js')
    >()),
    vendorOnboardingState: vi.fn(),
  }),
);
vi.mock('../vendors/vendor-onboarding-notices.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../vendors/vendor-onboarding-notices.js')
  >()),
  notifyVendorOnboarding: vi.fn(),
}));
vi.mock('../vendors/vendor-caps.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../vendors/vendor-caps.js')>()),
  vendorCaps: vi.fn(),
}));

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  agencyName: 'Kumar Staffing',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: 'manager-1',
  verificationStatus: 'APPROVED',
  userId: 'login-1',
  isMain: true,
};

const row = {
  id: 'cand-1',
  name: 'Deepa',
  phone: '9876543210',
  email: null,
  currentLocation: 'Pune',
  experienceMonths: 30,
  currentCtcPaise: 24_000_000,
  expectedCtcPaise: null,
  noticePeriodDays: 15,
  education: null,
  sector: null,
  currentCompany: null,
  customFields: {},
  latestCall: { outcome: null },
  resumeFileName: null,
  resumeMimeType: null,
  resumeSizeBytes: null,
  resumeUploadedAt: null,
  vendorRemark: 'Round 1 on Monday',
  submissions: [
    {
      stage: 'SCREENING' as const,
      requirement: {
        id: 'req-1',
        title: 'Cook',
        code: 12,
        showClientName: true,
        client: { name: 'Deepa Textiles' },
      },
    },
  ],
  createdAt: new Date('2026-10-10T12:30:00.000Z'),
};

const dto = {
  name: 'Deepa',
  phone: '9876543210',
  currentLocation: 'Pune',
  experienceMonths: 30,
  currentCtcPaise: 24_000_000,
  noticePeriodDays: 15,
  consent: true,
} as SubmitCandidateDto;

describe('VendorPortalService', () => {
  const candidate = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  };
  // The agency's required-at-submission fields and the candidate row lock (T-2406).
  const customField = { findMany: vi.fn() };
  const queryRaw = vi.fn();
  const user = { findFirst: vi.fn() };
  // The payout summaries of a page (T-2375): none unless a test gives some.
  const vendorPayout = { findMany: vi.fn() };
  // `findMany` is the read of which jobs the vendor may see (T-2396): every job, unless a test says otherwise.
  const requirement = { findFirst: vi.fn(), findMany: vi.fn() };
  // The list runs an array of queries, `submit` an interactive transaction over `tx`.
  // The vendor is approved unless a test says so (T-846, D-295).
  const vendorRow = { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() };
  const agreementTerm = { findFirst: vi.fn() };
  const agreementAcceptance = { findFirst: vi.fn() };
  // The log of a submit that linked an existing candidate (T-2483).
  const vendorCandidateLink = { create: vi.fn() };
  const customValueChange = { create: vi.fn() };
  const tx = {
    vendorCandidateLink,
    candidateCustomValueChange: customValueChange,
    requirement,
    candidate,
    customField,
    $queryRaw: queryRaw,
    user,
    vendor: vendorRow,
    vendorAgreementTerm: agreementTerm,
    vendorAgreementAcceptance: agreementAcceptance,
  };
  // The vendor's Lineups (T-2471): its submissions and its agreement versions.
  const lineupSubmission = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  };
  const commercialAgreement = { findMany: vi.fn() };
  // The Replacement label of a Lineups row (T-2496): no case unless a test gives one.
  const replacementCase = { findMany: vi.fn() };
  // The joinings whose payout waits for the client's invoice (T-2561): none unless a test gives some.
  const joining = { findMany: vi.fn() };
  // The Date of a Lineups row (T-2496): the latest outcome change, else the latest move into the stage.
  const submissionPostInterviewChange = { findMany: vi.fn() };
  const submissionStageChange = { findMany: vi.fn() };
  // No agency has renamed a stage here, so every stage prints its default name (T-836a).
  const pipelineStageRule = { findMany: vi.fn().mockResolvedValue([]) };
  const prisma = {
    candidate,
    customField,
    submission: lineupSubmission,
    vendorCommercialAgreement: commercialAgreement,
    replacementCase,
    joining,
    submissionPostInterviewChange,
    submissionStageChange,
    vendorPayout,
    requirement,
    user,
    vendor: vendorRow,
    pipelineStageRule,
    vendorAgreementTerm: agreementTerm,
    vendorAgreementAcceptance: agreementAcceptance,
    $transaction: vi.fn((work: unknown) =>
      typeof work === 'function'
        ? (work as (client: unknown) => Promise<unknown>)(tx)
        : Promise.all(work as unknown[]),
    ),
  } as unknown as PrismaService;
  const create = vi.fn();
  const storeResume = vi.fn();
  // The duplicate link check (T-2478): no match unless a test says otherwise.
  const linkableDuplicate = vi.fn();
  const candidates = {
    create,
    storeResume,
    linkableDuplicate,
  } as unknown as CandidatesService;
  const createScreened = vi.fn();
  const submissions = {
    createScreened,
  } as unknown as SubmissionsService;
  // The visibility rule has its own spec (`visible-to.spec.ts`): here the guard is a marker.
  const visibility = {
    visibleWhere: vi.fn().mockResolvedValue({ AND: ['visible'] }),
  } as unknown as VendorVisibilityService;
  let service: VendorPortalService;

  beforeEach(() => {
    vi.clearAllMocks();
    // Unused `mockResolvedValueOnce` values would leak into the next test.
    for (const fn of [
      candidate.findFirst,
      requirement.findFirst,
      user.findFirst,
      createScreened,
    ])
      fn.mockReset();
    user.findFirst.mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: vendor.ownerId,
      role: 'MANAGER',
    });
    agreementTerm.findFirst.mockReset();
    agreementTerm.findFirst.mockResolvedValue(null);
    agreementAcceptance.findFirst.mockReset();
    agreementAcceptance.findFirst.mockResolvedValue({ version: 1 });
    vendorRow.findUnique.mockReset();
    vendorRow.findUnique.mockResolvedValue({ verificationStatus: 'APPROVED' });
    linkableDuplicate.mockReset();
    linkableDuplicate.mockResolvedValue(null);
    vendorPayout.findMany.mockReset();
    vendorPayout.findMany.mockResolvedValue([]);
    joining.findMany.mockReset();
    joining.findMany.mockResolvedValue([]);
    // The vendor form asks no question of the agency's own unless a test gives some.
    customField.findMany.mockReset();
    customField.findMany.mockResolvedValue([]);
    submissionStageChange.findMany.mockReset();
    submissionStageChange.findMany.mockResolvedValue([]);
    requirement.findMany.mockReset();
    requirement.findMany.mockImplementation(
      (args: { where: { AND: [{ id: { in: string[] } }, unknown] } }) =>
        Promise.resolve(args.where.AND[0].id.in.map((id) => ({ id }))),
    );
    service = new VendorPortalService(
      prisma,
      candidates,
      submissions,
      visibility,
    );
  });

  /** The reads of the required-at-submission fields a submit checks, not those of the answer sent back (T-2561). */
  const requiredFieldReads = () =>
    customField.findMany.mock.calls.filter((args) => {
      const { where } = args[0] as {
        where: {
          requiredAtSubmission?: boolean;
          askOnApplicationForms?: boolean;
        };
      };
      return (
        where.requiredAtSubmission && where.askOnApplicationForms === undefined
      );
    });

  const query = (extra: Partial<ListVendorSubmissionsQuery> = {}) =>
    Object.assign(
      { page: 1, pageSize: 20 },
      extra,
    ) as ListVendorSubmissionsQuery;

  it('lists only this vendor’s non-archived candidates, with the page and the count on one filter', async () => {
    candidate.findMany.mockResolvedValue([row]);
    candidate.count.mockResolvedValue(1);
    const page = await service.list(vendor, query());
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    const args = candidate.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [{ vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(candidate.count).toHaveBeenCalledWith({ where: args.where });
  });

  describe('counts and payout summary (T-2375, D-22375)', () => {
    const seat: VendorSession = { ...vendor, userId: 'seat-9', isMain: false };
    const payoutRow = (
      candidateId: string,
      extra: Partial<{
        status: 'DUE' | 'PAID' | 'CANCELLED';
        heldAt: Date | null;
        dueOn: Date;
        paidOn: Date | null;
        needsClientPaid: boolean;
        paidPaise: number;
      }> = {},
      // What the client paid on the placement's invoice of ₹2,000, and when; null = not invoiced yet.
      receipt: { paise: number; receivedOn: string } | null = null,
    ) => ({
      id: `payout-${candidateId}`,
      status: 'DUE' as const,
      heldAt: null,
      kind: 'FLAT' as const,
      basisPoints: null,
      amountPaise: 100_000,
      adjustmentPaise: 0,
      paidPaise: 0,
      dueOn: new Date('2026-12-03T00:00:00.000Z'),
      seatEligibleOn: null,
      replacementEndsOn: null as Date | null,
      needsClientPaid: true,
      paidOn: null,
      events: [],
      liabilities: [],
      ...extra,
      joining: {
        invoiceLines: receipt
          ? [
              {
                invoice: {
                  totalPaise: 200_000,
                  offsetPaise: 0,
                  payments:
                    receipt.paise > 0
                      ? [
                          {
                            receivedOn: new Date(
                              `${receipt.receivedOn}T00:00:00.000Z`,
                            ),
                            amountPaise: receipt.paise,
                            tdsPaise: 0,
                          },
                        ]
                      : [],
                },
              },
            ]
          : [],
        submission: { candidateId, invoiceLines: [] },
      },
    });
    // 19:00 UTC on 9 Dec is 10 Dec in India: a UTC day would read the due day wrong.
    const NOW = new Date('2026-12-09T19:00:00.000Z');

    it('counts over the login’s scope only: the rows’ two scope filters, never the search', async () => {
      candidate.findMany.mockResolvedValue([row]);
      candidate.count.mockResolvedValueOnce(1).mockResolvedValueOnce(12);
      lineupSubmission.count
        .mockReset()
        .mockResolvedValueOnce(4)
        .mockResolvedValueOnce(3);
      const page = await service.list(vendor, query({ q: 'Deepa' }));
      expect(page.total).toBe(1);
      expect(page.counts).toEqual({ total: 12, selected: 4, joined: 3 });
      const rowsWhere = candidate.findMany.mock.calls[0][0].where;
      const scope = [{ vendorId: vendor.id }, { archivedAt: null }];
      // The rows carry the scope plus the search; the counts the same scope and no search.
      expect(rowsWhere.AND.slice(0, 2)).toEqual(scope);
      expect(rowsWhere.AND).toHaveLength(3);
      expect(candidate.count.mock.calls.map((call) => call[0])).toEqual([
        { where: rowsWhere },
        { where: { AND: scope } },
      ]);
      // Selected and Joined are the Lineups rows their cards open, by the same `where` (T-2508).
      expect(lineupSubmission.count.mock.calls.map((call) => call[0])).toEqual([
        { where: vendorLineupsWhere(vendor, { stage: 'SELECTED_OR_JOINED' }) },
        { where: vendorLineupsWhere(vendor, { stage: 'JOINED' }) },
      ]);
    });

    it('counts a recruiter seat’s own candidates only', async () => {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      lineupSubmission.count.mockReset().mockResolvedValue(0);
      const page = await service.list(seat, query());
      expect(page.counts).toEqual({ total: 0, selected: 0, joined: 0 });
      const own = { vendorId: vendor.id, submittedByVendorUserId: 'seat-9' };
      for (const [args] of candidate.count.mock.calls) {
        expect(args.where.AND[0]).toEqual(own);
        expect(args.where.AND[1]).toEqual({ archivedAt: null });
      }
      for (const [args] of lineupSubmission.count.mock.calls) {
        expect(JSON.stringify(args.where)).toContain(JSON.stringify(own));
      }
      expect(candidate.findMany.mock.calls[0][0].where.AND[0]).toEqual(own);
    });

    it('reads only live submissions for the row’s status, so an archived job is left out as on Lineups (T-2508)', async () => {
      candidate.findMany.mockResolvedValue([]);
      await service.list(vendor, query());
      expect(
        candidate.findMany.mock.calls[0][0].select.submissions.where,
      ).toEqual(LIVE_SUBMISSION);
    });

    it('gives the main login each candidate’s payout, read under the vendor’s own payout scope', async () => {
      candidate.findMany.mockResolvedValue([row, { ...row, id: 'cand-2' }]);
      candidate.count.mockResolvedValue(2);
      vendorPayout.findMany.mockResolvedValue([
        payoutRow('cand-1', {
          status: 'PAID',
          paidOn: new Date('2026-12-05T00:00:00.000Z'),
        }),
      ]);
      const { items } = await service.list(vendor, query());
      expect(items[0].payout).toEqual({
        status: 'PAID',
        onHold: false,
        dueOn: '2026-12-03',
        paidOn: '2026-12-05',
        eligible: false,
        waitsFor: null,
      });
      expect(items[1].payout).toBeNull();
      const args = vendorPayout.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        AND: [
          { vendorId: vendor.id },
          {
            joining: {
              submission: { candidateId: { in: ['cand-1', 'cand-2'] } },
            },
          },
        ],
      });
      expect(args.take).toBe(500);
      // Read: what the Payouts page's buckets read (T-2396) plus the paid day and the candidate. No client, job or staff.
      expect(args.select).toEqual({
        ...EARNINGS_SELECT,
        paidOn: true,
        joining: {
          select: {
            invoiceLines: EARNINGS_LINE,
            submission: {
              select: { candidateId: true, invoiceLines: EARNINGS_LINE },
            },
            ...seatLines(EARNINGS_LINE),
          },
        },
      });
      expect(JSON.stringify(args.select)).not.toMatch(
        /"(name|client|requirement|candidate|createdBy|approvedBy)"/,
      );
      // Sent: only the state, the two days and the flag. No amount, rate or invoice.
      expect(Object.keys(items[0].payout ?? {}).sort()).toEqual([
        'dueOn',
        'eligible',
        'onHold',
        'paidOn',
        'status',
        'waitsFor',
      ]);
    });

    describe('eligible follows the Payouts page’s Due and Expected (T-2396)', () => {
      const eligibleOf = async (
        payout: ReturnType<typeof payoutRow>,
        now = NOW,
      ) => {
        candidate.findMany.mockResolvedValue([row]);
        candidate.count.mockResolvedValue(1);
        vendorPayout.findMany.mockResolvedValue([payout]);
        const { items } = await service.list(vendor, query(), now);
        return items[0].payout?.eligible;
      };

      it('is false while the client has not paid, even past the payout’s own due day (Expected on the Payouts page)', async () => {
        expect(await eligibleOf(payoutRow('cand-1'))).toBe(false);
        expect(
          await eligibleOf(
            payoutRow('cand-1', {}, { paise: 0, receivedOn: '2026-12-01' }),
          ),
        ).toBe(false);
      });

      it('is true once the client paid, in part or in full', async () => {
        for (const paise of [100_000, 200_000]) {
          expect(
            await eligibleOf(
              payoutRow('cand-1', {}, { paise, receivedOn: '2026-12-01' }),
            ),
          ).toBe(true);
        }
      });

      it('is false inside the replacement period and says so, though the client paid (T-2508)', async () => {
        const paid = { paise: 200_000, receivedOn: '2026-12-01' };
        const inside = {
          ...payoutRow('cand-1', {}, paid),
          replacementEndsOn: new Date('2026-12-10T00:00:00.000Z'),
        };
        expect(await eligibleOf(inside)).toBe(false);
        const { items } = await service.list(vendor, query(), NOW);
        expect(items[0].payout?.waitsFor).toBe('REPLACEMENT_PERIOD');
        expect(
          await eligibleOf(inside, new Date('2026-12-10T19:00:00.000Z')),
        ).toBe(true);
      });

      it('is true for a payout that does not wait for the client and is not invoiced', async () => {
        expect(
          await eligibleOf(payoutRow('cand-1', { needsClientPaid: false })),
        ).toBe(true);
      });

      it('is false on hold, paid and cancelled, whatever the client paid', async () => {
        const paid = { paise: 200_000, receivedOn: '2026-12-01' };
        for (const extra of [
          { heldAt: new Date('2026-12-02T10:00:00.000Z') },
          { status: 'PAID' as const, paidPaise: 100_000 },
          { status: 'CANCELLED' as const },
        ]) {
          expect(await eligibleOf(payoutRow('cand-1', extra, paid))).toBe(
            false,
          );
        }
      });

      it('reads the invoice of the submission when the joining has none', async () => {
        const payout = payoutRow('cand-1');
        payout.joining.submission.invoiceLines = payoutRow(
          'cand-1',
          {},
          { paise: 200_000, receivedOn: '2026-12-01' },
        ).joining.invoiceLines as never[];
        expect(await eligibleOf(payout)).toBe(true);
      });
    });

    it('marks a held DUE payout on hold, and never a held one that is not DUE', async () => {
      candidate.findMany.mockResolvedValue([row, { ...row, id: 'cand-2' }]);
      candidate.count.mockResolvedValue(2);
      vendorPayout.findMany.mockResolvedValue([
        payoutRow('cand-1', { heldAt: new Date('2026-11-20T10:00:00.000Z') }),
        payoutRow('cand-2', {
          status: 'CANCELLED',
          heldAt: new Date('2026-11-20T10:00:00.000Z'),
        }),
      ]);
      const { items } = await service.list(vendor, query());
      expect(items[0].payout).toMatchObject({ status: 'DUE', onHold: true });
      expect(items[1].payout).toMatchObject({
        status: 'CANCELLED',
        onHold: false,
      });
    });

    it('reads at most 500 payouts, newest first, and a candidate past that cap shows no payout', async () => {
      candidate.findMany.mockResolvedValue([row, { ...row, id: 'cand-2' }]);
      candidate.count.mockResolvedValue(2);
      // The query returns only what fits under the cap; cand-2's older payout was cut off.
      vendorPayout.findMany.mockResolvedValue([payoutRow('cand-1')]);
      const { items } = await service.list(vendor, query());
      const args = vendorPayout.findMany.mock.calls[0][0];
      expect(args.take).toBe(500);
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(items[0].payout).not.toBeNull();
      expect(items[1].payout).toBeNull();
    });

    it('prefers the live payout over a newer or older cancelled one, and the newest of two cancelled', async () => {
      candidate.findMany.mockResolvedValue([
        row,
        { ...row, id: 'cand-2' },
        { ...row, id: 'cand-3' },
      ]);
      candidate.count.mockResolvedValue(3);
      // Newest first, as the query orders them.
      vendorPayout.findMany.mockResolvedValue([
        payoutRow('cand-1', { status: 'CANCELLED' }),
        payoutRow('cand-1', { status: 'DUE' }),
        payoutRow('cand-2', { status: 'PAID' }),
        payoutRow('cand-2', { status: 'CANCELLED' }),
        payoutRow('cand-3', {
          status: 'CANCELLED',
          dueOn: new Date('2026-12-09T00:00:00.000Z'),
        }),
        payoutRow('cand-3', { status: 'CANCELLED' }),
      ]);
      const { items } = await service.list(vendor, query());
      expect(items.map((item) => item.payout?.status)).toEqual([
        'DUE',
        'PAID',
        'CANCELLED',
      ]);
      expect(items[2].payout?.dueOn).toBe('2026-12-09');
    });

    it('gives a recruiter seat no payout and reads none', async () => {
      candidate.findMany.mockResolvedValue([row]);
      candidate.count.mockResolvedValue(1);
      vendorPayout.findMany.mockResolvedValue([payoutRow('cand-1')]);
      const { items } = await service.list(seat, query());
      expect(items[0].payout).toBeNull();
      expect(vendorPayout.findMany).not.toHaveBeenCalled();
    });

    it('reads no payout for an empty page', async () => {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      const page = await service.list(vendor, query({ page: 9 }));
      expect(page.items).toEqual([]);
      expect(vendorPayout.findMany).not.toHaveBeenCalled();
    });
  });

  describe('the job and client of a submission (T-2396)', () => {
    const seat: VendorSession = { ...vendor, userId: 'seat-9', isMain: false };
    const confidential = {
      ...row,
      submissions: [
        {
          stage: 'SCREENING' as const,
          requirement: {
            id: 'req-2',
            title: 'Driver',
            code: 7,
            showClientName: false,
            client: { name: 'Deepa Secret Mills' },
          },
        },
      ],
    };

    it('gives the job title, code and client name when the requirement shows its client', async () => {
      candidate.findMany.mockResolvedValue([row]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0].job).toEqual({
        title: 'Cook',
        code: 12,
        clientName: 'Deepa Textiles',
      });
    });

    it.each([
      ['the main login', vendor],
      ['a recruiter seat', seat],
    ])(
      'never sends the client of a confidential requirement to %s, in the list or after a write',
      async (_who, login) => {
        candidate.findMany.mockResolvedValue([confidential]);
        candidate.count.mockResolvedValue(1);
        candidate.findFirst.mockResolvedValue(confidential);
        const { items } = await service.list(login, query());
        expect(items[0].job).toEqual({
          title: 'Driver',
          code: 7,
          clientName: null,
        });
        expect(JSON.stringify(items)).not.toContain('Deepa Secret Mills');
        // `findOwn`, the re-read behind every write's response.
        storeResume.mockResolvedValue({});
        create.mockResolvedValue({ id: 'cand-1' });
        const saved = await service.submit(login, dto);
        expect(saved.job?.clientName).toBeNull();
        expect(JSON.stringify(saved)).not.toContain('Deepa Secret Mills');
        expect(saved).not.toHaveProperty('submissions');
      },
    );

    it('has no job while the candidate is in no pipeline, and asks for no job', async () => {
      candidate.findMany.mockResolvedValue([{ ...row, submissions: [] }]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0]).toMatchObject({ stage: null, job: null });
      expect(requirement.findMany).not.toHaveBeenCalled();
    });

    describe('only a job the vendor may see in its own job list (the job list’s `visibleWhere`)', () => {
      it.each([
        ['the main login', vendor],
        ['a recruiter seat', seat],
      ])(
        'gives %s no job for a candidate staff placed on a requirement not shared with the vendor, in the list and after a write',
        async (_who, login) => {
          candidate.findMany.mockResolvedValue([row]);
          candidate.count.mockResolvedValue(1);
          candidate.findFirst.mockResolvedValue(row);
          // The job list's rule matches none of the asked ids.
          requirement.findMany.mockResolvedValue([]);
          const { items } = await service.list(login, query());
          expect(items[0].job).toBeNull();
          // The stage is the candidate's own progress and stays.
          expect(items[0].stage).toBe('SCREENING');
          expect(JSON.stringify(items)).not.toMatch(
            /Cook|Deepa Textiles|req-1/,
          );
          create.mockResolvedValue({ id: 'cand-1' });
          const saved = await service.submit(login, dto);
          expect(saved.job).toBeNull();
          expect(JSON.stringify(saved)).not.toMatch(
            /Cook|Deepa Textiles|req-1/,
          );
        },
      );

      it('asks once per page, for the page’s job ids under the vendor’s visibility rule, and selects only the id', async () => {
        candidate.findMany.mockResolvedValue([
          row,
          { ...confidential, id: 'cand-2' },
          { ...row, id: 'cand-3' },
          { ...row, id: 'cand-4', submissions: [] },
        ]);
        candidate.count.mockResolvedValue(4);
        await service.list(vendor, query());
        expect(visibility.visibleWhere).toHaveBeenCalledWith(vendor);
        expect(requirement.findMany).toHaveBeenCalledTimes(1);
        expect(requirement.findMany).toHaveBeenCalledWith({
          where: {
            AND: [{ id: { in: ['req-1', 'req-2'] } }, { AND: ['visible'] }],
          },
          select: { id: true },
          take: 2,
        });
      });

      it('decides each row on its own: the shared job shows, the other is null', async () => {
        candidate.findMany.mockResolvedValue([
          row,
          { ...confidential, id: 'cand-2' },
        ]);
        candidate.count.mockResolvedValue(2);
        requirement.findMany.mockResolvedValue([{ id: 'req-2' }]);
        const { items } = await service.list(vendor, query());
        expect(items[0].job).toBeNull();
        // Shared and confidential: the job shows, its client does not.
        expect(items[1].job).toEqual({
          title: 'Driver',
          code: 7,
          clientName: null,
        });
      });

      it('never sends the requirement’s id', async () => {
        candidate.findMany.mockResolvedValue([row]);
        candidate.count.mockResolvedValue(1);
        const { items } = await service.list(vendor, query());
        expect(Object.keys(items[0].job ?? {}).sort()).toEqual([
          'clientName',
          'code',
          'title',
        ]);
      });
    });

    it('reads the job only through the vendor’s own candidate: another vendor’s submission is a 404', async () => {
      candidate.findFirst.mockResolvedValue(null);
      await expect(
        service.statusHistory(vendor, 'cand-other', query()),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.uploadResume(seat, 'cand-other', undefined),
      ).rejects.toThrow(
        new NotFoundException('This submission was not found.'),
      );
      // The seat's scope is its own candidates of the vendor; the main login's the vendor's.
      expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: 'cand-other' },
          { vendorId: vendor.id },
          { archivedAt: null },
        ],
      });
      expect(candidate.findFirst.mock.calls[1][0].where).toEqual({
        AND: [
          { id: 'cand-other' },
          { vendorId: vendor.id, submittedByVendorUserId: 'seat-9' },
          { archivedAt: null },
        ],
      });
    });
  });

  it('selects no owner or vendor data, and of the job only its title, code and client name', async () => {
    candidate.findMany.mockResolvedValue([]);
    candidate.count.mockResolvedValue(0);
    await service.list(vendor, query());
    const select = candidate.findMany.mock.calls[0][0].select;
    expect(Object.keys(select).sort()).toEqual(
      [
        'createdAt',
        'currentCompany',
        'currentCtcPaise',
        'currentLocation',
        'customFields',
        'education',
        'email',
        'expectedCtcPaise',
        'experienceMonths',
        'id',
        'latestCall',
        'name',
        'noticePeriodDays',
        'phone',
        'resumeFileName',
        'resumeMimeType',
        'resumeSizeBytes',
        'resumeUploadedAt',
        'sector',
        'submissions',
        'vendorRemark',
      ].sort(),
    );
    // The status alone (T-2561): never the caller, the picker, the note or the time.
    expect(select.latestCall).toEqual({ select: { outcome: true } });
    // Only the stage and the job of the latest live submission are read (T-2396).
    expect(select.submissions).toEqual({
      where: LIVE_SUBMISSION,
      select: {
        stage: true,
        status: true,
        // The call status alone (T-2528): not who called or picked, when, the note or the log.
        callStatus: true,
        rejectionReason: {
          select: { vendorFeedback: true, vendorStatus: true },
        },
        // Only the joining day (T-2468) and its id (T-2561): no EMP ID, last working day or amount.
        joining: { select: { id: true, joiningDate: true } },
        requirement: {
          select: {
            id: true,
            title: true,
            code: true,
            showClientName: true,
            client: { select: { name: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 1,
    });
  });

  describe('DOJ column (T-2468)', () => {
    const joining = (joiningDate: string) => ({
      joiningDate: new Date(`${joiningDate}T00:00:00.000Z`),
    });
    const withLatest = (id: string, stage: string, j: unknown) => ({
      ...row,
      id,
      submissions: [{ ...row.submissions[0], stage, joining: j }],
    });

    it('is null before Joined, even when a Selected candidate has a planned day, and the day once Joined', async () => {
      candidate.findMany.mockResolvedValue([
        withLatest('cand-sel', 'SELECTED', joining('2026-12-01')),
        withLatest('cand-joined', 'JOINED', joining('2026-12-31')),
        withLatest('cand-screen', 'SCREENING', null),
        { ...row, id: 'cand-none', submissions: [] },
      ]);
      candidate.count.mockResolvedValue(4);
      const { items } = await service.list(vendor, query());
      expect(items.map((i) => [i.id, i.joiningDate])).toEqual([
        ['cand-sel', null],
        ['cand-joined', '2026-12-31'],
        ['cand-screen', null],
        ['cand-none', null],
      ]);
      // Only the day: never the EMP ID, last working day or payout amount.
      expect(items[1]).not.toHaveProperty('employeeCode');
      expect(items[1]).not.toHaveProperty('lastWorkingDay');
      expect(items[1]).not.toHaveProperty('amountPaise');
    });

    it('is null for a Joined submission without a joining, and after a drop', async () => {
      candidate.findMany.mockResolvedValue([
        withLatest('cand-a', 'JOINED', null),
        withLatest('cand-c', 'DROPPED', joining('2026-12-01')),
      ]);
      candidate.count.mockResolvedValue(2);
      const { items } = await service.list(vendor, query());
      expect(items.map((i) => i.joiningDate)).toEqual([null, null]);
    });

    it('keeps the date on the India day of a month end (no UTC shift)', () => {
      expect(
        vendorJoiningDate({
          stage: 'JOINED',
          joining: joining('2027-01-31'),
        }),
      ).toBe('2027-01-31');
      expect(vendorJoiningDate(undefined)).toBeNull();
    });

    it('reads only the signed-in vendor’s candidates, so another vendor’s joining never shows', async () => {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      await service.list(vendor, query());
      expect(candidate.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ vendorId: vendor.id }, { archivedAt: null }],
      });
    });
  });

  describe('call status (T-2528, D-22523 line 6)', () => {
    const called = (id: string, callStatus: unknown) => ({
      ...row,
      id,
      submissions: [{ ...row.submissions[0], callStatus }],
    });
    const listed = async (rows: unknown[], who: VendorSession = vendor) => {
      candidate.findMany.mockResolvedValue(rows);
      candidate.count.mockResolvedValue(rows.length);
      return (await service.list(who, query())).items;
    };

    it.each([
      'NOT_CONNECTED',
      'CONTACTED',
      'INTERESTED',
      'NOT_INTERESTED',
    ] as const)('sends %s as staff logged it', async (callStatus) => {
      const [item] = await listed([called('cand-1', callStatus)]);
      expect(item.callStatus).toBe(callStatus);
    });

    it('is null while nobody called, for a candidate in no pipeline, and for a contact outcome that is no call status', async () => {
      const items = await listed([
        called('cand-1', null),
        { ...row, id: 'cand-2', submissions: [] },
        called('cand-3', 'DO_NOT_CONTACT'),
        { ...row, id: 'cand-4', submissions: [], latestCall: null },
        {
          ...row,
          id: 'cand-5',
          submissions: [],
          latestCall: { outcome: 'DO_NOT_CONTACT' },
        },
      ]);
      expect(items.map((i) => i.callStatus)).toEqual([
        null,
        null,
        null,
        null,
        null,
      ]);
    });

    it.each([
      'NOT_CONNECTED',
      'CONTACTED',
      'INTERESTED',
      'NOT_INTERESTED',
    ] as const)(
      'with no live job sends the candidate’s latest call, %s (T-2561)',
      async (outcome) => {
        const [item] = await listed([
          { ...row, submissions: [], latestCall: { outcome } },
        ]);
        expect(item).toMatchObject({ stage: null, callStatus: outcome });
        expect(item).not.toHaveProperty('latestCall');
      },
    );

    it('with a live job keeps the job’s status, even while nobody called on it (T-2561)', async () => {
      const latestCall = { outcome: 'NOT_INTERESTED' };
      const items = await listed([
        { ...called('cand-1', 'CONTACTED'), latestCall },
        { ...called('cand-2', null), latestCall },
      ]);
      expect(items.map((i) => i.callStatus)).toEqual(['CONTACTED', null]);
    });

    it('sends no staff name, time, note or call log, even when the row read carries them', async () => {
      const [item] = await listed([
        {
          ...row,
          submissions: [
            {
              ...row.submissions[0],
              callStatus: 'CONTACTED',
              callStatusAt: new Date('2026-12-15T06:00:00Z'),
              callStatusBy: { id: 'u-1', name: 'Deepa Caller' },
              pickedBy: { id: 'u-2', name: 'Deepa Picker' },
              callChanges: [{ note: 'Try after 6pm' }],
            },
          ],
        },
      ]);
      expect(item.callStatus).toBe('CONTACTED');
      expect(JSON.stringify(item)).not.toMatch(
        /Deepa Caller|Deepa Picker|after 6pm|callStatusAt|callStatusBy|picked|callChanges/,
      );
    });

    it.each([
      ['the main login', vendor, [{ vendorId: vendor.id }]],
      [
        'a recruiter seat',
        { ...vendor, userId: 'seat-9', isMain: false },
        [{ vendorId: vendor.id, submittedByVendorUserId: 'seat-9' }],
      ],
    ])('reads only the candidates of %s', async (_who, login, scope) => {
      expect(await listed([], login)).toEqual([]);
      expect(candidate.findMany.mock.calls[0][0].where).toEqual({
        AND: [...scope, { archivedAt: null }],
      });
    });
  });

  describe('candidate details and the payout that waits (T-2561, D-22561)', () => {
    const PRODUCT = {
      id: 'f-product',
      label: 'Product',
      type: 'SELECT',
      options: ['Home loans', 'Cards'],
    };
    const SHIFT = { id: 'f-shift', label: 'Shift', type: 'TEXT', options: [] };
    const seat: VendorSession = { ...vendor, userId: 'seat-9', isMain: false };
    const filled = {
      ...row,
      education: 'B.Com',
      sector: 'Banking',
      currentCompany: 'Deepa Foods',
      customFields: {
        'f-product': 'Cards',
        // Staff-only, archived or another agency's: none is in the form's list.
        'f-internal': 'Do not offer over 4 LPA',
        'f-archived': 'old',
      },
    };
    const listed = async (rows: unknown[], who: VendorSession = vendor) => {
      candidate.findMany.mockResolvedValue(rows);
      candidate.count.mockResolvedValue(rows.length);
      return (await service.list(who, query())).items;
    };

    it.each([
      ['the main login', vendor, { vendorId: vendor.id }],
      [
        'a seat',
        seat,
        { vendorId: vendor.id, submittedByVendorUserId: 'seat-9' },
      ],
    ])(
      'gives %s the profile and the form’s own questions of its candidates only',
      async (_who, login, scope) => {
        customField.findMany.mockResolvedValue([PRODUCT, SHIFT]);
        const [item] = await listed([filled], login);
        expect(item).toMatchObject({
          education: 'B.Com',
          sector: 'Banking',
          currentCompany: 'Deepa Foods',
          customFields: [
            { ...PRODUCT, value: 'Cards' },
            { ...SHIFT, value: null },
          ],
        });
        expect(JSON.stringify(item)).not.toMatch(
          /f-internal|over 4 LPA|f-archived/,
        );
        expect(candidate.findMany.mock.calls[0][0].where).toEqual({
          AND: [scope, { archivedAt: null }],
        });
        expect(
          customField.findMany.mock.calls.map(
            (args) => (args[0] as { where: unknown }).where,
          ),
        ).toEqual([
          {
            agencyId: vendor.agencyId,
            entity: 'CANDIDATE',
            archivedAt: null,
            askOnApplicationForms: true,
          },
          {
            agencyId: vendor.agencyId,
            entity: 'CANDIDATE',
            archivedAt: null,
            requiredAtSubmission: true,
            askOnApplicationForms: false,
          },
        ]);
      },
    );

    it('sends no custom field when the form asks none, and keeps a No answer', async () => {
      expect((await listed([filled]))[0].customFields).toEqual([]);
      const OWN = {
        id: 'f-bike',
        label: 'Own bike',
        type: 'BOOLEAN',
        options: [],
      };
      customField.findMany.mockResolvedValue([OWN]);
      const items = await listed([
        { ...row, customFields: { 'f-bike': false } },
        { ...row, id: 'cand-2', customFields: null },
      ]);
      expect(items.map((i) => i.customFields)).toEqual([
        [{ ...OWN, value: false }],
        [{ ...OWN, value: null }],
      ]);
    });

    describe('the required fields a job asked at put forward', () => {
      const BIKE = {
        id: 'f-bike',
        label: 'Own bike',
        type: 'BOOLEAN',
        options: [],
      };
      const LATER = { ...SHIFT, id: 'f-later', label: 'Asked later' };
      const answered = {
        ...filled,
        customFields: { ...filled.customFields, 'f-bike': false },
      };
      const fields = (asked: unknown[], required: unknown[]) =>
        customField.findMany.mockImplementation(
          (args: { where: { askOnApplicationForms?: boolean } }) =>
            Promise.resolve(
              args.where.askOnApplicationForms ? asked : required,
            ),
        );
      const putForward = (extra: Record<string, unknown> = {}) => ({
        note: 'Submitted by vendor Deepa Staffing.',
        createdAt: new Date('2026-12-10T06:00:00.000Z'),
        noteEdits: [],
        submission: {
          candidateId: 'cand-1',
          requirement: { publishedToVendors: false, publishedAt: null },
        },
        ...extra,
      });
      const onPublished = (publishedAt: string | null) =>
        putForward({
          submission: {
            candidateId: 'cand-1',
            requirement: {
              publishedToVendors: true,
              publishedAt: publishedAt ? new Date(publishedAt) : null,
            },
          },
        });

      it.each([
        ['the main login', vendor],
        ['a seat', seat],
      ])(
        'come back to %s after the form’s questions, blank ones left out, and no other field',
        async (_who, login) => {
          fields([PRODUCT], [BIKE, LATER]);
          submissionStageChange.findMany.mockResolvedValue([putForward()]);
          const [item, other] = await listed(
            [answered, { ...answered, id: 'cand-2' }],
            login,
          );
          expect(item.customFields).toEqual([
            { ...PRODUCT, value: 'Cards' },
            { ...BIKE, value: false },
          ]);
          // Not put forward by the vendor: only the form's own question.
          expect(other.customFields).toEqual([{ ...PRODUCT, value: 'Cards' }]);
          expect(JSON.stringify([item, other])).not.toMatch(
            /f-internal|over 4 LPA|f-archived|Asked later/,
          );
          expect(submissionStageChange.findMany.mock.calls[0][0].where).toEqual(
            {
              fromStage: null,
              submission: { candidateId: { in: ['cand-1', 'cand-2'] } },
            },
          );
        },
      );

      it.each([
        ['staff put it forward', putForward({ note: 'Good fit' }), false],
        ['the log has no note', putForward({ note: null }), false],
        [
          'staff wrote the vendor’s words over their own note',
          putForward({ noteEdits: [{ previousNote: 'Good fit' }] }),
          false,
        ],
        [
          'staff edited the vendor’s note since',
          putForward({
            note: 'Good fit',
            noteEdits: [{ previousNote: 'Submitted by vendor Old name.' }],
          }),
          true,
        ],
        [
          'the job was published to every vendor already, so it asked none',
          onPublished('2026-12-01T00:00:00.000Z'),
          false,
        ],
        [
          'the job was published only afterwards',
          onPublished('2026-12-20T00:00:00.000Z'),
          true,
        ],
        ['the published job has no date', onPublished(null), false],
      ])('when %s', async (_case, change, shown) => {
        fields([], [BIKE]);
        submissionStageChange.findMany.mockResolvedValue([change]);
        expect((await listed([answered]))[0].customFields).toEqual(
          shown ? [{ ...BIKE, value: false }] : [],
        );
      });

      it('read no stage log while every required field is on the form already', async () => {
        fields([PRODUCT], []);
        await listed([answered]);
        expect(submissionStageChange.findMany).not.toHaveBeenCalled();
      });
    });

    it('reads no question for an empty page', async () => {
      await listed([]);
      expect(customField.findMany).not.toHaveBeenCalled();
    });

    it('answers a submit in the same shape as the list', async () => {
      customField.findMany.mockResolvedValue([PRODUCT]);
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(filled);
      const one = await service.submit(vendor, dto);
      expect(one).toEqual((await listed([filled]))[0]);
    });

    const joined = {
      ...row,
      submissions: [
        {
          ...row.submissions[0],
          stage: 'JOINED' as const,
          joining: {
            id: 'join-1',
            joiningDate: new Date('2026-12-01T00:00:00Z'),
          },
          requirement: {
            ...row.submissions[0].requirement,
            showClientName: false,
          },
        },
      ],
    };

    it('says the payout waits for the invoice, with no id, amount, percent or confidential client', async () => {
      joining.findMany
        .mockResolvedValueOnce([{ id: 'join-1' }])
        .mockResolvedValueOnce([]);
      const [item, other] = await listed([joined, { ...row, id: 'cand-2' }]);
      expect(item).toMatchObject({ payoutAwaitsInvoice: true, payout: null });
      expect(other.payoutAwaitsInvoice).toBe(false);
      expect(item.job).toMatchObject({ clientName: null });
      expect(JSON.stringify(item)).not.toMatch(
        /Deepa Textiles|join-1|basisPoints|fee/i,
      );
    });

    it('is false while nothing waits, and is not even read for a seat', async () => {
      expect((await listed([joined]))[0].payoutAwaitsInvoice).toBe(false);
      joining.findMany.mockClear();
      joining.findMany.mockResolvedValue([{ id: 'join-1' }]);
      expect((await listed([joined], seat))[0].payoutAwaitsInvoice).toBe(false);
      expect(joining.findMany).not.toHaveBeenCalled();
    });
  });

  it('maps the latest stage and the staff remark, and null when there is no submission', async () => {
    candidate.findMany.mockResolvedValue([
      row,
      { ...row, id: 'cand-2', submissions: [], vendorRemark: null },
    ]);
    candidate.count.mockResolvedValue(2);
    const { items } = await service.list(vendor, query());
    expect(items[0]).toMatchObject({
      stage: 'SCREENING',
      remark: 'Round 1 on Monday',
      submittedAt: '2026-10-10T12:30:00.000Z',
      resume: null,
    });
    expect(items[1]).toMatchObject({ stage: null, remark: null });
  });

  it('submit creates the candidate for the vendor’s staff owner, tagged with the vendor and the consent time', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(row);
    const before = Date.now();
    await service.submit(vendor, dto);
    const [owner, body, db, origin] = create.mock.calls[0];
    expect(owner).toEqual({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: vendor.ownerId,
      role: 'MANAGER',
    });
    expect(body).not.toHaveProperty('consent');
    expect(body).not.toHaveProperty('requirementId');
    expect(body).toMatchObject({ name: 'Deepa', phone: '9876543210' });
    expect(db).toBe(tx);
    expect(createScreened).not.toHaveBeenCalled();
    expect(requirement.findFirst).not.toHaveBeenCalled();
    expect(origin.vendorId).toBe(vendor.id);
    expect(origin.vendorConsentAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  describe('mapped recruiter owns new rows (T-2338, D-22338)', () => {
    const MANAGER = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: vendor.ownerId,
      role: 'MANAGER',
    };
    const RECRUITER = {
      agencyId: MANAGER.agencyId,
      id: 'rec-1',
      role: 'RECRUITER',
      reportsToId: vendor.ownerId,
    };

    it('creates the candidate under the mapped recruiter found inside the vendor Manager’s tree, stamped with them', async () => {
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'APPROVED',
        recruiterId: RECRUITER.id,
      });
      // activeOwner, then the tree's Manager, then the recruiter.
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(RECRUITER);
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, dto);
      const [owner, , , origin] = create.mock.calls[0];
      expect(owner).toEqual(RECRUITER);
      expect(origin.vendorRecruiterId).toBe(RECRUITER.id);
      const personWhere = JSON.stringify(user.findFirst.mock.calls[2][0].where);
      expect(personWhere).toContain('"archivedAt":null');
      expect(personWhere).toContain('"in":["TL","RECRUITER"]');
      expect(personWhere).toContain(`"reportsToId":"${vendor.ownerId}"`);
      expect(personWhere).toContain(`"agencyId":"${vendor.agencyId}"`);
    });

    it('falls back to the Manager, still stamping the mapping, when the recruiter fails the checks', async () => {
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'APPROVED',
        recruiterId: RECRUITER.id,
      });
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(null);
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, dto);
      const [owner, , , origin] = create.mock.calls[0];
      expect(owner).toEqual(MANAGER);
      expect(origin.vendorRecruiterId).toBe(RECRUITER.id);
    });
  });

  it('submit refuses with a vendor-safe 409, and creates nothing, when the owner is archived or no longer an Owner or Manager', async () => {
    user.findFirst.mockResolvedValueOnce(null);
    const error = await service.submit(vendor, dto).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(SUBMISSIONS_UNAVAILABLE);
    expect(SUBMISSIONS_UNAVAILABLE).not.toMatch(/archiv|manager|owner/i);
    expect(user.findFirst).toHaveBeenCalledWith({
      where: {
        id: vendor.ownerId,
        agencyId: vendor.agencyId,
        archivedAt: null,
        role: { in: ['BOSS', 'MANAGER'] },
      },
      select: { id: true, role: true, agencyId: true },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('submit turns either duplicate sentence into the same vendor-safe one', async () => {
    for (const message of [
      'A candidate with this phone number already exists.',
      'A candidate with this email already exists.',
    ]) {
      create.mockRejectedValueOnce(new ConflictException(message));
      const error = await service.submit(vendor, dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(ALREADY_IN_DATABASE);
    }
    expect(ALREADY_IN_DATABASE).not.toMatch(/phone|email/i);
  });

  describe('a duplicate links the vendor’s own candidate (T-2478, D-22475 line 10)', () => {
    const withEmail = { ...dto, email: 'deepa@example.test' };

    it('checks the phone and email against the caller’s own active candidates, in the transaction', async () => {
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, withEmail);
      expect(linkableDuplicate).toHaveBeenCalledWith(
        vendor.agencyId,
        '9876543210',
        'deepa@example.test',
        { AND: [{ vendorId: vendor.id }, { archivedAt: null }] },
        tx,
      );
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('a seat is checked against only the candidates it added itself', async () => {
      const seat = { ...vendor, isMain: false, userId: 'login-2' };
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(seat, dto);
      expect(linkableDuplicate.mock.calls[0]?.[3]).toEqual({
        AND: [
          { vendorId: vendor.id, submittedByVendorUserId: 'login-2' },
          { archivedAt: null },
        ],
      });
    });

    it('the vendor’s own candidate is returned: no second row, nothing on it rewritten, no owner looked up', async () => {
      linkableDuplicate.mockResolvedValue('cand-1');
      candidate.findFirst.mockResolvedValue(row);
      const res = await service.submit(vendor, withEmail);
      expect(res.id).toBe('cand-1');
      expect(create).not.toHaveBeenCalled();
      expect(candidate.update).not.toHaveBeenCalled();
      expect(vendorCandidateLink.create).toHaveBeenCalledTimes(1);
      // Only `activeOwner` read a person: `submissionOwner` (which picks owner and credited recruiter) never ran.
      expect(user.findFirst).toHaveBeenCalledTimes(1);
      // The answer is read through the vendor's own scope.
      expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'cand-1' }, { vendorId: vendor.id }, { archivedAt: null }],
      });
    });

    it('a staff candidate, another vendor’s or another seat’s (refused by the check) is the vendor-safe 409, with nothing written', async () => {
      linkableDuplicate.mockRejectedValue(
        new ConflictException(
          'A candidate with this phone number or email already exists.',
        ),
      );
      const error = await service
        .submit(vendor, withEmail)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(ALREADY_IN_DATABASE);
      expect(create).not.toHaveBeenCalled();
      expect(candidate.update).not.toHaveBeenCalled();
    });

    describe('qualification, industry and current company (T-2502, D-22502)', () => {
      const profile = {
        education: 'B.Com',
        sector: 'Retail',
        currentCompany: 'Deepa Stores',
      };

      it('a new candidate stores the three fields', async () => {
        create.mockResolvedValue({ id: 'cand-1' });
        candidate.findFirst.mockResolvedValue(row);
        await service.submit(vendor, { ...dto, ...profile });
        expect(create.mock.calls[0][1]).toMatchObject(profile);
        expect(candidate.updateMany).not.toHaveBeenCalled();
      });

      it('a link fills each field only while it is empty, on the vendor’s own live candidate', async () => {
        linkableDuplicate.mockResolvedValue('cand-1');
        candidate.findFirst.mockResolvedValue(row);
        await service.submit(vendor, { ...dto, ...profile });
        expect(candidate.updateMany.mock.calls.map(([args]) => args)).toEqual(
          Object.entries(profile).map(([field, value]) => ({
            where: {
              AND: [
                { id: 'cand-1' },
                { vendorId: vendor.id },
                { archivedAt: null },
                { OR: [{ [field]: null }, { [field]: '' }] },
              ],
            },
            // Nothing else on the candidate: owner, vendor and seat stay.
            data: { [field]: value },
          })),
        );
        expect(candidate.update).not.toHaveBeenCalled();
        expect(vendorCandidateLink.create).toHaveBeenCalledTimes(1);
      });

      it('a seat fills only a candidate it added', async () => {
        const seat = { ...vendor, isMain: false, userId: 'login-2' };
        linkableDuplicate.mockResolvedValue('cand-1');
        candidate.findFirst.mockResolvedValue(row);
        await service.submit(seat, { ...dto, sector: 'Retail' });
        expect(candidate.updateMany).toHaveBeenCalledTimes(1);
        expect(candidate.updateMany.mock.calls[0][0].where.AND[1]).toEqual({
          vendorId: vendor.id,
          submittedByVendorUserId: 'login-2',
        });
      });

      it('a link writes nothing for fields not sent or blank', async () => {
        linkableDuplicate.mockResolvedValue('cand-1');
        candidate.findFirst.mockResolvedValue(row);
        await service.submit(vendor, dto);
        await service.submit(vendor, {
          ...dto,
          education: null,
          sector: null,
          currentCompany: '',
        });
        expect(candidate.updateMany).not.toHaveBeenCalled();
      });
    });

    it('a link writes one vendor link row with the candidate, the vendor and the main login, in the transaction (T-2483)', async () => {
      linkableDuplicate.mockResolvedValue('cand-1');
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, withEmail);
      expect(vendorCandidateLink.create).toHaveBeenCalledTimes(1);
      expect(vendorCandidateLink.create).toHaveBeenCalledWith({
        data: {
          candidateId: 'cand-1',
          vendorId: vendor.id,
          vendorUserId: vendor.userId,
        },
      });
    });

    it('a seat’s link names the seat, never the main login (T-2483)', async () => {
      const seat = { ...vendor, isMain: false, userId: 'login-2' };
      linkableDuplicate.mockResolvedValue('cand-1');
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(seat, dto);
      expect(vendorCandidateLink.create).toHaveBeenCalledWith({
        data: {
          candidateId: 'cand-1',
          vendorId: vendor.id,
          vendorUserId: 'login-2',
        },
      });
    });

    it('a new candidate writes no vendor link row (T-2483)', async () => {
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, withEmail);
      expect(create).toHaveBeenCalledTimes(1);
      expect(vendorCandidateLink.create).not.toHaveBeenCalled();
    });

    it('ALREADY_IN_DATABASE writes no vendor link row (T-2483)', async () => {
      linkableDuplicate.mockRejectedValue(
        new ConflictException(
          'A candidate with this phone number or email already exists.',
        ),
      );
      await expect(service.submit(vendor, withEmail)).rejects.toThrow(
        ALREADY_IN_DATABASE,
      );
      expect(vendorCandidateLink.create).not.toHaveBeenCalled();
    });

    it('a failing link write undoes the submit: the error is not rewritten and nothing is returned (T-2483)', async () => {
      const boom = new Error('db down');
      linkableDuplicate.mockResolvedValue('cand-1');
      vendorCandidateLink.create.mockRejectedValueOnce(boom);
      await expect(service.submit(vendor, withEmail)).rejects.toBe(boom);
      expect(candidate.findFirst).not.toHaveBeenCalled();
    });

    it('an unapproved vendor writes no vendor link row (T-2483)', async () => {
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'PENDING',
      });
      linkableDuplicate.mockResolvedValue('cand-1');
      await expect(service.submit(vendor, dto)).rejects.toThrow(
        VENDOR_NOT_APPROVED_MESSAGE,
      );
      expect(vendorCandidateLink.create).not.toHaveBeenCalled();
    });

    it('an unrelated error from the check is not rewritten', async () => {
      const boom = new Error('db down');
      linkableDuplicate.mockRejectedValue(boom);
      await expect(service.submit(vendor, dto)).rejects.toBe(boom);
      expect(create).not.toHaveBeenCalled();
    });

    it('an unapproved vendor is refused before the duplicate check, so a match is never linked', async () => {
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'PENDING',
      });
      linkableDuplicate.mockResolvedValue('cand-1');
      await expect(service.submit(vendor, dto)).rejects.toThrow(
        VENDOR_NOT_APPROVED_MESSAGE,
      );
      expect(linkableDuplicate).not.toHaveBeenCalled();
    });

    it('with the real check: a match outside the seat’s own candidates is the vendor-safe 409', async () => {
      const real = new CandidatesService(prisma, {} as never, {} as never);
      const seat = { ...vendor, isMain: false, userId: 'login-2' };
      linkableDuplicate.mockImplementation(
        (...args: Parameters<CandidatesService['linkableDuplicate']>) =>
          real.linkableDuplicate(...args),
      );
      // The agency has the phone (another seat's candidate), but the seat's scope finds nothing.
      candidate.findMany
        .mockResolvedValueOnce([
          { id: 'cand-other-seat', phone: '9876543210', email: null },
        ])
        .mockResolvedValueOnce([]);
      const error = await service.submit(seat, dto).catch((e: unknown) => e);
      expect((error as ConflictException).message).toBe(ALREADY_IN_DATABASE);
      expect(candidate.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ OR: [{ phone: '9876543210' }] }, { agencyId: vendor.agencyId }],
      });
      expect(candidate.findMany.mock.calls[1][0].where).toEqual({
        AND: [
          { id: { in: ['cand-other-seat'] } },
          {
            AND: [
              { vendorId: vendor.id, submittedByVendorUserId: 'login-2' },
              { archivedAt: null },
            ],
          },
        ],
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('with the real check: the seat’s own active candidate is linked', async () => {
      const real = new CandidatesService(prisma, {} as never, {} as never);
      const seat = { ...vendor, isMain: false, userId: 'login-2' };
      linkableDuplicate.mockImplementation(
        (...args: Parameters<CandidatesService['linkableDuplicate']>) =>
          real.linkableDuplicate(...args),
      );
      candidate.findMany
        .mockResolvedValueOnce([
          { id: 'cand-1', phone: '9876543210', email: null },
        ])
        .mockResolvedValueOnce([
          {
            id: 'cand-1',
            code: 1,
            name: 'Deepa',
            phone: '9876543210',
            email: null,
            archivedAt: null,
          },
        ]);
      candidate.findFirst.mockResolvedValue(row);
      const res = await service.submit(seat, dto);
      expect(res.id).toBe('cand-1');
      expect(create).not.toHaveBeenCalled();
    });
  });

  it('submit leaves another 400 from the candidate create unchanged when no requirement was chosen', async () => {
    const bad = new BadRequestException('Invalid.');
    create.mockRejectedValueOnce(bad);
    await expect(service.submit(vendor, dto)).rejects.toBe(bad);
  });

  it('a resume for a candidate that is not this vendor’s is a 404 and stores nothing', async () => {
    candidate.findFirst.mockResolvedValue(null);
    await expect(
      service.uploadResume(vendor, 'cand-9', undefined),
    ).rejects.toThrow(NotFoundException);
    expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: 'cand-9' }, { vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(storeResume).not.toHaveBeenCalled();
  });

  it('uploadResume calls candidates.storeResume for candidate belonging to vendor', async () => {
    candidate.findFirst.mockResolvedValue(row);
    const mockFile = {
      originalname: 'resume.pdf',
      buffer: Buffer.from('%PDF'),
      size: 4,
    };
    storeResume.mockResolvedValue({
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4,
      uploadedAt: '2026-10-12T00:00:00.000Z',
    });
    const res = await service.uploadResume(vendor, 'cand-1', mockFile);
    expect(candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'cand-1' }, { vendorId: vendor.id }, { archivedAt: null }],
      },
      select: expect.any(Object),
    });
    expect(storeResume).toHaveBeenCalledWith('cand-1', mockFile);
    expect(res).toMatchObject({ fileName: 'resume.pdf' });
  });

  it('searches by name, email, and extracted phone digits in list query q', async () => {
    candidate.findMany.mockResolvedValue([row]);
    candidate.count.mockResolvedValue(1);
    await service.list(vendor, query({ q: '+91 98765-43210' }));
    const args = candidate.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [
        { vendorId: vendor.id },
        { archivedAt: null },
        {
          OR: [
            { name: { contains: '+91 98765-43210', mode: 'insensitive' } },
            { email: { contains: '+91 98765-43210', mode: 'insensitive' } },
            { phone: { contains: '9876543210' } },
          ],
        },
      ],
    });

    // Query with text only (less than 3 digits)
    await service.list(vendor, query({ q: 'Acme' }));
    const textArgs = candidate.findMany.mock.calls[1][0];
    expect(textArgs.where.AND[2]).toEqual({
      OR: [
        { name: { contains: 'Acme', mode: 'insensitive' } },
        { email: { contains: 'Acme', mode: 'insensitive' } },
      ],
    });
  });

  it('maps candidate resume with valid mime type in list and findOwn', async () => {
    const rowWithResume = {
      ...row,
      resumeFileName: 'Deepa.pdf',
      resumeMimeType: 'application/pdf',
      resumeSizeBytes: 4096,
      resumeUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
    };
    candidate.findMany.mockResolvedValue([rowWithResume]);
    candidate.count.mockResolvedValue(1);
    const { items } = await service.list(vendor, query());
    expect(items[0].resume).toEqual({
      fileName: 'Deepa.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
      uploadedAt: '2026-10-12T10:00:00.000Z',
    });
  });

  it('throws Error when candidate has unknown resume MIME type', async () => {
    const rowWithBadResume = {
      ...row,
      resumeFileName: 'Deepa.xyz',
      resumeMimeType: 'application/unknown',
      resumeSizeBytes: 4096,
      resumeUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
    };
    candidate.findMany.mockResolvedValue([rowWithBadResume]);
    candidate.count.mockResolvedValue(1);
    await expect(service.list(vendor, query())).rejects.toThrow(
      'Candidate cand-1 has an unknown resume type.',
    );
  });

  it('submit throws NotFoundException if findOwn finds no record after create', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(null);
    await expect(service.submit(vendor, dto)).rejects.toThrow(
      new NotFoundException('This submission was not found.'),
    );
  });

  it('maps a stored resume to its metadata', async () => {
    candidate.findMany.mockResolvedValue([
      {
        ...row,
        resumeFileName: 'deepa-cv.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 2048,
        resumeUploadedAt: new Date('2026-10-11T08:00:00.000Z'),
      },
    ]);
    candidate.count.mockResolvedValue(1);
    const { items } = await service.list(vendor, query());
    expect(items[0].resume).toEqual({
      fileName: 'deepa-cv.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      uploadedAt: '2026-10-11T08:00:00.000Z',
    });
  });

  it('refuses to map a resume whose stored type is not a known one', async () => {
    candidate.findMany.mockResolvedValue([
      {
        ...row,
        resumeFileName: 'x.exe',
        resumeMimeType: 'application/x-msdownload',
        resumeSizeBytes: 10,
        resumeUploadedAt: new Date('2026-10-11T08:00:00.000Z'),
      },
    ]);
    candidate.count.mockResolvedValue(1);
    await expect(service.list(vendor, query())).rejects.toThrow(
      'Candidate cand-1 has an unknown resume type.',
    );
  });

  describe('the agency’s own questions (T-2511, D-22511)', () => {
    const PRODUCT = {
      id: 'f-product',
      label: 'Product',
      type: 'SELECT',
      options: ['Home loans', 'Cards'],
    };
    const asked = {
      agencyId: vendor.agencyId,
      entity: 'CANDIDATE',
      archivedAt: null,
      askOnApplicationForms: true,
    };

    beforeEach(() => {
      customField.findMany.mockReset();
      customField.findMany.mockResolvedValue([PRODUCT]);
      queryRaw.mockReset();
      queryRaw.mockResolvedValue([{ customFields: {} }]);
      candidate.updateMany.mockReset();
      candidate.updateMany.mockResolvedValue({ count: 1 });
      candidate.findFirst.mockResolvedValue(row);
      create.mockResolvedValue({ id: 'cand-1' });
    });

    it('the form lists only the session agency’s switched-on fields', async () => {
      await expect(service.form(vendor)).resolves.toEqual({
        customFields: [PRODUCT],
      });
      expect(customField.findMany.mock.calls[0][0].where).toEqual(asked);
    });

    it('a new candidate gets the answers, never through the create, logged under its owner', async () => {
      await service.submit(vendor, {
        ...dto,
        customFields: { 'f-product': 'Home loans' },
      });
      expect(customField.findMany.mock.calls[0][0].where).toEqual(asked);
      expect(create.mock.calls[0][1]).not.toHaveProperty('customFields');
      expect(candidate.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: 'cand-1' }, {}, { archivedAt: null }] },
        data: { customFields: { 'f-product': 'Home loans' } },
      });
      expect(customValueChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: vendor.agencyId,
          candidateId: 'cand-1',
          fieldIds: ['f-product'],
          changedById: create.mock.calls[0][0].id,
        },
      });
    });

    it('a linked candidate is filled only where empty and only as the vendor’s own; the link row is the trace', async () => {
      linkableDuplicate.mockResolvedValue('cand-9');
      await service.submit(vendor, {
        ...dto,
        customFields: { 'f-product': 'Home loans' },
      });
      expect(candidate.updateMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: 'cand-9' },
            { vendorId: vendor.id },
            { archivedAt: null },
          ],
        },
        data: { customFields: { 'f-product': 'Home loans' } },
      });
      expect(vendorCandidateLink.create).toHaveBeenCalledTimes(1);
      expect(customValueChange.create).not.toHaveBeenCalled();

      candidate.updateMany.mockClear();
      queryRaw.mockResolvedValue([{ customFields: { 'f-product': 'Cards' } }]);
      await service.submit(vendor, {
        ...dto,
        customFields: { 'f-product': 'Home loans' },
      });
      expect(candidate.updateMany).not.toHaveBeenCalled();
    });

    it('an answer to a field not asked is a 400 with nothing written', async () => {
      await expect(
        service.submit(vendor, {
          ...dto,
          customFields: { 'f-internal': 'x' },
        }),
      ).rejects.toMatchObject({
        response: { fields: { 'customFields.f-internal': [FIELD_GONE] } },
      });
      expect(create).not.toHaveBeenCalled();
      expect(candidate.updateMany).not.toHaveBeenCalled();
    });

    it('no answers write no value, and read the fields only for the answer sent back (T-2561)', async () => {
      await service.submit(vendor, dto);
      // The form's own questions and the required fields, both read after the candidate was added.
      expect(customField.findMany).toHaveBeenCalledTimes(2);
      expect(customField.findMany.mock.invocationCallOrder[0]).toBeGreaterThan(
        create.mock.invocationCallOrder[0],
      );
      expect(queryRaw).not.toHaveBeenCalled();
      expect(candidate.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('vendor agreement gate (T-1717, D-1710)', () => {
    const ownerUser = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: vendor.ownerId,
      role: 'MANAGER',
    };

    it('refuses a candidate add for a vendor with no acceptance', async () => {
      agreementAcceptance.findFirst.mockResolvedValue(null);
      user.findFirst.mockResolvedValue(ownerUser);
      await expect(
        service.submit(vendor, { consent: true } as never),
      ).rejects.toThrow(VENDOR_AGREEMENT_REQUIRED);
      expect(create).not.toHaveBeenCalled();
    });

    it('refuses a vendor on an old version once a new one is published', async () => {
      agreementTerm.findFirst.mockResolvedValue({ version: 2 });
      agreementAcceptance.findFirst.mockResolvedValue({ version: 1 });
      user.findFirst.mockResolvedValue(ownerUser);
      await expect(
        service.submit(vendor, { consent: true } as never),
      ).rejects.toThrow(VENDOR_AGREEMENT_REQUIRED);
    });

    it('says what the portal shows: required while not accepted, with the text in force', async () => {
      agreementTerm.findFirst.mockResolvedValue({
        version: 2,
        body: 'v2 text',
        createdAt: new Date('2026-11-10T00:00:00Z'),
        pdfFileName: 'deepa-agreement.pdf',
        pdfSizeBytes: 2048,
      });
      agreementAcceptance.findFirst.mockResolvedValue({ version: 1 });
      await expect(service.agreement(vendor)).resolves.toEqual({
        effectiveFrom: '2026-11-10T00:00:00.000Z',
        required: true,
        accepted: false,
        acceptedVersion: 1,
        currentVersion: 2,
        state: 'REACCEPTANCE_PENDING',
        body: 'v2 text',
        // The version's PDF, to open before accepting (T-2066).
        pdf: { fileName: 'deepa-agreement.pdf', sizeBytes: 2048 },
      });
    });

    it('has no effective date for the built-in first version', async () => {
      agreementTerm.findFirst.mockResolvedValue(null);
      agreementAcceptance.findFirst.mockResolvedValue(null);
      const res = await service.agreement(vendor);
      expect(res.effectiveFrom).toBeNull();
      expect(res.pdf).toBeNull();
    });
  });

  describe('profile (T-960, D-408)', () => {
    it('reads the signed-in vendor’s row by the session id and selects only the three fields', async () => {
      const mine = {
        specialties: ['IT'],
        preferredCities: ['Pune'],
        sourcingCapacity: 40,
      };
      vendorRow.findUniqueOrThrow.mockResolvedValue(mine);
      await expect(service.profile(vendor)).resolves.toEqual(mine);
      expect(vendorRow.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: vendor.id },
        select: {
          specialties: true,
          preferredCities: true,
          sourcingCapacity: true,
        },
      });
    });
  });

  describe('search', () => {
    async function filters(q: string) {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      await service.list(vendor, query({ q }));
      const where = candidate.findMany.mock.calls[0][0].where;
      // Scope first, then the search: a search can never widen what the vendor sees.
      expect(where.AND.slice(0, 2)).toEqual([
        { vendorId: vendor.id },
        { archivedAt: null },
      ]);
      return where.AND[2].OR as object[];
    }

    it('matches name and email for any text, and the phone only for a phone-like one', async () => {
      const name = { name: { contains: 'deepa', mode: 'insensitive' } };
      const email = { email: { contains: 'deepa', mode: 'insensitive' } };
      expect(await filters('deepa')).toEqual([name, email]);
    });

    it('adds the phone digits for a typed number, formatting stripped', async () => {
      const or = await filters('+91 98765-43210');
      expect(or).toHaveLength(3);
      const phone = or[2] as { phone: { contains: string } };
      // The normalised ten digits, not the typed punctuation.
      expect(phone.phone.contains).toMatch(/^\d{10}$/);
      expect(phone.phone.contains).toBe('9876543210');
    });

    it('leaves the phone out for fewer than three digits or digits mixed with letters', async () => {
      expect(await filters('12')).toHaveLength(2);
      expect(await filters('deepa1234')).toHaveLength(2);
    });

    it('adds no search at all for an empty one', async () => {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      await service.list(vendor, query({ q: '' }));
      expect(candidate.findMany.mock.calls[0][0].where.AND).toHaveLength(2);
    });
  });

  it('stores a resume only after the candidate is shown to be the vendor’s own', async () => {
    candidate.findFirst.mockResolvedValue(row);
    storeResume.mockResolvedValue({ fileName: 'cv.pdf' });
    const file = { originalname: 'cv.pdf', buffer: Buffer.from('%PDF') };
    await expect(
      service.uploadResume(vendor, 'cand-1', file as never),
    ).resolves.toEqual({ fileName: 'cv.pdf' });
    expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: 'cand-1' }, { vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(storeResume).toHaveBeenCalledWith('cand-1', file);
  });

  it('submit never lets the body choose the owner, vendor or stage', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(row);
    await service.submit(vendor, {
      ...dto,
      ownerId: 'someone-else',
      vendorId: 'vendor-2',
      stage: 'JOINED',
    } as unknown as SubmitCandidateDto);
    const [owner, , , origin] = create.mock.calls[0];
    expect(owner.id).toBe(vendor.ownerId);
    expect(origin.vendorId).toBe(vendor.id);
  });

  describe('submitToRequirement (T-881, D-180)', () => {
    const OWNER = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: vendor.ownerId,
      role: 'MANAGER',
    };
    const body = { requirementId: 'req-1' } as SubmitToRequirementDto;
    const complete = {
      resumeKey: 'r.pdf',
      currentLocation: 'Pune',
      experienceMonths: 30,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 15,
    };

    function ready(
      gate: object = complete,
      publishedToVendors = false,
      showClientName = true,
    ) {
      requirement.findFirst.mockResolvedValue({
        id: 'req-1',
        publishedToVendors,
        showClientName,
        client: { managerId: vendor.ownerId, name: 'Deepa Textiles' },
      });
      // First read is the ownership check (`findOwn`), then the gate read in the transaction.
      candidate.findFirst
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce(gate)
        .mockResolvedValueOnce(row);
      createScreened.mockResolvedValue({ id: 'sub-1' });
    }

    it('puts a complete candidate forward under the vendor’s manager, in the same transaction, hiding the knockout', async () => {
      ready();
      const answers = [{ questionId: 'q-1', answer: 'YES' }];
      await service.submitToRequirement(vendor, 'cand-1', { ...body, answers });
      expect(createScreened).toHaveBeenCalledWith(
        OWNER,
        {
          candidateId: 'cand-1',
          requirementId: 'req-1',
          answers,
          clientFieldAnswers: undefined,
        },
        {
          db: tx,
          note: `Submitted by vendor ${vendor.name}.`,
          hideKnockout: true,
          askClientFields: true,
          hiddenClientName: undefined,
          candidateChecked: true,
          requirementChecked: false,
        },
      );
    });

    it.each([
      ['confidential', false, 'Deepa Textiles'],
      ['named', true, undefined],
    ])(
      'on a %s job tells the answer check which client name to hide (T-2502)',
      async (_case, showClientName, hiddenClientName) => {
        ready(complete, false, showClientName);
        await service.submitToRequirement(vendor, 'cand-1', body);
        expect(createScreened.mock.calls[0][2]).toMatchObject({
          askClientFields: true,
          hiddenClientName,
        });
        expect(requirement.findFirst.mock.calls[0][0].select).toMatchObject({
          showClientName: true,
          client: { select: { name: true } },
        });
      },
    );

    it.each([[false], [true]])(
      'passes the client’s own answers on and has them checked, published %s (T-2457a)',
      async (published) => {
        ready(complete, published);
        const clientFieldAnswers = { 'field-1': 'Yes' };
        await service.submitToRequirement(vendor, 'cand-1', {
          ...body,
          clientFieldAnswers,
        });
        expect(createScreened).toHaveBeenCalledWith(
          OWNER,
          expect.objectContaining({ clientFieldAnswers }),
          expect.objectContaining({ askClientFields: true }),
        );
      },
    );

    it('a missing client answer keeps its 400 code and field ids (T-2457a)', async () => {
      ready();
      const refusal = new BadRequestException({
        code: CLIENT_FIELDS_MISSING,
        fieldIds: ['field-1'],
      });
      createScreened.mockReset().mockRejectedValue(refusal);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toBe(refusal);
    });

    it('a candidate already in this requirement’s pipeline keeps its 409 refusal (T-2478)', async () => {
      ready();
      const refusal = new ConflictException(ALREADY_SUBMITTED);
      createScreened.mockReset().mockRejectedValue(refusal);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toBe(refusal);
      expect(create).not.toHaveBeenCalled();
    });

    it('puts an assigned job’s entry under the mapped recruiter who can work the candidate, skipping only the job scope (T-2338)', async () => {
      ready();
      const recruiter = {
        agencyId: OWNER.agencyId,
        id: 'rec-1',
        role: 'RECRUITER',
        reportsToId: vendor.ownerId,
      };
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'APPROVED',
        recruiterId: recruiter.id,
      });
      user.findFirst
        .mockResolvedValueOnce(OWNER)
        .mockResolvedValueOnce(OWNER)
        .mockResolvedValueOnce(recruiter);
      // findOwn, the gate read, the recruiter's write-scope check, findOwn again.
      candidate.findFirst
        .mockReset()
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...complete, ownerId: recruiter.id })
        .mockResolvedValueOnce({ id: 'cand-1' })
        .mockResolvedValueOnce(row);
      await service.submitToRequirement(vendor, 'cand-1', body);
      expect(createScreened).toHaveBeenCalledWith(
        recruiter,
        expect.anything(),
        expect.objectContaining({
          requirementChecked: 'scope',
          candidateChecked: true,
        }),
      );
      // The job is still proved against the Manager's scope first.
      expect(
        JSON.stringify(requirement.findFirst.mock.calls[1][0].where),
      ).toContain(`"managerId":"${vendor.ownerId}"`);
    });

    it('keeps the Manager when the mapped recruiter cannot work the candidate (an older Manager-owned one, T-2338)', async () => {
      ready();
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'APPROVED',
        recruiterId: 'rec-1',
      });
      user.findFirst
        .mockResolvedValueOnce(OWNER)
        .mockResolvedValueOnce(OWNER)
        .mockResolvedValueOnce({ ...OWNER, id: 'rec-1', role: 'RECRUITER' });
      candidate.findFirst
        .mockReset()
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...complete, ownerId: vendor.ownerId })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(row);
      await service.submitToRequirement(vendor, 'cand-1', body);
      expect(createScreened).toHaveBeenCalledWith(
        OWNER,
        expect.anything(),
        expect.objectContaining({ requirementChecked: false }),
      );
    });

    it('checks the requirement against what is visible to this vendor, then an assigned one against the manager’s scope', async () => {
      ready();
      await service.submitToRequirement(vendor, 'cand-1', body);
      const visible = JSON.stringify(
        requirement.findFirst.mock.calls[0][0].where,
      );
      // The guard is `VendorVisibilityService.visibleWhere` (D-360), asked for this vendor.
      expect(visibility.visibleWhere).toHaveBeenCalledWith(vendor);
      expect(visible).toContain('"AND":["visible"]');
      const scoped = JSON.stringify(
        requirement.findFirst.mock.calls[1][0].where,
      );
      expect(scoped).toContain(`"managerId":"${vendor.ownerId}"`);
    });

    it('lets a published job through without the manager’s scope, and says so to createScreened', async () => {
      ready(complete, true);
      await service.submitToRequirement(vendor, 'cand-1', body);
      expect(requirement.findFirst).toHaveBeenCalledTimes(1);
      expect(createScreened).toHaveBeenCalledWith(
        OWNER,
        expect.anything(),
        expect.objectContaining({ requirementChecked: true }),
      );
    });

    it('refuses to put a candidate forward for a vendor with no acceptance, leaving nothing behind (T-1717)', async () => {
      ready();
      agreementAcceptance.findFirst.mockResolvedValue(null);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toThrow(VENDOR_AGREEMENT_REQUIRED);
      expect(createScreened).not.toHaveBeenCalled();
    });

    it('refuses to put a candidate forward once a newer agreement version is published (T-1717)', async () => {
      ready();
      agreementTerm.findFirst.mockResolvedValue({ version: 2 });
      agreementAcceptance.findFirst.mockResolvedValue({ version: 1 });
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toThrow(VENDOR_AGREEMENT_REQUIRED);
      expect(createScreened).not.toHaveBeenCalled();
    });

    it('refuses an assigned job outside the manager’s scope with the same sentence', async () => {
      ready();
      requirement.findFirst
        .mockReset()
        .mockResolvedValueOnce({ id: 'req-1', publishedToVendors: false })
        .mockResolvedValueOnce(null);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toThrow(REQUIREMENT_UNAVAILABLE);
      expect(createScreened).not.toHaveBeenCalled();
    });

    it('is a 404 for a candidate that is not the vendor’s own, before anything else', async () => {
      candidate.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.submitToRequirement(vendor, 'cand-9', body),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(requirement.findFirst).not.toHaveBeenCalled();
      expect(createScreened).not.toHaveBeenCalled();
    });

    it('refuses a requirement that is not shared with the vendor with the one vendor-safe sentence', async () => {
      candidate.findFirst.mockResolvedValueOnce(row);
      requirement.findFirst.mockResolvedValue(null);
      const error = await service
        .submitToRequirement(vendor, 'cand-1', body)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        REQUIREMENT_UNAVAILABLE,
      );
      expect(createScreened).not.toHaveBeenCalled();
    });

    it.each([
      [{ resumeKey: null }, 'resume'],
      [{ experienceMonths: null }, 'experience'],
      [{ currentLocation: ' ' }, 'current location'],
      [{ currentCtcPaise: null }, 'current CTC'],
      [{ expectedCtcPaise: null }, 'expected CTC'],
      [{ noticePeriodDays: null }, 'notice period'],
    ])(
      'a failed gate %j is a 400 that names %s, with no pipeline entry',
      async (gap, label) => {
        ready({ ...complete, ...gap });
        const error = await service
          .submitToRequirement(vendor, 'cand-1', body)
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toContain(label);
        expect(createScreened).not.toHaveBeenCalled();
      },
    );

    it('names every failed gate in one sentence', async () => {
      ready({ ...complete, resumeKey: null, experienceMonths: null });
      const error = await service
        .submitToRequirement(vendor, 'cand-1', body)
        .catch((e: unknown) => e);
      expect((error as BadRequestException).message).toBe(
        'This candidate is not ready to submit. Upload the resume. Ask the agency to complete: experience.',
      );
    });

    it('lets a screening refusal through unchanged', async () => {
      ready();
      const bad = new BadRequestException(
        'Answer the required questions first.',
      );
      createScreened.mockRejectedValueOnce(bad);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toBe(bad);
    });

    it('lets a duplicate pipeline entry through unchanged', async () => {
      ready();
      const clash = new ConflictException('Already in the pipeline.');
      createScreened.mockRejectedValueOnce(clash);
      await expect(
        service.submitToRequirement(vendor, 'cand-1', body),
      ).rejects.toBe(clash);
    });

    describe('required-at-submission custom fields (T-2406, D-22406)', () => {
      const AGENCY = vendor.agencyId;
      const qualification = {
        id: 'f-qual',
        label: 'Qualification',
        type: 'TEXT',
        options: [],
      };
      const shift = {
        id: 'f-shift',
        label: 'Night shift',
        type: 'BOOLEAN',
        options: [],
      };
      let stored: Record<string, unknown>;

      beforeEach(() => {
        candidate.update.mockReset();
        customField.findMany.mockReset();
        queryRaw.mockReset();
        stored = { 'f-old': 'kept' };
        customField.findMany.mockResolvedValue([qualification, shift]);
        queryRaw.mockImplementation(() =>
          Promise.resolve([{ customFields: stored }]),
        );
        candidate.update.mockImplementation(
          (args: { data: { customFields: Record<string, unknown> } }) => {
            stored = args.data.customFields;
            return Promise.resolve({});
          },
        );
      });

      // `createScreened` as the real check behaves on an assigned job: required fields read from the stored values.
      function checkRequired() {
        createScreened.mockImplementation(
          (
            _owner: unknown,
            _input: unknown,
            opts: { requirementChecked: unknown },
          ) => {
            if (opts.requirementChecked !== true) {
              const missing = missingRequiredSentence(
                [qualification, shift],
                stored as never,
              );
              if (missing)
                return Promise.reject(new BadRequestException(missing));
            }
            return Promise.resolve({ id: 'sub-1' });
          },
        );
      }

      it('an assigned job with a required field still empty is a 400 naming it, and nothing is written', async () => {
        ready();
        checkRequired();
        const error = await service
          .submitToRequirement(vendor, 'cand-1', body)
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getStatus()).toBe(400);
        expect((error as BadRequestException).message).toBe(
          'Fill in Qualification and Night shift on the candidate before submitting.',
        );
        // No values sent: the fields are not read and the candidate is not touched.
        expect(requiredFieldReads()).toEqual([]);
        expect(candidate.update).not.toHaveBeenCalled();
      });

      it('one of two required fields sent is still a 400 naming the other', async () => {
        ready();
        checkRequired();
        await expect(
          service.submitToRequirement(vendor, 'cand-1', {
            ...body,
            customFields: { 'f-qual': 'B.Com' },
          }),
        ).rejects.toThrow(
          'Fill in Night shift on the candidate before submitting.',
        );
      });

      it('the required fields sent are merged into the candidate under a row lock, then the submission passes', async () => {
        ready();
        checkRequired();
        await service.submitToRequirement(vendor, 'cand-1', {
          ...body,
          customFields: { 'f-qual': '  B.Com ', 'f-shift': false },
        });
        // Only the vendor's agency's live required fields are the allowed set.
        expect(customField.findMany).toHaveBeenCalledWith({
          where: {
            agencyId: AGENCY,
            entity: 'CANDIDATE',
            archivedAt: null,
            requiredAtSubmission: true,
          },
          select: { id: true, label: true, type: true, options: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: expect.any(Number) as number,
        });
        const lock = (queryRaw.mock.calls[0]?.[0] as string[]).join('?');
        expect(lock).toContain('FOR UPDATE');
        expect(lock).toContain('"archivedAt" IS NULL');
        expect(queryRaw.mock.calls[0]?.[1]).toBe('cand-1');
        // Merged, trimmed, a "no" kept; the value of another field stays.
        expect(candidate.update).toHaveBeenCalledWith({
          where: { id: 'cand-1' },
          data: {
            customFields: {
              'f-old': 'kept',
              'f-qual': 'B.Com',
              'f-shift': false,
            },
          },
        });
        // Written before the submission's own check runs.
        expect(candidate.update.mock.invocationCallOrder[0]).toBeLessThan(
          createScreened.mock.invocationCallOrder[0] ?? 0,
        );
        expect(createScreened).toHaveBeenCalledWith(
          OWNER,
          { candidateId: 'cand-1', requirementId: 'req-1', answers: undefined },
          expect.objectContaining({ db: tx, requirementChecked: false }),
        );
      });

      it.each([
        ['an optional field of the agency', 'f-optional'],
        ['an unknown id', 'nope'],
      ])(
        '%s is refused as gone (400 naming customFields.<id>), with nothing written',
        async (_what, fieldId) => {
          ready();
          const error = await service
            .submitToRequirement(vendor, 'cand-1', {
              ...body,
              customFields: { 'f-qual': 'B.Com', [fieldId]: 'x' },
            })
            .catch((e: unknown) => e);
          expect(error).toBeInstanceOf(BadRequestException);
          expect((error as BadRequestException).getResponse()).toMatchObject({
            statusCode: 400,
            message: [FIELD_GONE],
            fields: { [`customFields.${fieldId}`]: [FIELD_GONE] },
          });
          expect(candidate.update).not.toHaveBeenCalled();
          expect(createScreened).not.toHaveBeenCalled();
        },
      );

      it('a value of the wrong type is a 400 naming the field', async () => {
        ready();
        await expect(
          service.submitToRequirement(vendor, 'cand-1', {
            ...body,
            customFields: { 'f-shift': 'maybe' },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(candidate.update).not.toHaveBeenCalled();
      });

      it('an empty map writes nothing', async () => {
        ready();
        await service.submitToRequirement(vendor, 'cand-1', {
          ...body,
          customFields: {},
        });
        expect(requiredFieldReads()).toEqual([]);
        expect(candidate.update).not.toHaveBeenCalled();
        expect(createScreened).toHaveBeenCalled();
      });

      it('another vendor’s candidate is a 404 and no field is read or written', async () => {
        candidate.findFirst.mockResolvedValueOnce(null);
        await expect(
          service.submitToRequirement(vendor, 'cand-9', {
            ...body,
            customFields: { 'f-qual': 'B.Com' },
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(customField.findMany).not.toHaveBeenCalled();
        expect(candidate.update).not.toHaveBeenCalled();
      });

      it('a candidate archived before the lock is a 404 and nothing is written', async () => {
        ready();
        queryRaw.mockResolvedValue([]);
        await expect(
          service.submitToRequirement(vendor, 'cand-1', {
            ...body,
            customFields: { 'f-qual': 'B.Com' },
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(candidate.update).not.toHaveBeenCalled();
        expect(createScreened).not.toHaveBeenCalled();
      });

      it('a failed quality gate stops before any custom field is written', async () => {
        ready({ ...complete, resumeKey: null });
        await expect(
          service.submitToRequirement(vendor, 'cand-1', {
            ...body,
            customFields: { 'f-qual': 'B.Com' },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(candidate.update).not.toHaveBeenCalled();
      });

      it('a published job still skips the required check (D-945)', async () => {
        ready(complete, true);
        checkRequired();
        await expect(
          service.submitToRequirement(vendor, 'cand-1', body),
        ).resolves.toBeDefined();
        expect(createScreened).toHaveBeenCalledWith(
          OWNER,
          expect.anything(),
          expect.objectContaining({ requirementChecked: true }),
        );
      });
    });

    it('is a 409 when the vendor’s manager is gone', async () => {
      candidate.findFirst.mockResolvedValueOnce(row);
      user.findFirst.mockResolvedValueOnce(null);
      const error = await service
        .submitToRequirement(vendor, 'cand-1', body)
        .catch((e: unknown) => e);
      expect((error as ConflictException).message).toBe(
        SUBMISSIONS_UNAVAILABLE,
      );
    });
  });
  describe('mapping edges (R2-15)', () => {
    const withResume = {
      resumeFileName: 'deepa-cv.pdf',
      resumeMimeType: 'application/pdf',
      resumeSizeBytes: 2048,
      resumeUploadedAt: new Date('2026-10-11T08:00:00.000Z'),
    };

    it.each([
      ['no file name', { resumeFileName: null }],
      ['an empty file name', { resumeFileName: '' }],
      ['no mime type', { resumeMimeType: null }],
      ['no size', { resumeSizeBytes: null }],
      ['no upload time', { resumeUploadedAt: null }],
    ])('gives no resume, and does not throw, with %s', async (_label, gap) => {
      candidate.findMany.mockResolvedValue([{ ...row, ...withResume, ...gap }]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0].resume).toBeNull();
    });

    it('keeps a zero-byte size as a resume, not as missing', async () => {
      candidate.findMany.mockResolvedValue([
        { ...row, ...withResume, resumeSizeBytes: 0 },
      ]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0].resume).toMatchObject({ sizeBytes: 0 });
    });

    it('has no status, stage, job or rejection for a candidate in no pipeline', async () => {
      candidate.findMany.mockResolvedValue([{ ...row, submissions: [] }]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0]).toMatchObject({
        status: null,
        statusLabel: null,
        stage: null,
        stageLabel: null,
        job: null,
        rejection: null,
      });
    });

    it('has a stage label but no status while the agency is still working the early stages', async () => {
      candidate.findMany.mockResolvedValue([row]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0]).toMatchObject({
        stage: 'SCREENING',
        status: null,
        statusLabel: null,
        rejection: null,
      });
      expect(items[0].stageLabel).toBeTruthy();
    });

    it('shows a drop by its reason: the vendor status and the feedback, and no other reason field', async () => {
      const dropped = {
        ...row,
        submissions: [
          {
            ...row.submissions[0],
            stage: 'DROPPED' as const,
            rejectionReason: {
              vendorStatus: 'NOT_INTERESTED' as const,
              vendorFeedback: 'Wants to stay in Pune.',
            },
          },
        ],
      };
      candidate.findMany.mockResolvedValue([dropped]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0]).toMatchObject({
        status: 'NOT_INTERESTED',
        statusLabel: 'Not interested',
        rejection: { vendorFeedback: 'Wants to stay in Pune.' },
      });
      expect(Object.keys(items[0].rejection ?? {})).toEqual(['vendorFeedback']);
    });

    it.each([
      ['REJECTED', 'Rejected'],
      ['NOT_INTERESTED', 'Not interested'],
      ['NO_SHOW', 'Dropped'],
    ] as const)(
      'with no reason names a %s drop %s, as Lineups does (T-2507)',
      async (status, statusLabel) => {
        candidate.findMany.mockResolvedValue([
          {
            ...row,
            submissions: [
              { ...row.submissions[0], stage: 'DROPPED' as const, status },
            ],
          },
        ]);
        candidate.count.mockResolvedValue(1);
        const { items } = await service.list(vendor, query());
        expect(items[0].statusLabel).toBe(statusLabel);
      },
    );

    it('shows plain Dropped for a drop with no reason', async () => {
      candidate.findMany.mockResolvedValue([
        {
          ...row,
          submissions: [{ ...row.submissions[0], stage: 'DROPPED' as const }],
        },
      ]);
      candidate.count.mockResolvedValue(1);
      const { items } = await service.list(vendor, query());
      expect(items[0]).toMatchObject({ status: 'DROPPED', rejection: null });
    });
  });

  describe('agreement pdf (R2-15)', () => {
    const term = {
      version: 1,
      body: 'text',
      createdAt: new Date('2026-11-10T00:00:00Z'),
      pdfFileName: 'deepa-agreement.pdf',
      pdfSizeBytes: 2048,
    };

    it.each([
      ['no size', { pdfSizeBytes: null }],
      ['no file name', { pdfFileName: null }],
    ])('has no pdf with %s', async (_label, gap) => {
      agreementTerm.findFirst.mockResolvedValue({ ...term, ...gap });
      const res = await service.agreement(vendor);
      expect(res.pdf).toBeNull();
      expect(res.body).toBe('text');
    });

    it('has the pdf when both columns are set, and is not required once accepted', async () => {
      agreementTerm.findFirst.mockResolvedValue(term);
      agreementAcceptance.findFirst.mockResolvedValue({ version: 1 });
      const res = await service.agreement(vendor);
      expect(res.pdf).toEqual({
        fileName: 'deepa-agreement.pdf',
        sizeBytes: 2048,
      });
      expect(res.required).toBe(false);
      expect(res.accepted).toBe(true);
    });

    it('falls back to the built-in text, required until accepted, when no term row exists', async () => {
      agreementTerm.findFirst.mockResolvedValue(null);
      agreementAcceptance.findFirst.mockResolvedValue(null);
      const res = await service.agreement(vendor);
      expect(res.body).toBe(VENDOR_AGREEMENT_DEFAULT_BODY);
      expect(res).toMatchObject({
        effectiveFrom: null,
        pdf: null,
        required: true,
      });
    });
  });

  describe('who owns a new row: every fallback to the Manager (T-2338)', () => {
    const MANAGER = {
      agencyId: vendor.agencyId,
      id: vendor.ownerId,
      role: 'MANAGER',
    };
    const RECRUITER = {
      agencyId: vendor.agencyId,
      id: 'rec-1',
      role: 'RECRUITER',
      reportsToId: vendor.ownerId,
    };

    function mapped(recruiterId: string | null) {
      vendorRow.findUnique.mockResolvedValue({
        verificationStatus: 'APPROVED',
        recruiterId,
      });
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
    }

    it('keeps the Manager, stamping no recruiter, when the vendor is mapped to none', async () => {
      mapped(null);
      await service.submit(vendor, dto);
      const [owner, , , origin] = create.mock.calls[0];
      expect(owner).toEqual(MANAGER);
      expect(origin.vendorRecruiterId).toBeNull();
      expect(user.findFirst).toHaveBeenCalledTimes(1);
    });

    it('keeps the Manager without reading anyone when the mapped person is the Manager', async () => {
      mapped(MANAGER.id);
      await service.submit(vendor, dto);
      const [owner, , , origin] = create.mock.calls[0];
      expect(owner).toEqual(MANAGER);
      expect(origin.vendorRecruiterId).toBe(MANAGER.id);
      expect(user.findFirst).toHaveBeenCalledTimes(1);
    });

    it('keeps the Manager when the tree’s Manager is gone, without looking for the recruiter', async () => {
      mapped(RECRUITER.id);
      user.findFirst.mockResolvedValueOnce(MANAGER).mockResolvedValueOnce(null);
      await service.submit(vendor, dto);
      expect(create.mock.calls[0][0]).toEqual(MANAGER);
      expect(user.findFirst).toHaveBeenCalledTimes(2);
      expect(user.findFirst.mock.calls[1][0]).toEqual({
        where: {
          id: vendor.ownerId,
          agencyId: vendor.agencyId,
          archivedAt: null,
          role: { in: ['BOSS', 'MANAGER'] },
        },
        select: { id: true, role: true, agencyId: true },
      });
    });

    it('looks the recruiter up inside the vendor agency, active, a TL or Recruiter, and inside the tree’s people scope', async () => {
      mapped(RECRUITER.id);
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(RECRUITER);
      await service.submit(vendor, dto);
      expect(user.findFirst.mock.calls[2][0]).toEqual({
        where: {
          AND: [
            {
              id: RECRUITER.id,
              agencyId: vendor.agencyId,
              archivedAt: null,
              role: { in: ['TL', 'RECRUITER'] },
            },
            peopleScope(MANAGER as never),
          ],
        },
        select: { id: true, role: true, agencyId: true, reportsToId: true },
      });
    });

    it('does not ask whether the recruiter can work a candidate when it creates a new one', async () => {
      mapped(RECRUITER.id);
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(RECRUITER);
      await service.submit(vendor, dto);
      expect(create.mock.calls[0][0]).toEqual(RECRUITER);
      // Only `findOwn` after the create reads a candidate.
      expect(candidate.findFirst).toHaveBeenCalledTimes(1);
    });

    it('asks whether the recruiter can work the vendor’s candidate when putting it forward', async () => {
      requirement.findFirst.mockResolvedValue({
        id: 'req-1',
        publishedToVendors: false,
        client: { managerId: vendor.ownerId },
      });
      mapped(RECRUITER.id);
      createScreened.mockResolvedValue({ id: 'sub-1' });
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(RECRUITER);
      candidate.findFirst
        .mockReset()
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({
          resumeKey: 'r.pdf',
          currentLocation: 'Pune',
          experienceMonths: 30,
          currentCtcPaise: 24_000_000,
          expectedCtcPaise: 30_000_000,
          noticePeriodDays: 15,
        })
        .mockResolvedValueOnce({ id: 'cand-1' })
        .mockResolvedValueOnce(row);
      await service.submitToRequirement(vendor, 'cand-1', {
        requirementId: 'req-1',
      } as SubmitToRequirementDto);
      expect(candidate.findFirst.mock.calls[2][0]).toEqual({
        where: {
          AND: [{ id: 'cand-1' }, candidateCreditScope(RECRUITER as never)],
        },
        select: { id: true },
      });
    });

    it('still credits a mapped Team Lead for a candidate their recruiter owns, though it is hidden from them (T-2486a)', async () => {
      const LEAD = { ...RECRUITER, role: 'TL' };
      const credit = candidateCreditScope(LEAD as never);
      // The team's candidates, a vendor's included: no origin term.
      expect(credit).toEqual({
        owner: { OR: [{ id: LEAD.id }, { reportsToId: LEAD.id }] },
      });
      requirement.findFirst.mockResolvedValue({
        id: 'req-1',
        publishedToVendors: false,
        client: { managerId: vendor.ownerId },
      });
      mapped(LEAD.id);
      createScreened.mockResolvedValue({ id: 'sub-1' });
      user.findFirst
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(MANAGER)
        .mockResolvedValueOnce(LEAD);
      candidate.findFirst
        .mockReset()
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({
          resumeKey: 'r.pdf',
          currentLocation: 'Pune',
          experienceMonths: 30,
          currentCtcPaise: 24_000_000,
          expectedCtcPaise: 30_000_000,
          noticePeriodDays: 15,
        })
        .mockImplementationOnce(
          (args: { where: { AND: Record<string, unknown>[] } }) =>
            Promise.resolve(
              matchesRow(args.where, {
                id: 'cand-1',
                vendorId: vendor.id,
                ownerId: 'their-recruiter',
                owner: { id: 'their-recruiter', reportsToId: LEAD.id },
              })
                ? { id: 'cand-1' }
                : null,
            ),
        )
        .mockResolvedValueOnce(row);
      await service.submitToRequirement(vendor, 'cand-1', {
        requirementId: 'req-1',
      } as SubmitToRequirementDto);
      expect(createScreened.mock.calls[0][0]).toMatchObject({ id: LEAD.id });
    });

    it('runs inside the transaction: nothing is created when the agreement is not current', async () => {
      mapped(RECRUITER.id);
      agreementAcceptance.findFirst.mockResolvedValue(null);
      await expect(service.submit(vendor, dto)).rejects.toThrow(
        VENDOR_AGREEMENT_REQUIRED,
      );
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('required-field values skipped when none are sent (R2-15)', () => {
    it('writes no required field when the map is missing', async () => {
      requirement.findFirst.mockResolvedValue({
        id: 'req-1',
        publishedToVendors: true,
        client: { managerId: vendor.ownerId },
      });
      candidate.findFirst
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({
          resumeKey: 'r.pdf',
          currentLocation: 'Pune',
          experienceMonths: 30,
          currentCtcPaise: 24_000_000,
          expectedCtcPaise: 30_000_000,
          noticePeriodDays: 15,
        })
        .mockResolvedValueOnce(row);
      createScreened.mockResolvedValue({ id: 'sub-1' });
      await service.submitToRequirement(vendor, 'cand-1', {
        requirementId: 'req-1',
      } as SubmitToRequirementDto);
      expect(requiredFieldReads()).toEqual([]);
      expect(candidate.update).not.toHaveBeenCalled();
    });
  });

  describe('statusHistory (T-1903, D-1736)', () => {
    const at = (day: number) =>
      new Date(`2026-11-${String(day).padStart(2, '0')}T08:00:00.000Z`);
    // The log as the query returns it: newest first.
    function log(
      stage: string,
      changes: { toStage: string; day: number }[],
      vendorStatus: string | null = null,
      status: string | null = null,
    ) {
      candidate.findFirst.mockResolvedValue({
        submissions: [
          {
            stage,
            status,
            rejectionReason: vendorStatus ? { vendorStatus } : null,
            stageChanges: [...changes]
              .sort((a, b) => b.day - a.day)
              .map((c) => ({ toStage: c.toStage, createdAt: at(c.day) })),
          },
        ],
      });
    }

    it('reads the vendor’s own live candidate, newest log rows first and bounded', async () => {
      log('SCREENING', []);
      await service.statusHistory(vendor, 'cand-1', query());
      expect(candidate.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: 'cand-1' },
            { vendorId: vendor.id },
            { archivedAt: null },
          ],
        },
        select: {
          submissions: {
            where: LIVE_SUBMISSION,
            orderBy: { updatedAt: 'desc' },
            take: 1,
            select: {
              stage: true,
              status: true,
              rejectionReason: { select: { vendorStatus: true } },
              stageChanges: {
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: 500,
                select: { toStage: true, createdAt: true },
              },
            },
          },
        },
      });
    });

    it('is a 404 for a missing or archived candidate, with the one sentence', async () => {
      candidate.findFirst.mockResolvedValue(null);
      await expect(
        service.statusHistory(vendor, 'cand-1', query()),
      ).rejects.toThrow(
        new NotFoundException('This submission was not found.'),
      );
    });

    it('has no steps for a candidate in no pipeline', async () => {
      candidate.findFirst.mockResolvedValue({ submissions: [] });
      await expect(
        service.statusHistory(vendor, 'cand-1', query()),
      ).resolves.toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    });

    it('leaves out the agency’s own early stages, folds a repeat, and lists newest first', async () => {
      log('INTERVIEW_COMPLETED', [
        { toStage: 'CV_SUBMITTED', day: 1 },
        { toStage: 'SCREENING', day: 2 },
        { toStage: 'INTERVIEW_SCHEDULED', day: 3 },
        { toStage: 'INTERVIEW_SCHEDULED', day: 4 },
        { toStage: 'INTERVIEW_COMPLETED', day: 5 },
      ]);
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items).toEqual([
        { status: 'DONE', label: 'Done', at: at(5).toISOString() },
        // The repeat on day 4 is folded into the first Scheduled step.
        { status: 'SCHEDULED', label: 'Scheduled', at: at(3).toISOString() },
      ]);
      expect(res.total).toBe(2);
    });

    it('keeps a status that comes back after another one, not folded', async () => {
      log('INTERVIEW_SCHEDULED', [
        { toStage: 'INTERVIEW_SCHEDULED', day: 1 },
        { toStage: 'INTERVIEW_COMPLETED', day: 2 },
        { toStage: 'INTERVIEW_SCHEDULED', day: 3 },
      ]);
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items.map((i) => i.status)).toEqual([
        'SCHEDULED',
        'DONE',
        'SCHEDULED',
      ]);
    });

    it('gives the last step of a dropped candidate the status of its rejection reason', async () => {
      log(
        'DROPPED',
        [
          { toStage: 'INTERVIEW_SCHEDULED', day: 1 },
          { toStage: 'DROPPED', day: 2 },
        ],
        'REJECTED',
      );
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items.map((i) => i.status)).toEqual(['REJECTED', 'SCHEDULED']);
    });

    it('names a rejection with no reason by the status within Dropped, on the last drop only (T-2507)', async () => {
      log(
        'DROPPED',
        [
          { toStage: 'DROPPED', day: 1 },
          { toStage: 'INTERVIEW_SCHEDULED', day: 2 },
          { toStage: 'DROPPED', day: 3 },
        ],
        null,
        'REJECTED',
      );
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items.map((i) => i.status)).toEqual([
        'REJECTED',
        'SCHEDULED',
        'DROPPED',
      ]);
    });

    it('shows plain Dropped for a drop with no reason, and for an earlier drop of a candidate not dropped now', async () => {
      log('DROPPED', [{ toStage: 'DROPPED', day: 1 }], null);
      expect(
        (await service.statusHistory(vendor, 'cand-1', query())).items[0]
          .status,
      ).toBe('DROPPED');
      // Dropped on day 1, back in the pipeline since: the reason is not applied to the old drop.
      log(
        'INTERVIEW_SCHEDULED',
        [
          { toStage: 'DROPPED', day: 1 },
          { toStage: 'INTERVIEW_SCHEDULED', day: 2 },
        ],
        'REJECTED',
      );
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items.map((i) => i.status)).toEqual(['SCHEDULED', 'DROPPED']);
    });

    it('cuts the page after mapping: page size, a second page, and a page past the end', async () => {
      log('SELECTED', [
        { toStage: 'INTERVIEW_SCHEDULED', day: 1 },
        { toStage: 'INTERVIEW_COMPLETED', day: 2 },
        { toStage: 'SELECTED', day: 3 },
      ]);
      const first = await service.statusHistory(
        vendor,
        'cand-1',
        query({ pageSize: 2 }),
      );
      expect(first.items.map((i) => i.status)).toEqual(['SELECTED', 'DONE']);
      expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      const second = await service.statusHistory(
        vendor,
        'cand-1',
        query({ page: 2, pageSize: 2 }),
      );
      expect(second.items.map((i) => i.status)).toEqual(['SCHEDULED']);
      const past = await service.statusHistory(
        vendor,
        'cand-1',
        query({ page: 9, pageSize: 2 }),
      );
      expect(past).toMatchObject({ items: [], total: 3, page: 9 });
    });

    it('keeps the current step when the log is longer than the read cap', async () => {
      // The query takes the newest rows, so the newest step is always in what is read.
      log('SELECTED', [
        { toStage: 'INTERVIEW_SCHEDULED', day: 1 },
        { toStage: 'SELECTED', day: 20 },
      ]);
      const res = await service.statusHistory(vendor, 'cand-1', query());
      expect(res.items[0]).toMatchObject({ status: 'SELECTED' });
    });
  });

  describe('verification and Submit for approval (T-846, T-2067, T-2340)', () => {
    const vendorUpdate = vi.fn();
    const verificationEvent = { create: vi.fn() };
    const checkOf = (
      over: Partial<Awaited<ReturnType<typeof submissionCheck>>> = {},
    ) => ({
      documents: [{ label: 'PAN card', ready: true }],
      identity: [{ label: 'PAN number', ready: true }],
      agreementAccepted: true,
      canSubmit: true,
      ...over,
    });
    const locked = (status = 'NOT_SUBMITTED') => [
      { verificationStatus: status, vendorType: 'AGENCY' },
    ];

    beforeEach(() => {
      vendorUpdate.mockReset();
      verificationEvent.create.mockReset();
      Object.assign(vendorRow, { update: vendorUpdate });
      Object.assign(tx, { vendorVerificationEvent: verificationEvent });
      vi.mocked(submissionCheck).mockReset();
      vi.mocked(submissionCheck).mockResolvedValue(checkOf());
      vi.mocked(vendorOnboardingState).mockReset();
      vi.mocked(vendorOnboardingState).mockResolvedValue('SUBMITTED');
      vi.mocked(notifyVendorOnboarding).mockReset();
      queryRaw.mockReset();
      vendorRow.findUniqueOrThrow.mockReset();
      vendorRow.findUniqueOrThrow.mockResolvedValue({
        vendorType: 'AGENCY',
        verificationStatus: 'PENDING_REVIEW',
        verificationSteps: [],
      });
    });

    describe('verification', () => {
      it.each([null, 'DRAFT'] as const)(
        'is a 404 when the onboarding state is %s, and runs no submission check',
        async (state) => {
          vi.mocked(vendorOnboardingState).mockResolvedValue(state);
          await expect(service.verification(vendor)).rejects.toBeInstanceOf(
            NotFoundException,
          );
          expect(submissionCheck).not.toHaveBeenCalled();
        },
      );

      it('reads only the session vendor, by its id', async () => {
        await service.verification(vendor);
        expect(vendorRow.findUniqueOrThrow).toHaveBeenCalledWith({
          where: { id: vendor.id },
          select: {
            vendorType: true,
            verificationStatus: true,
            verificationSteps: { select: { step: true, status: true } },
          },
        });
        expect(vendorOnboardingState).toHaveBeenCalledWith(prisma, vendor.id);
      });

      it('lists every step in order, Pending for one with no row', async () => {
        vendorRow.findUniqueOrThrow.mockResolvedValue({
          vendorType: 'AGENCY',
          verificationStatus: 'PENDING_REVIEW',
          verificationSteps: [
            { step: VENDOR_VERIFICATION_STEPS[1], status: 'VERIFIED' },
          ],
        });
        const res = await service.verification(vendor);
        expect(res.steps.map((s) => s.step)).toEqual([
          ...VENDOR_VERIFICATION_STEPS,
        ]);
        expect(res.steps[0]?.status).toBe('PENDING');
        expect(res.steps[1]?.status).toBe('VERIFIED');
        expect(res).toMatchObject({
          vendorType: 'AGENCY',
          status: 'PENDING_REVIEW',
          onboardingState: 'SUBMITTED',
        });
      });

      it('runs the submission check only for a vendor that has not submitted', async () => {
        vendorRow.findUniqueOrThrow.mockResolvedValue({
          vendorType: 'FREELANCER',
          verificationStatus: 'NOT_SUBMITTED',
          verificationSteps: [],
        });
        const res = await service.verification(vendor);
        expect(submissionCheck).toHaveBeenCalledWith(
          prisma,
          vendor.id,
          'FREELANCER',
        );
        expect(res.submission).toEqual(checkOf());
        vi.mocked(submissionCheck).mockClear();
        vendorRow.findUniqueOrThrow.mockResolvedValue({
          vendorType: 'FREELANCER',
          verificationStatus: 'APPROVED',
          verificationSteps: [],
        });
        expect((await service.verification(vendor)).submission).toBeNull();
        expect(submissionCheck).not.toHaveBeenCalled();
      });
    });

    describe('submitForApproval', () => {
      const approvalError = (): Promise<unknown> =>
        service.submitForApproval(vendor).catch((e: unknown) => e);

      it('is a 404 when the vendor row is archived or missing, and writes nothing', async () => {
        queryRaw.mockResolvedValue([]);
        await expect(service.submitForApproval(vendor)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(vendorUpdate).not.toHaveBeenCalled();
        expect(verificationEvent.create).not.toHaveBeenCalled();
      });

      it('locks the session vendor’s own row, live only', async () => {
        queryRaw.mockResolvedValue(locked());
        await service.submitForApproval(vendor);
        const call = queryRaw.mock.calls[0] as unknown as [string[], string];
        const sql = call[0].join('?');
        expect(sql).toContain('"vendors"');
        expect(sql).toContain('"archivedAt" IS NULL');
        expect(sql).toContain('FOR UPDATE');
        expect(call[1]).toBe(vendor.id);
      });

      it('is a 409 for a vendor already submitted, with no check and no write', async () => {
        queryRaw.mockResolvedValue(locked('PENDING_REVIEW'));
        const error = await approvalError();
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe(
          'You have already submitted for approval.',
        );
        expect(submissionCheck).not.toHaveBeenCalled();
        expect(vendorUpdate).not.toHaveBeenCalled();
      });

      it('runs the check for the type read under the lock', async () => {
        queryRaw.mockResolvedValue([
          { verificationStatus: 'NOT_SUBMITTED', vendorType: 'FREELANCER' },
        ]);
        await service.submitForApproval(vendor);
        expect(submissionCheck).toHaveBeenCalledWith(
          tx,
          vendor.id,
          'FREELANCER',
        );
      });

      it('names every missing document, before it looks at the agreement or the identity', async () => {
        queryRaw.mockResolvedValue(locked());
        vi.mocked(submissionCheck).mockResolvedValue(
          checkOf({
            documents: [
              { label: 'PAN card', ready: false },
              { label: 'Cancelled cheque', ready: true },
              { label: 'GST certificate', ready: false },
            ],
            agreementAccepted: false,
            identity: [{ label: 'PAN number', ready: false }],
          }),
        );
        const error = await approvalError();
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe(
          'Upload PAN card, GST certificate before you submit for approval.',
        );
        expect(vendorUpdate).not.toHaveBeenCalled();
      });

      it('asks for the agreement next, before the identity numbers', async () => {
        queryRaw.mockResolvedValue(locked());
        vi.mocked(submissionCheck).mockResolvedValue(
          checkOf({
            agreementAccepted: false,
            identity: [{ label: 'PAN number', ready: false }],
          }),
        );
        const error = await approvalError();
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe(
          VENDOR_AGREEMENT_REQUIRED,
        );
        expect(vendorUpdate).not.toHaveBeenCalled();
      });

      it('names every identity number still to type in', async () => {
        queryRaw.mockResolvedValue(locked());
        vi.mocked(submissionCheck).mockResolvedValue(
          checkOf({
            identity: [
              { label: 'PAN number', ready: false },
              { label: 'IFSC', ready: true },
              { label: 'Bank account number', ready: false },
            ],
          }),
        );
        const error = await approvalError();
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe(
          'Enter PAN number, Bank account number under Your details before you submit for approval.',
        );
        expect(vendorUpdate).not.toHaveBeenCalled();
        expect(notifyVendorOnboarding).not.toHaveBeenCalled();
      });

      it('moves to Pending review, logs a SUBMITTED row with no actor, tells staff once and answers with the review', async () => {
        queryRaw.mockResolvedValue(locked());
        const res: PortalVerificationResponse =
          await service.submitForApproval(vendor);
        expect(vendorUpdate).toHaveBeenCalledWith({
          where: { id: vendor.id },
          data: { verificationStatus: 'PENDING_REVIEW' },
        });
        expect(verificationEvent.create).toHaveBeenCalledWith({
          data: {
            vendorId: vendor.id,
            kind: 'SUBMITTED',
            fromStatus: 'NOT_SUBMITTED',
            toStatus: 'PENDING_REVIEW',
            actorId: null,
          },
        });
        expect(notifyVendorOnboarding).toHaveBeenCalledTimes(1);
        expect(notifyVendorOnboarding).toHaveBeenCalledWith(
          tx,
          vendor.id,
          'SUBMITTED',
        );
        expect(res).toMatchObject({ status: 'PENDING_REVIEW' });
      });
    });
  });

  describe('limits', () => {
    it('reads the caps of the session vendor only', async () => {
      const caps = { sentinel: true };
      vi.mocked(vendorCaps).mockResolvedValue(caps as never);
      await expect(service.limits(vendor)).resolves.toBe(caps);
      expect(vendorCaps).toHaveBeenCalledWith(prisma, vendor.id);
    });
  });
  describe('Lineups (T-2471, D-22471)', () => {
    const SUB = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
    const NOW = new Date('2026-12-16T06:00:00Z');
    const lineup = (extra: Record<string, unknown> = {}) => ({
      id: SUB,
      stage: 'JOINED',
      status: null as string | null,
      postInterviewStatus: 'SELECTED',
      rejectionReason: null as { vendorStatus: string } | null,
      vendorRemark: 'Joined on time',
      managerRemark: 'Billed',
      candidate: {
        id: 'cand-1',
        name: 'Deepa',
        phone: '9876543210',
        currentLocation: 'Pune',
        vendor: { payoutDays: 60 },
        submittedByVendorUser: { isMain: true, name: null } as {
          isMain: boolean;
          name: string | null;
        } | null,
      },
      requirement: {
        id: 'req-1',
        title: 'Telecaller',
        code: 12,
        showClientName: false,
        client: { name: 'Deepa Textiles' },
      },
      joining: {
        id: 'join-1',
        joiningDate: new Date('2026-12-01T00:00:00Z'),
        employeeCode: 'EMP-42',
        lastWorkingDay: null as Date | null,
      } as {
        id: string;
        joiningDate: Date;
        employeeCode: string | null;
        lastWorkingDay: Date | null;
      } | null,
      interviews: [
        { scheduledAt: new Date('2026-11-20T05:00:00Z'), timeSet: true },
      ],
      ...extra,
    });

    /** One payout as both of the page's reads see it: the amounts, then what `payoutStanding` reads. */
    const livePayout = (over: Record<string, unknown> = {}) => ({
      id: 'pay-1',
      joiningId: 'join-1',
      status: 'DUE',
      heldAt: null,
      kind: 'FLAT',
      basisPoints: null,
      amountPaise: 900_000,
      adjustmentPaise: 100_000,
      paidPaise: 0,
      dueOn: new Date('2026-12-31T00:00:00Z'),
      seatEligibleOn: null,
      replacementEndsOn: null as Date | null,
      needsClientPaid: false,
      events: [],
      liabilities: [],
      joining: { invoiceLines: [], submission: { invoiceLines: [] } },
      ...over,
    });

    beforeEach(() => {
      lineupSubmission.findMany.mockReset();
      lineupSubmission.findMany.mockResolvedValue([lineup()]);
      lineupSubmission.count.mockReset();
      lineupSubmission.count.mockResolvedValue(1);
      lineupSubmission.findFirst.mockReset();
      lineupSubmission.update.mockReset();
      commercialAgreement.findMany.mockReset();
      commercialAgreement.findMany.mockResolvedValue([]);
      vendorPayout.findMany.mockResolvedValue([livePayout()]);
      replacementCase.findMany.mockReset();
      replacementCase.findMany.mockResolvedValue([]);
      // 20:00 UTC on 12 Dec is 13 Dec in India.
      submissionPostInterviewChange.findMany.mockReset();
      submissionPostInterviewChange.findMany.mockResolvedValue([
        {
          submissionId: SUB,
          note: null,
          createdAt: new Date('2026-12-12T20:00:00Z'),
        },
      ]);
      submissionStageChange.findMany.mockReset();
      submissionStageChange.findMany.mockResolvedValue([]);
    });

    /**
     * The two stage-log reads of a page (T-2502), told apart by the `where`: `latestStageMoves` asks per row and stage,
     * `vendorLineupMarks` for the page's submission ids.
     */
    const stageLog = (moves: object[], marks: object[]) =>
      submissionStageChange.findMany.mockImplementation(
        (args: { where: { submissionId?: unknown } }) =>
          Promise.resolve(args.where.submissionId ? marks : moves),
      );
    const page1 = (who: VendorSession = vendor) =>
      service.lineups(who, { page: 1, pageSize: 20 }, NOW);
    const seat1: VendorSession = { ...vendor, isMain: false, userId: 'seat-1' };

    describe('a row the vendor put forward itself keeps its job (T-2502, D-22502)', () => {
      const first = (note: string | null, noteEdits: object[] = []) => [
        {
          submissionId: SUB,
          fromStage: null,
          toStage: 'INTERESTED',
          note,
          noteEdits,
        },
      ];
      const own = first('Submitted by vendor Deepa Staffing.');
      // Closed, filled or unshared: the vendor's visibility rule no longer returns the job.
      beforeEach(() => requirement.findMany.mockResolvedValue([]));

      it.each([
        ['main login', vendor],
        ['recruiter seat', seat1],
      ])('for the %s, with the client name', async (_who, who) => {
        stageLog([], own);
        const shown = lineup();
        shown.requirement.showClientName = true;
        lineupSubmission.findMany.mockResolvedValue([shown]);
        expect((await page1(who)).items[0].job).toEqual({
          title: 'Telecaller',
          code: 12,
          clientName: 'Deepa Textiles',
        });
      });

      it('still masks a confidential client', async () => {
        stageLog([], own);
        expect((await page1()).items[0].job).toEqual({
          title: 'Telecaller',
          code: 12,
          clientName: null,
        });
      });

      it('hides a job staff placed the candidate on and never shared, row by row (T-2396)', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup(),
          lineup({ id: 'sub-2' }),
        ]);
        stageLog([], own);
        const { items } = await page1();
        expect(items[0].job).not.toBeNull();
        expect(items[1].job).toBeNull();
      });

      it('having joined does not count as put forward by the vendor', async () => {
        stageLog(
          [],
          [
            {
              submissionId: SUB,
              fromStage: 'SELECTED',
              toStage: 'JOINED',
              // A later note never counts, whatever it says.
              note: 'Submitted by vendor Deepa Staffing.',
              noteEdits: [],
            },
          ],
        );
        expect((await page1()).items[0].job).toBeNull();
      });

      it.each([['Called by staff'], [null]])(
        'keeps the job after staff edited the vendor’s first note to %j',
        async (note) => {
          stageLog(
            [],
            first(note, [
              { previousNote: 'Submitted by vendor Deepa Staffing.' },
            ]),
          );
          expect((await page1()).items[0].job).not.toBeNull();
        },
      );

      it.each([['Added by hand'], [null]])(
        'stays hidden when staff edit their own first note (%j) to read like a vendor’s',
        async (previousNote) => {
          stageLog(
            [],
            first('Submitted by vendor Deepa Staffing.', [{ previousNote }]),
          );
          expect((await page1()).items[0].job).toBeNull();
        },
      );

      it.each([['Added by hand'], [null]])(
        'is hidden for a staff row whose first note is %j',
        async (note) => {
          stageLog([], first(note));
          expect((await page1()).items[0].job).toBeNull();
        },
      );

      it('reads the marks once per page, by its ids, with the first edit of each note', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup(),
          lineup({ id: 'sub-2' }),
        ]);
        await page1();
        const reads = submissionStageChange.findMany.mock.calls.filter(
          ([args]) => args.where.submissionId,
        );
        expect(reads).toEqual([
          [
            {
              where: {
                submissionId: { in: [SUB, 'sub-2'] },
                OR: [{ fromStage: null }, { toStage: 'JOINED' }],
              },
              distinct: ['submissionId', 'toStage'],
              select: {
                submissionId: true,
                fromStage: true,
                toStage: true,
                note: true,
                noteEdits: {
                  select: { previousNote: true },
                  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                  take: 1,
                },
              },
            },
          ],
        ]);
      });

      it('the writer’s note starts with what the reader looks for', () => {
        expect(vendorSubmitNote('Deepa Staffing')).toBe(
          'Submitted by vendor Deepa Staffing.',
        );
      });
    });

    describe('DOJ after a drop (T-2502, D-22502)', () => {
      const joined = [
        { submissionId: SUB, fromStage: 'SELECTED', toStage: 'JOINED' },
      ];

      it.each([
        ['Joined', 'JOINED', joined, '2026-12-01'],
        ['joined, then dropped', 'DROPPED', joined, '2026-12-01'],
        ['dropped before Joined', 'DROPPED', [], null],
        ['Selected with a planned day', 'SELECTED', [], null],
        ['moved back from Joined to Selected', 'SELECTED', joined, null],
      ])('%s', async (_case, stage, marks, day) => {
        lineupSubmission.findMany.mockResolvedValue([lineup({ stage })]);
        stageLog([], marks);
        expect((await page1()).items[0].joiningDate).toBe(day);
        expect((await page1(seat1)).items[0].joiningDate).toBe(day);
      });

      it('is null for a dropped row whose joining is gone', () => {
        expect(
          lineupJoiningDate({ stage: 'DROPPED', joining: null }, true),
        ).toBeNull();
      });
    });

    it('lists only this vendor’s candidates’ live lineup rows, the same where for the count', async () => {
      await service.lineups(vendor, { page: 1, pageSize: 20, q: 'Dee' }, NOW);
      const args = lineupSubmission.findMany.mock.calls[0][0];
      // A cancelled round never gives the interview date, the same as on the staff lineups (T-2508).
      expect(args.select.interviews).toEqual(LATEST_ROUND);
      expect(args.where).toEqual({
        AND: [
          { candidate: { vendorId: vendor.id } },
          {
            archivedAt: null,
            candidate: { archivedAt: null },
            requirement: { archivedAt: null },
          },
          // The staff rule: a drop by a No show alone is left out (T-2505).
          LINEUP_ROW,
          { candidate: { name: { contains: 'Dee', mode: 'insensitive' } } },
        ],
      });
      expect(lineupSubmission.count).toHaveBeenCalledWith({
        where: args.where,
      });
      // Never a staff, fee or billing column.
      const selected = JSON.stringify(args.select);
      for (const key of [
        'owner',
        'feePaise',
        'invoiceLines',
        'creditDays',
        // The staff owner's remark by reference is internal (T-2480).
        'referenceRemark',
      ])
        expect(selected).not.toContain(key);
      expect(args.select).toMatchObject({
        status: true,
        vendorRemark: true,
        managerRemark: true,
        // EMP ID and last working day come only from the row's own joining (T-2496).
        joining: {
          select: {
            id: true,
            joiningDate: true,
            employeeCode: true,
            lastWorkingDay: true,
          },
        },
      });
    });

    describe('outcome and label filters (T-2515)', () => {
      /** The one text the portal shows (`my-lineups.ts`): how a drop ended, else `lineupOutcomeLabel`. */
      const text = (state: LineupState) => {
        const dropped =
          state.stage === 'DROPPED'
            ? vendorCandidateStatus(
                state.stage,
                state.rejectionReason?.vendorStatus ?? null,
                state.status,
              )
            : null;
        return dropped
          ? VENDOR_CANDIDATE_STATUS_LABEL[dropped]
          : lineupOutcomeLabel(state, STAGE_LABEL[state.stage]);
      };
      const states: LineupState[] = lineupStates().flatMap((state) => [
        { ...state, rejectionReasonId: null, rejectionReason: null },
        ...REJECTION_VENDOR_STATUSES.map((vendorStatus) => ({
          ...state,
          rejectionReasonId: 'reason-1',
          rejectionReason: { vendorStatus },
        })),
      ]);
      const last = (filter: Parameters<typeof vendorLineupsWhere>[1]) =>
        (
          vendorLineupsWhere(vendor, filter) as {
            AND: Prisma.SubmissionWhereInput[];
          }
        ).AND.at(-1)!;

      it('each outcome returns exactly the rows that read so', () => {
        for (const status of POST_INTERVIEW_STATUSES) {
          const where = last({ postInterviewStatus: status });
          for (const state of states) {
            expect(
              matches(where, state),
              `${status} on ${JSON.stringify(state)}`,
            ).toBe(text(state) === POST_INTERVIEW_STATUS_LABEL[status]);
          }
        }
      });

      it('Not interested returns exactly the rows that read so', () => {
        const where = last({ label: 'NOT_INTERESTED' });
        for (const state of states) {
          expect(matches(where, state), JSON.stringify(state)).toBe(
            text(state) === 'Not interested',
          );
        }
      });

      it('Replacement is the staff rule, and every filter stays inside the login’s own rows', () => {
        for (const who of [vendor, seat1]) {
          const all = vendorLineupsWhere(who, {}) as { AND: unknown[] };
          const where = vendorLineupsWhere(who, {
            stage: 'JOINED',
            postInterviewStatus: 'SELECTED',
            label: 'REPLACEMENT',
          }) as { AND: unknown[] };
          expect(where.AND.slice(0, 3)).toEqual(all.AND);
          expect(where.AND).toHaveLength(6);
          expect(where.AND.at(-1)).toEqual(LINEUP_LABEL_WHERE.REPLACEMENT);
        }
      });

      it.each([
        [{ postInterviewStatus: 'HIRED' }, 'Choose an outcome from the list.'],
        [{ label: 'BILLED' }, 'Choose a label from the list.'],
      ])('refuses %j (400)', async (input, message) => {
        const errors = await validate(
          plainToInstance(ListVendorLineupsQuery, input),
        );
        expect(
          errors.flatMap((e) => Object.values(e.constraints ?? {})),
        ).toEqual([message]);
        const good = { postInterviewStatus: 'REJECTED', label: 'REPLACEMENT' };
        expect(
          await validate(plainToInstance(ListVendorLineupsQuery, good)),
        ).toEqual([]);
      });
    });

    it('gives the main login its own payout and payment days, and no client or fee field', async () => {
      const page = await service.lineups(
        vendor,
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(vendorPayout.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { vendorId: vendor.id },
              { joiningId: { in: ['join-1'] } },
              { status: { not: 'CANCELLED' } },
            ],
          },
        }),
      );
      expect(commercialAgreement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { vendorId: vendor.id, voidedAt: null },
        }),
      );
      expect(page.items[0]).toEqual({
        id: SUB,
        candidateId: 'cand-1',
        name: 'Deepa',
        phone: '9876543210',
        currentLocation: 'Pune',
        // The day of its latest outcome change, separate from the interview time (T-2496).
        lineupDate: '2026-12-13',
        interviewAt: '2026-11-20T05:00:00.000Z',
        interviewTimeSet: true,
        // A confidential client's name never leaves the API.
        job: { title: 'Telecaller', code: 12, clientName: null },
        stage: 'JOINED',
        stageLabel: 'Joined',
        status: null,
        postInterviewStatus: 'SELECTED',
        droppedAs: null,
        joiningDate: '2026-12-01',
        employeeCode: 'EMP-42',
        lastWorkingDay: null,
        replacement: false,
        vendorRemark: 'Joined on time',
        managerRemark: 'Billed',
        // Sent by the main login, so the vendor's own company (T-2561).
        reference: 'Deepa Staffing',
        payoutAwaitsInvoice: false,
        payoutPaise: 1_000_000,
        payoutBucket: 'DUE',
        payoutPayablePaise: 1_000_000,
        payoutExpectedPaise: 0,
        payoutWaitsFor: null,
        // The day its payout falls due, 15 days after 16 Dec (T-2496).
        dueOn: '2026-12-31',
        dueInDays: 15,
        paymentDays: 60,
      });
      for (const key of [
        'clientFeePaise',
        'billed',
        'billable',
        'owner',
        'referenceRemark',
      ])
        expect(key in page.items[0]).toBe(false);
      expect(vendorPayout.findMany.mock.calls[0][0].select).toEqual({
        id: true,
        joiningId: true,
        amountPaise: true,
        adjustmentPaise: true,
      });
    });

    it('says how a dropped row ended, as My submissions does (T-2507)', async () => {
      const dropped = { stage: 'DROPPED', joining: null };
      lineupSubmission.findMany.mockResolvedValue([
        lineup({ ...dropped, status: 'REJECTED' }),
        // Selected, then dropped: its Selected outcome must not hide the drop.
        lineup({ ...dropped, status: null }),
        lineup({
          ...dropped,
          status: 'REJECTED',
          rejectionReason: { vendorStatus: 'NOT_INTERESTED' },
        }),
      ]);
      const page = await service.lineups(
        vendor,
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(page.items.map((i) => i.droppedAs)).toEqual([
        'REJECTED',
        'DROPPED',
        'NOT_INTERESTED',
      ]);
    });

    describe('EMP ID, LWD, due day and Replacement (T-2496, D-22496)', () => {
      it('sends the EMP ID and last working day of its own candidate’s joining, read under vendorCandidateScope', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup({
            stage: 'DROPPED',
            joining: {
              id: 'join-1',
              joiningDate: new Date('2026-12-01T00:00:00Z'),
              employeeCode: 'EMP-42',
              lastWorkingDay: new Date('2027-01-31T00:00:00Z'),
            },
          }),
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        // The rows (and so their joinings) are only this vendor's own candidates; no other joining is read.
        expect(lineupSubmission.findMany.mock.calls[0][0].where.AND[0]).toEqual(
          { candidate: { vendorId: vendor.id } },
        );
        expect(page.items[0]).toMatchObject({
          employeeCode: 'EMP-42',
          lastWorkingDay: '2027-01-31',
        });
      });

      it('has no EMP ID or last working day before a joining or before they are recorded', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup({ stage: 'SELECTED', joining: null }),
          lineup({
            id: 'sub-2',
            joining: {
              id: 'join-2',
              joiningDate: new Date('2026-12-01T00:00:00Z'),
              employeeCode: null,
              lastWorkingDay: null,
            },
          }),
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        for (const item of page.items)
          expect(item).toMatchObject({
            employeeCode: null,
            lastWorkingDay: null,
          });
      });

      it('gives the main login no due day with no live payout, and negative days when overdue', async () => {
        vendorPayout.findMany.mockResolvedValue([]);
        let page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(page.items[0]).toMatchObject({
          payoutPaise: null,
          dueOn: null,
          dueInDays: null,
        });
        vendorPayout.findMany.mockResolvedValue([
          livePayout({ dueOn: new Date('2026-12-14T00:00:00Z') }),
        ]);
        page = await service.lineups(vendor, { page: 1, pageSize: 20 }, NOW);
        expect(page.items[0]).toMatchObject({
          dueOn: '2026-12-14',
          dueInDays: -2,
        });
      });

      it.each([
        ['waits for the client', { needsClientPaid: true }, 'EXPECTED'],
        ['is on hold', { heldAt: new Date('2026-12-10T06:00:00Z') }, 'HELD'],
      ])(
        'gives a payout that %s its Payouts status and no due day (T-2507)',
        async (_name, over, bucket) => {
          vendorPayout.findMany.mockResolvedValue([
            livePayout({ dueOn: new Date('2026-12-01T00:00:00Z'), ...over }),
          ]);
          const page = await service.lineups(
            vendor,
            { page: 1, pageSize: 20 },
            NOW,
          );
          expect(page.items[0]).toMatchObject({
            payoutPaise: 1_000_000,
            payoutBucket: bucket,
            dueOn: null,
            dueInDays: null,
          });
        },
      );

      it('gives a paid payout no due day, so it never reads as overdue, but keeps the amount', async () => {
        vendorPayout.findMany.mockResolvedValue([
          livePayout({
            adjustmentPaise: 50_000,
            paidPaise: 950_000,
            status: 'PAID',
            dueOn: new Date('2026-12-01T00:00:00Z'),
          }),
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(page.items[0]).toMatchObject({
          payoutPaise: 950_000,
          dueOn: null,
          dueInDays: null,
          paymentDays: 60,
        });
      });

      it('gives a recruiter seat no due day and reads no payout, but the EMP ID, LWD and Replacement', async () => {
        replacementCase.findMany.mockResolvedValue([
          { originalJoiningId: 'join-1' },
        ]);
        const seat = { ...vendor, isMain: false, userId: 'seat-1' };
        const page = await service.lineups(
          seat,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(vendorPayout.findMany).not.toHaveBeenCalled();
        expect(page.items[0]).toMatchObject({
          payoutPaise: null,
          dueOn: null,
          dueInDays: null,
          employeeCode: 'EMP-42',
          replacement: true,
        });
      });

      it('labels a replaced joining (a case not cancelled) with no fee or money key', async () => {
        replacementCase.findMany.mockResolvedValue([
          { originalJoiningId: 'join-1' },
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(replacementCase.findMany).toHaveBeenCalledWith({
          where: {
            originalJoiningId: { in: ['join-1'] },
            status: { not: 'CANCELLED' },
          },
          select: { originalJoiningId: true },
          take: 1,
        });
        expect(page.items[0].replacement).toBe(true);
        for (const key of [
          'clientFeePaise',
          'vendorPayoutPaise',
          'billed',
          'billable',
        ])
          expect(key in page.items[0]).toBe(false);
      });

      it('reads no replacement case for a page with no joining', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup({ stage: 'SELECTED', joining: null }),
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(replacementCase.findMany).not.toHaveBeenCalled();
        expect(page.items[0].replacement).toBe(false);
      });
    });

    describe('Date (T-2496, D-22496)', () => {
      it('dates a row by its latest outcome change over the page’s own rows', async () => {
        submissionStageChange.findMany.mockResolvedValue([
          { submissionId: SUB, createdAt: new Date('2026-12-09T05:00:00Z') },
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(submissionPostInterviewChange.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { submissionId: { in: [SUB] } } }),
        );
        expect(submissionStageChange.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              OR: [
                {
                  submissionId: SUB,
                  toStage: 'JOINED',
                  OR: [{ fromStage: null }, { fromStage: { not: 'JOINED' } }],
                },
              ],
            },
          }),
        );
        // The outcome change wins over the earlier stage move.
        expect(page.items[0].lineupDate).toBe('2026-12-13');
      });

      it('falls back to the latest move into the current stage with no outcome', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup({
            stage: 'SELECTED',
            postInterviewStatus: null,
            joining: null,
          }),
        ]);
        submissionStageChange.findMany.mockResolvedValue([
          { submissionId: SUB, createdAt: new Date('2026-12-09T05:00:00Z') },
        ]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        // No outcome, so no outcome change is read.
        expect(submissionPostInterviewChange.findMany).not.toHaveBeenCalled();
        expect(page.items[0].lineupDate).toBe('2026-12-09');
      });

      it('has no Date with neither an outcome change nor a stage move', async () => {
        submissionPostInterviewChange.findMany.mockResolvedValue([]);
        const page = await service.lineups(
          vendor,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(page.items[0].lineupDate).toBeNull();
      });

      it('gives a recruiter seat the Date of its own rows too', async () => {
        const seat = { ...vendor, isMain: false, userId: 'seat-1' };
        const page = await service.lineups(
          seat,
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(page.items[0].lineupDate).toBe('2026-12-13');
      });

      it('reads no Date for an empty page', async () => {
        lineupSubmission.findMany.mockResolvedValue([]);
        lineupSubmission.count.mockResolvedValue(0);
        await service.lineups(vendor, { page: 1, pageSize: 20 }, NOW);
        expect(submissionPostInterviewChange.findMany).not.toHaveBeenCalled();
        expect(submissionStageChange.findMany).not.toHaveBeenCalled();
      });
    });

    it('sends the status within the stage, so a Dropped / Not interested row can be named (T-2484)', async () => {
      lineupSubmission.findMany.mockResolvedValue([
        lineup({
          stage: 'DROPPED',
          status: 'NOT_INTERESTED',
          postInterviewStatus: 'REJECTED',
          joining: null,
        }),
      ]);
      const page = await service.lineups(
        vendor,
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(page.items[0]).toMatchObject({
        stage: 'DROPPED',
        status: 'NOT_INTERESTED',
        postInterviewStatus: 'REJECTED',
      });
    });

    describe('Reference and a payout that waits for the invoice (T-2561, D-22561)', () => {
      const sentBy = (
        submittedByVendorUser: { isMain: boolean; name: string | null } | null,
      ) =>
        lineup({ candidate: { ...lineup().candidate, submittedByVendorUser } });

      it.each([
        [
          'the seat that sent it',
          { isMain: false, name: 'Deepa Seat' },
          'Deepa Seat',
        ],
        [
          'the company for the main login',
          { isMain: true, name: null },
          'Deepa Staffing',
        ],
        [
          'the company for a main login with a name',
          { isMain: true, name: 'Deepa Main' },
          'Deepa Staffing',
        ],
        [
          'the company for a seat with a blank name',
          { isMain: false, name: ' ' },
          'Deepa Staffing',
        ],
        ['the company when no login sent it', null, 'Deepa Staffing'],
      ])('names %s', async (_who, login, reference) => {
        lineupSubmission.findMany.mockResolvedValue([sentBy(login)]);
        expect((await page1()).items[0].reference).toBe(reference);
        expect((await page1(seat1)).items[0].reference).toBe(reference);
      });

      it('reads no staff person: only the vendor login’s kind and name', async () => {
        await page1();
        const { select } = lineupSubmission.findMany.mock.calls[0][0];
        expect(select.candidate.select).toEqual({
          id: true,
          name: true,
          phone: true,
          currentLocation: true,
          vendor: { select: { payoutDays: true } },
          submittedByVendorUser: { select: { isMain: true, name: true } },
        });
        for (const key of ['owner', 'referenceRemark', 'pickedBy'])
          expect(key in select).toBe(false);
      });

      it('says so for the main login while there is no payout, with no amount, fee or confidential client', async () => {
        vendorPayout.findMany.mockResolvedValue([]);
        joining.findMany
          .mockResolvedValueOnce([{ id: 'join-1' }])
          .mockResolvedValueOnce([]);
        const [item] = (await page1()).items;
        expect(item).toMatchObject({
          payoutAwaitsInvoice: true,
          payoutPaise: null,
          payoutBucket: null,
          payoutExpectedPaise: null,
        });
        expect(JSON.stringify(item)).not.toMatch(
          /Deepa Textiles|basisPoints|fee/i,
        );
      });

      it('is false for a row before a joining and for a seat, which reads none', async () => {
        lineupSubmission.findMany.mockResolvedValue([
          lineup({ stage: 'SELECTED', joining: null }),
        ]);
        expect((await page1()).items[0].payoutAwaitsInvoice).toBe(false);
        lineupSubmission.findMany.mockResolvedValue([lineup()]);
        joining.findMany.mockResolvedValue([{ id: 'join-1' }]);
        expect((await page1(seat1)).items[0].payoutAwaitsInvoice).toBe(false);
        expect(joining.findMany).not.toHaveBeenCalled();
      });
    });

    it('takes the payment days from the agreement version in force on the joining day', async () => {
      commercialAgreement.findMany.mockResolvedValue([
        { effectiveFrom: new Date('2026-11-01T00:00:00Z'), payoutDays: 30 },
        { effectiveFrom: new Date('2026-12-05T00:00:00Z'), payoutDays: 15 },
      ]);
      const page = await service.lineups(
        vendor,
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(page.items[0].paymentDays).toBe(30);
    });

    it('has no payout before a joining, hides the job it may not see and the DOJ before Joined', async () => {
      lineupSubmission.findMany.mockResolvedValue([
        lineup({ stage: 'SELECTED', joining: null, interviews: [] }),
      ]);
      requirement.findMany.mockResolvedValue([]);
      const page = await service.lineups(
        vendor,
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(page.items[0]).toMatchObject({
        job: null,
        joiningDate: null,
        interviewAt: null,
        interviewTimeSet: true,
        payoutPaise: null,
        paymentDays: 60,
      });
      expect(vendorPayout.findMany).not.toHaveBeenCalled();
    });

    it('gives a recruiter seat only what it added, and reads no payout or terms for it', async () => {
      const seat = { ...vendor, isMain: false, userId: 'seat-1' };
      const page = await service.lineups(seat, { page: 1, pageSize: 20 }, NOW);
      expect(lineupSubmission.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        candidate: { vendorId: vendor.id, submittedByVendorUserId: 'seat-1' },
      });
      expect(vendorPayout.findMany).not.toHaveBeenCalled();
      expect(commercialAgreement.findMany).not.toHaveBeenCalled();
      expect(page.items[0]).toMatchObject({
        payoutPaise: null,
        paymentDays: null,
      });
    });

    it('returns an empty page without reading money', async () => {
      lineupSubmission.findMany.mockResolvedValue([]);
      lineupSubmission.count.mockResolvedValue(0);
      const page = await service.lineups(
        vendor,
        { page: 3, pageSize: 20 },
        NOW,
      );
      expect(page).toEqual({ items: [], total: 0, page: 3, pageSize: 20 });
      expect(vendorPayout.findMany).not.toHaveBeenCalled();
      expect(commercialAgreement.findMany).not.toHaveBeenCalled();
    });

    it('writes only its own vendorRemark on its own live submission, never the staff remark (T-2480)', async () => {
      lineupSubmission.findFirst.mockResolvedValue({ id: SUB });
      await service.setReferenceRemark(vendor, SUB, { remark: 'Joined' });
      expect(lineupSubmission.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: SUB },
            { candidate: { vendorId: vendor.id } },
            {
              archivedAt: null,
              candidate: { archivedAt: null },
              requirement: { archivedAt: null },
            },
          ],
        },
        select: { id: true },
      });
      expect(lineupSubmission.update).toHaveBeenCalledWith({
        where: { id: SUB },
        data: { vendorRemark: 'Joined' },
      });
    });

    it('clears the remark with null', async () => {
      lineupSubmission.findFirst.mockResolvedValue({ id: SUB });
      await service.setReferenceRemark(vendor, SUB, { remark: null });
      expect(lineupSubmission.update).toHaveBeenCalledWith({
        where: { id: SUB },
        data: { vendorRemark: null },
      });
    });

    it('answers 404 for another vendor’s submission and writes nothing', async () => {
      lineupSubmission.findFirst.mockResolvedValue(null);
      await expect(
        service.setReferenceRemark(vendor, SUB, { remark: 'x' }),
      ).rejects.toThrow(NotFoundException);
      expect(lineupSubmission.update).not.toHaveBeenCalled();
    });
  });
});
