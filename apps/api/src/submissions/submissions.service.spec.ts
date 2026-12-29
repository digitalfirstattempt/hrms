import { matchesRow } from '../common/vendor-scope-spec.js';
import { recruiterRows } from '../common/vendor-scope-spec.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  NOT_JOINING_CONFIRMER,
  STAGE_LABEL,
  notInterestedMessage,
  POSITION_OUTCOMES,
  type PositionOutcome,
  type Role,
  type Stage,
} from '@fa/shared';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import {
  candidateWriteScope,
  partnerSubmissionScope,
  joiningWorkScope,
  submissionScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  positionOutcomeWhere,
  positionScope,
} from '../requirements/position-counts.js';
import { MAIL_SEND_FAILED } from '../mail/mail.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import {
  ALREADY_SUBMITTED,
  CANDIDATE_JOINED,
  CLIENT_ARCHIVED,
  MOVED_MEANWHILE,
  NO_CANDIDATE,
  NO_JOINING_DATE,
  NO_REQUIREMENT,
  NOT_APPROVED,
  NOT_OPEN,
  NO_STAGE_CHANGE,
  SAME_JOB_BLOCK_DAYS,
  SubmissionsService,
  sameJobBlock,
} from './submissions.service.js';
import {
  INTERVIEW_DETAILS_NEED_TIME,
  notOutcomeDecider,
  notJoiningConfirmer,
  notStageDecider,
} from './submission-messages.js';
import { scheduleRound } from '../interviews/schedule-round.js';
import {
  clientFormRequired,
  takeClientFormForMove,
} from '../interviews/client-form-check.js';
import { closeInterviewOnMove } from './interview-completed-move.js';
import { CUSTOM_STAGE_GONE, CUSTOM_STAGE_OTHER_STAGE } from './stage-move.js';
import { CUSTOM_STAGE_NOT_FOUND } from '../pipeline-config/custom-stages.service.js';
import { CLIENT_CUSTOM_FIELD_SELECT } from '../clients/client-custom-field-select.js';
import { assertOutcomeDecider } from './change-stage.js';
import { notifyReuse } from './reuse-notice.js';
import {
  assertWithinSeatCap,
  assertWithinVendorCaps,
} from '../vendors/vendor-caps.js';
import { addDays, indiaDay } from '../common/date-only.js';
import {
  DROP_DATE_IN_FUTURE,
  DROP_DATE_NOT_DROPPED,
  INTERVIEW_TIME_REQUIRED,
  NO_REJECTION_REASON,
  NO_SUBMISSION,
  statusNotInStage,
} from './submission-messages.js';

// Only the database read is stubbed; the real rules run in pipeline-config/pipeline-rules.spec.ts and the e2e specs (T-836).
// These specs check that the service calls it with the right move and stops when it refuses.
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../pipeline-config/pipeline-rules.js')
  >()),
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));

// Booking a round is tested in interviews/schedule-round.spec.ts; here only the call with the submission (T-2356).
vi.mock('../interviews/schedule-round.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../interviews/schedule-round.js')>()),
  scheduleRound: vi.fn().mockResolvedValue('interview-1'),
}));

// The rule itself is in interviews/client-form-check.spec.ts; here only the call before the move (T-2535).
vi.mock('../interviews/client-form-check.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../interviews/client-form-check.js')
  >()),
  takeClientFormForMove: vi.fn().mockResolvedValue(undefined),
}));

// The vendor caps and the reuse notice have their own specs; here only the calls the service makes (r2-16).
vi.mock('../vendors/vendor-caps.js', () => ({
  assertWithinVendorCaps: vi.fn().mockResolvedValue(undefined),
  assertWithinSeatCap: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./interview-completed-move.js', () => ({
  closeInterviewOnMove: vi.fn(),
}));
vi.mock('./reuse-notice.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reuse-notice.js')>()),
  notifyReuse: vi.fn().mockResolvedValue(undefined),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CANDIDATE = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const REQUIREMENT = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';
const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
});

const ACTIVE = {
  archivedAt: null,
  candidate: { archivedAt: null },
  requirement: { archivedAt: null },
};

/** A JD with an approved 90-day replacement promise (T-2055). */
const JOINED_JD = {
  approvalStatus: 'APPROVED',
  feePaise: null,
  feePercentBp: null,
  replacementDays: 90,
};

describe('SubmissionsService', () => {
  const stageRules = vi.fn();
  const CREATED = new Date('2026-10-09T10:00:00Z');
  const MOVED = new Date('2026-10-10T08:30:00Z');
  const row = (stage: Stage = 'INTERESTED', moved: Date[] = [MOVED]) => ({
    id: SUBMISSION,
    stage,
    postInterviewStatus: null,
    createdAt: CREATED,
    candidate: {
      id: CANDIDATE,
      code: 12,
      name: 'Deepa',
      currentCompany: null,
      vendor: null as { id: string; code: number; name: string } | null,
      email: 'deepa@example.com',
      education: 'B.Com',
      experienceMonths: 0,
      dateOfBirth: new Date('2000-03-31T00:00:00Z'),
    },
    requirement: {
      id: REQUIREMENT,
      code: 3,
      title: 'Telecaller',
      // Run by OTHER with no onboarding owner named, so OTHER confirms Joined (T-2363).
      client: {
        id: OTHER,
        name: 'Deepa Textiles',
        managerId: OTHER,
        manager: { id: OTHER, name: 'Deepa Manager', archivedAt: null },
        onboardingOwner: null,
        agency: { onboardingOwner: null },
      },
    },
    owner: { id: ME, name: 'Deepa' },
    _count: { stageChanges: 0 },
    stageChanges: moved.map((createdAt) => ({ createdAt })),
    stageRequests: [] as unknown[],
    interviews: [] as { id: string }[],
  });

  let prisma: {
    pipelineStageRule: { findMany: ReturnType<typeof vi.fn> };
    submission: Record<
      'findMany' | 'count' | 'findFirst' | 'findUnique' | 'create',
      ReturnType<typeof vi.fn>
    >;
    submissionStageChange: Record<
      'findMany' | 'count' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    submissionStageChangeNoteEdit: Record<
      'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    candidateContact: { findFirst: ReturnType<typeof vi.fn> };
    customField: { findMany: ReturnType<typeof vi.fn> };
    joining: { findUnique: ReturnType<typeof vi.fn> };
    requirement: { findFirst: ReturnType<typeof vi.fn> };
    user: { findFirst: ReturnType<typeof vi.fn> };
    rejectionReason: { findFirst: ReturnType<typeof vi.fn> };
    pipelineCustomStage: { findFirst: ReturnType<typeof vi.fn> };
    requirementAssignment: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    interview: { findMany: ReturnType<typeof vi.fn> };
    pipelineStageRule: { findMany: ReturnType<typeof vi.fn> };
    $queryRaw: ReturnType<typeof vi.fn>;
    submission: {
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    user: {
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
    submissionStageChange: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    stageChangeRequest: { findFirst: ReturnType<typeof vi.fn> };
    joining: {
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    vendorPayout: Record<
      'findMany' | 'findFirst' | 'updateMany',
      ReturnType<typeof vi.fn>
    >;
    vendorPayoutLiability: { findMany: ReturnType<typeof vi.fn> };
    incentive: { findMany: ReturnType<typeof vi.fn> };
  };
  let service: SubmissionsService;
  /** The read behind `canMove` (T-2513), apart from the list's own reads; every row is movable unless a test says so. */
  type MovableRead = {
    where: { AND: [{ id: { in: string[] } }, ...object[]] };
  };
  let movable: ReturnType<
    typeof vi.fn<(args: MovableRead) => Promise<{ id: string }[]>>
  >;
  /** What the service gets: `prisma` with the `canMove` read sent to `movable`. */
  let reads: typeof prisma;
  const isMovableRead = (args: {
    select?: Record<string, unknown>;
    where?: { AND?: { id?: { in?: string[] } }[] };
  }) =>
    JSON.stringify(args.select) === '{"id":true}' &&
    Array.isArray(args.where?.AND?.[0]?.id?.in);

  beforeEach(() => {
    movable = vi.fn((args: MovableRead) =>
      Promise.resolve(args.where.AND[0].id.in.map((id) => ({ id }))),
    );
    tx = {
      // A drop reads the rounds still to come (T-2560): none.
      interview: { findMany: vi.fn().mockResolvedValue([]) },
      pipelineStageRule: { findMany: stageRules },
      // The filled rule (T-887) finds no live requirement row here, so it does nothing.
      $queryRaw: vi.fn().mockResolvedValue([]),
      submission: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        // The Joined notice (T-911) reads who to tell; nobody here.
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          owner: {
            agencyId: '00000000-0000-4000-8000-000000000001',
            id: 'o',
            role: 'RECRUITER',
            reportsTo: null,
          },
          candidate: { name: 'Deepa', vendorId: null },
          requirement: {
            assignments: [],
            covers: [],
            client: {
              name: 'Acme',
              managerId: 'm',
              manager: { reportsTo: null },
              onboardingOwner: null,
              agency: { onboardingOwner: null },
            },
          },
        }),
      },
      user: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Deepa' }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      submissionStageChange: {
        create: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      // A move closes a pending stage-change request asked from the old stage (T-816).
      stageChangeRequest: { findFirst: vi.fn().mockResolvedValue(null) },
      // The vendor payout sync (T-702) looks for the joining of a candidate moved to Joined.
      joining: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
        // The joining's status days follow the stage (T-2061).
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      }, // A move to Joined undoes an earlier drop (T-2546): nothing was held or cut here.
      vendorPayout: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      vendorPayoutLiability: { findMany: vi.fn().mockResolvedValue([]) },
      incentive: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      submission: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row()),
        // Who confirms Joined (T-2363): the client of `row`, never joined before.
        findUnique: vi.fn().mockResolvedValue({
          joining: null,
          requirement: { client: row().requirement.client },
          _count: { stageChanges: 0 },
        }),
        create: vi.fn().mockResolvedValue(row('INTERESTED', [CREATED])),
      },
      user: { findFirst: vi.fn().mockResolvedValue(null) },
      rejectionReason: { findFirst: vi.fn().mockResolvedValue(null) },
      pipelineCustomStage: { findFirst: vi.fn().mockResolvedValue(null) },
      // Who may log a call on a partner application (T-2474): nobody is put on the job here.
      requirementAssignment: { findMany: vi.fn().mockResolvedValue([]) },
      submissionStageChange: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      submissionStageChangeNoteEdit: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      candidate: {
        findFirst: vi.fn().mockResolvedValue({ id: CANDIDATE, vendorId: null }),
      },
      candidateContact: { findFirst: vi.fn().mockResolvedValue(null) },
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      pipelineStageRule: { findMany: stageRules.mockResolvedValue([]) },
      joining: {
        findUnique: vi.fn().mockResolvedValue({ id: 'joining-1' }),
      },
      requirement: {
        findFirst: vi.fn().mockResolvedValue({
          id: REQUIREMENT,
          status: 'OPEN',
          approvalStatus: 'APPROVED',
          client: { archivedAt: null, requiredSubmissionFields: [] },
        }),
      },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    reads = Object.create(prisma) as typeof prisma;
    Object.defineProperty(reads, 'submission', {
      get: () =>
        Object.assign(Object.create(prisma.submission) as object, {
          findMany: (args: Parameters<typeof isMovableRead>[0]) =>
            isMovableRead(args)
              ? movable(args as unknown as MovableRead)
              : (prisma.submission.findMany as (a: unknown) => unknown)(args),
        }),
    });
    service = new SubmissionsService(
      reads as unknown as PrismaService,
      { assertNoRequiredQuestions: vi.fn() } as unknown as PrescreeningService,
      {} as FeeRevisionsService,
      { get: vi.fn().mockResolvedValue(30) } as never,
    );
  });

  /** What a Recruiter reads: their own rows, and the vendor rows of their jobs (T-2486a). */
  const MINE = recruiterRows(ME, as('RECRUITER').agencyId);

  describe('list', () => {
    it('pages one stage of the caller’s submissions, most recently changed first', async () => {
      const page = await service.list(as('RECRUITER'), {
        stage: 'SCREENING',
        q: 'deepa',
        page: 2,
        pageSize: 10,
      });
      const where = {
        AND: [MINE, ACTIVE, { stage: 'SCREENING' }, submissionSearch('deepa')],
      };
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.submission.count).toHaveBeenCalledWith({ where });
      expect(page).toEqual({
        items: [
          {
            id: SUBMISSION,
            stage: 'INTERESTED',
            postInterviewStatus: null,
            postInterviewNote: null,
            hasInterviewRound: false,
            stageSince: MOVED.toISOString(),
            createdAt: CREATED.toISOString(),
            candidate: {
              id: CANDIDATE,
              code: 12,
              name: 'Deepa',
              currentCompany: null,
              vendor: null,
            },
            requirement: {
              id: REQUIREMENT,
              code: 3,
              title: 'Telecaller',
              client: { id: OTHER, name: 'Deepa Textiles' },
            },
            owner: { id: ME, name: 'Deepa' },
            pendingRequest: null,
            joiningConfirmer: { id: OTHER, name: 'Deepa Manager' },
            confirmsJoined: false,
            stageApprover: { id: OTHER, name: 'Deepa Manager' },
            decidesStage: false,
            canMove: true,
            joiningDate: null,
            hasJoined: false,
            clientFieldAnswers: [],
            missingCandidateDetails: [],
            // A staff submission has no call status and nobody may log one (T-2474).
            callStatus: null,
            callStatusAt: null,
            callStatusBy: null,
            pickedBy: null,
            pickedAt: null,
            canLogCall: false,
          },
        ],
        total: 1,
        page: 2,
        pageSize: 10,
      });
    });

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      'gives a %s the selected candidates they may schedule a joining for, never more (T-2486ab)',
      async (role) => {
        const caller = { ...as(role), reportsToId: OTHER };
        for (const over of [{}, { origin: 'VENDOR' as const }]) {
          prisma.submission.findMany.mockClear();
          await service.list(caller, {
            needsJoining: true,
            page: 1,
            pageSize: 6,
            ...over,
          });
          const { where } = prisma.submission.findMany.mock.calls[0]![0];
          expect(where.AND.slice(0, 3)).toEqual([
            joiningWorkScope(caller),
            ACTIVE,
            { stage: 'SELECTED', joining: { is: null } },
          ]);
          expect(prisma.submission.count).toHaveBeenCalledWith({ where });
        }
      },
    );

    it('keeps the read scope without needsJoining', async () => {
      await service.list(as('TL'), {
        needsJoining: false,
        stage: 'SELECTED',
        page: 1,
        pageSize: 6,
      });
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [submissionScope(as('TL')), ACTIVE, { stage: 'SELECTED' }],
          },
        }),
      );
    });

    it('tells each caller who confirms Joined and whether it is them (T-2363)', async () => {
      const [asManager] = (
        await service.list(
          { ...as('MANAGER'), id: OTHER },
          {
            page: 1,
            pageSize: 20,
          },
        )
      ).items;
      expect(asManager.confirmsJoined).toBe(true);
      const [asOwner] = (
        await service.list(as('BOSS'), { page: 1, pageSize: 20 })
      ).items;
      expect(asOwner).toMatchObject({
        confirmsJoined: true,
        joiningConfirmer: { id: OTHER, name: 'Deepa Manager' },
      });
      const named = row();
      named.requirement.client = {
        ...named.requirement.client,
        onboardingOwner: {
          id: ME,
          name: 'Deepa Lead',
          role: 'TL',
          reportsToId: OTHER,
          archivedAt: null,
        },
      } as never;
      prisma.submission.findMany.mockResolvedValueOnce([named]);
      const [asTl] = (await service.list(as('TL'), { page: 1, pageSize: 20 }))
        .items;
      expect(asTl).toMatchObject({
        confirmsJoined: true,
        joiningConfirmer: { id: ME, name: 'Deepa Lead' },
        // The client brief keeps only its id and name.
        requirement: { client: { id: OTHER, name: 'Deepa Textiles' } },
      });
      expect(Object.keys(asTl.requirement.client)).toEqual(['id', 'name']);
    });

    it('tells each caller who decides Selected and Dropped and whether it is them (T-2516)', async () => {
      const read = async (caller: ReturnType<typeof as>) =>
        (await service.list(caller, { page: 1, pageSize: 20 })).items[0];
      const stageApprover = { id: OTHER, name: 'Deepa Manager' };
      for (const [caller, decidesStage] of [
        [{ ...as('MANAGER'), id: OTHER }, true],
        [as('BOSS'), true],
        [as('TL'), false],
        [as('RECRUITER'), false],
      ] as const) {
        expect(await read(caller), caller.role).toMatchObject({
          stageApprover,
          decidesStage,
        });
      }
      // An archived Manager decides nothing: the Owner is asked.
      const orphan = row();
      orphan.requirement.client.manager.archivedAt = new Date() as never;
      prisma.submission.findMany.mockResolvedValueOnce([orphan]);
      expect((await read(as('TL')))?.stageApprover).toBeNull();
    });

    describe('canMove and joiningDate (T-2513)', () => {
      it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
        'asks the write scope once for the page’s rows of a %s',
        async (role) => {
          const [item] = (
            await service.list(as(role), { page: 1, pageSize: 20 })
          ).items;
          expect(item?.canMove).toBe(true);
          expect(movable).toHaveBeenCalledTimes(1);
          expect(movable).toHaveBeenCalledWith({
            where: {
              AND: [
                { id: { in: [SUBMISSION] } },
                submissionWriteScope(as(role)),
                LIVE_SUBMISSION,
              ],
            },
            select: { id: true },
          });
        },
      );

      it('is false on a row the caller may only read', async () => {
        movable.mockResolvedValueOnce([]);
        const [item] = (
          await service.list(as('RECRUITER'), { page: 1, pageSize: 20 })
        ).items;
        expect(item?.canMove).toBe(false);
        movable.mockResolvedValueOnce([]);
        expect(
          (await service.findOne(as('RECRUITER'), SUBMISSION)).canMove,
        ).toBe(false);
      });

      it('reads nothing more for an empty page', async () => {
        prisma.submission.findMany.mockResolvedValueOnce([]);
        await service.list(as('TL'), { page: 9, pageSize: 20 });
        expect(movable).not.toHaveBeenCalled();
      });

      it('sends the joining date as a business day, and not the joining itself', async () => {
        prisma.submission.findMany.mockResolvedValueOnce([
          { ...row(), joining: { joiningDate: new Date('2026-11-30') } },
        ]);
        const [item] = (
          await service.list(as('BOSS'), { page: 1, pageSize: 20 })
        ).items;
        expect(item?.joiningDate).toBe('2026-11-30');
        expect(item).not.toHaveProperty('joining');
      });

      it('says whether the candidate joined before, from the stage log, and not the count (T-2541)', async () => {
        prisma.submission.findMany.mockResolvedValueOnce([
          row(),
          { ...row(), _count: { stageChanges: 2 } },
        ]);
        const { items } = await service.list(as('BOSS'), {
          page: 1,
          pageSize: 20,
        });
        expect(items.map((i) => i.hasJoined)).toEqual([false, true]);
        expect(items[1]).not.toHaveProperty('_count');
        expect(
          prisma.submission.findMany.mock.calls[0]?.[0].select._count,
        ).toEqual({
          select: { stageChanges: { where: { toStage: 'JOINED' } } },
        });
      });
    });

    it('falls back to the creation time when a row has no stage log', async () => {
      prisma.submission.findMany.mockResolvedValueOnce([row('SELECTED', [])]);
      const page = await service.list(as('BOSS'), { page: 1, pageSize: 20 });
      expect(page.items[0].stageSince).toBe(CREATED.toISOString());
    });

    describe('position-count bucket (T-2493, D-22493)', () => {
      const MANAGER = { ...as('MANAGER'), id: OTHER };
      const bucketWhere = (
        caller: ReturnType<typeof as>,
        outcome: PositionOutcome,
      ) => ({
        AND: [
          submissionScope(caller),
          LIVE_SUBMISSION,
          { requirementId: REQUIREMENT },
          positionOutcomeWhere(outcome),
        ],
      });

      it.each(
        POSITION_OUTCOMES.flatMap((outcome) => [
          ['RECRUITER', as('RECRUITER'), outcome] as const,
          ['MANAGER', MANAGER, outcome] as const,
        ]),
      )(
        'a %s reads the %s bucket of one requirement in rows and total',
        async (_role, caller, outcome) => {
          await service.list(caller, {
            requirementId: REQUIREMENT,
            outcome,
            page: 1,
            pageSize: 20,
          });
          const where = bucketWhere(caller, outcome);
          expect(prisma.submission.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where }),
          );
          expect(prisma.submission.count).toHaveBeenCalledWith({ where });
        },
      );

      it.each([
        ['RECRUITER', as('RECRUITER'), MINE],
        ['MANAGER', MANAGER, { requirement: { client: { managerId: OTHER } } }],
      ] as const)(
        'a %s list uses the very scope terms of the requirement counts',
        async (_role, caller, own) => {
          await service.list(caller, {
            requirementId: REQUIREMENT,
            outcome: 'selected',
            page: 1,
            pageSize: 20,
          });
          const { where } = prisma.submission.count.mock.calls[0]![0] as {
            where: { AND: unknown[] };
          };
          // The counts group by `positionScope(caller)` (requirements.service.spec.ts): the list holds both terms.
          for (const term of positionScope(caller))
            expect(where.AND).toContainEqual(term);
          expect(where.AND).toContainEqual(own);
        },
      );

      it('an empty bucket returns no items and total 0', async () => {
        prisma.submission.findMany.mockResolvedValueOnce([]);
        prisma.submission.count.mockResolvedValueOnce(0);
        const page = await service.list(as('RECRUITER'), {
          requirementId: REQUIREMENT,
          outcome: 'joined',
          page: 1,
          pageSize: 20,
        });
        expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
      });

      it('aligned adds no stage term: the whole live list of the requirement', async () => {
        await service.list(as('RECRUITER'), {
          requirementId: REQUIREMENT,
          outcome: 'aligned',
          page: 1,
          pageSize: 20,
        });
        expect(prisma.submission.count).toHaveBeenCalledWith({
          where: {
            AND: [MINE, ACTIVE, { requirementId: REQUIREMENT }, {}],
          },
        });
      });

      it('without an outcome no bucket term is added', async () => {
        await service.list(as('RECRUITER'), {
          requirementId: REQUIREMENT,
          page: 1,
          pageSize: 20,
        });
        expect(prisma.submission.count).toHaveBeenCalledWith({
          where: {
            AND: [MINE, ACTIVE, { requirementId: REQUIREMENT }],
          },
        });
      });
    });

    describe('vendor submissions (Partner applications, T-2359)', () => {
      const VENDOR = { candidate: { vendorId: { not: null } } };
      const VENDOR_ID = '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f';
      // A TL or Recruiter also reads the partner rows of a job they are put on (T-2483, D-22483).
      const ASSIGNED = {
        requirement: {
          assignments: { some: { userId: ME } },
          covers: { none: { status: 'ACTIVE', toUserId: ME } },
          client: { agencyId: as('RECRUITER').agencyId },
        },
      };
      const RECRUITER_PARTNER = { OR: [{ ownerId: ME }, ASSIGNED] };
      const listVendor = (role: Role, extra: object = {}) =>
        service.list(as(role), {
          origin: 'VENDOR',
          page: 1,
          pageSize: 20,
          ...extra,
        });
      const whereOf = () =>
        (prisma.submission.findMany.mock.calls[0][0] as { where: unknown })
          .where;

      it('a Recruiter lists only the vendor submissions they own, the same where for rows and count', async () => {
        const page = await listVendor('RECRUITER');
        const where = { AND: [RECRUITER_PARTNER, ACTIVE, VENDOR] };
        expect(whereOf()).toEqual(where);
        expect(prisma.submission.count).toHaveBeenCalledWith({ where });
        expect(page.page).toBe(1);
        expect(page.pageSize).toBe(20);
      });

      it.each(['RECRUITER', 'TL', 'MANAGER', 'BOSS'] as const)(
        "the board's Sent by vendors filter only narrows a %s's own board (T-2508)",
        async (role) => {
          await listVendor(role, { pipeline: true, callStatus: 'NOT_CALLED' });
          const where = { AND: [submissionScope(as(role)), ACTIVE, VENDOR] };
          expect(whereOf()).toEqual(where);
          expect(prisma.submission.count).toHaveBeenCalledWith({ where });
        },
      );

      it('a TL lists only their own vendor submissions and those of the jobs they are put on, not the team’s (T-2486, D-22486)', async () => {
        await listVendor('TL');
        const where = { AND: [RECRUITER_PARTNER, ACTIVE, VENDOR] };
        expect(whereOf()).toEqual(where);
        expect(prisma.submission.count).toHaveBeenCalledWith({ where });
        expect(JSON.stringify(whereOf())).not.toContain('reportsToId');
      });

      it.each([
        ['RECRUITER', 'BRANCH', 'Pune'],
        ['TL', 'BRANCH', 'Pune'],
        ['RECRUITER', 'AGENCY', null],
        ['TL', 'AGENCY', null],
        ['RECRUITER', 'TEAM', null],
      ] as const)(
        'a %s with record scope %s gets the narrow partner where, not the wider reach (T-2486)',
        async (role, recordScope, branch) => {
          const wide = { ...as(role), recordScope, branch, reportsToId: OTHER };
          await service.list(wide, { origin: 'VENDOR', page: 1, pageSize: 20 });
          const where = { AND: [RECRUITER_PARTNER, ACTIVE, VENDOR] };
          expect(whereOf()).toEqual(where);
          expect(prisma.submission.count).toHaveBeenCalledWith({ where });
          // The plain list keeps the wider record scope (T-865) for staff rows only (T-2486a).
          prisma.submission.findMany.mockClear();
          await service.list(wide, { page: 1, pageSize: 20 });
          expect(whereOf()).toEqual({ AND: [submissionScope(wide), ACTIVE] });
          expect(submissionScope(wide)).toMatchObject({
            OR: [{}, { AND: [VENDOR, RECRUITER_PARTNER] }],
          });
        },
      );

      it.each([
        ['an unassigned Recruiter', { ...as('RECRUITER'), id: OTHER }],
        [
          'a BRANCH-scope Recruiter',
          {
            ...as('RECRUITER'),
            recordScope: 'BRANCH' as const,
            branch: 'Pune',
          },
        ],
        [
          'an AGENCY-scope Recruiter',
          { ...as('RECRUITER'), recordScope: 'AGENCY' as const },
        ],
        ['a TL over the row’s owner', as('TL')],
      ])(
        '%s outside the narrow scope gets an empty page',
        async (_label, caller) => {
          prisma.submission.findMany.mockResolvedValueOnce([]);
          prisma.submission.count.mockResolvedValueOnce(0);
          const page = await service.list(caller, {
            origin: 'VENDOR',
            page: 1,
            pageSize: 20,
          });
          expect(page).toMatchObject({ items: [], total: 0, page: 1 });
          expect((whereOf() as { AND: unknown[] }).AND[0]).toEqual({
            OR: [
              { ownerId: caller.id },
              {
                requirement: {
                  assignments: { some: { userId: caller.id } },
                  covers: { none: { status: 'ACTIVE', toUserId: caller.id } },
                  client: { agencyId: caller.agencyId },
                },
              },
            ],
          });
        },
      );

      it('an assigned Recruiter who does not own the row still lists it', async () => {
        await listVendor('RECRUITER');
        const scope = (whereOf() as { AND: { OR: unknown[] }[] }).AND[0];
        expect(scope.OR).toContainEqual(ASSIGNED);
        const page = await listVendor('RECRUITER');
        expect(page.items).toHaveLength(1);
      });

      it('the plain list (no origin) adds to a Recruiter’s own rows only the vendor rows of their jobs (T-2486a)', async () => {
        await service.list(as('RECRUITER'), { page: 1, pageSize: 20 });
        expect(whereOf()).toEqual({ AND: [MINE, ACTIVE] });
      });

      it('the Owner lists every vendor submission of the agency', async () => {
        await listVendor('BOSS');
        expect(whereOf()).toEqual({
          AND: [
            {
              requirement: {
                client: { agencyId: as('BOSS').agencyId },
              },
            },
            ACTIVE,
            VENDOR,
          ],
        });
      });

      it('a Manager lists vendor submissions to their clients and those of the vendors they own', async () => {
        await listVendor('MANAGER');
        expect(whereOf()).toEqual({
          AND: [
            {
              OR: [
                { requirement: { client: { managerId: ME } } },
                { candidate: { vendor: { ownerId: ME } } },
              ],
            },
            ACTIVE,
            VENDOR,
          ],
        });
      });

      describe('call status (T-2474, D-22474)', () => {
        const CALLED_AT = new Date('2026-12-15T06:00:00Z');
        const vendorRow = (over: object = {}) => {
          const r = row();
          r.candidate.vendor = {
            id: VENDOR_ID,
            code: 4,
            name: 'Deepa Staffing',
          };
          return {
            ...r,
            callStatus: null,
            callStatusAt: null,
            pickedAt: null,
            ...over,
          };
        };

        it.each([
          'NOT_CONNECTED',
          'CONTACTED',
          'INTERESTED',
          'NOT_INTERESTED',
        ] as const)(
          'filters partner applications by %s',
          async (callStatus) => {
            await listVendor('RECRUITER', { callStatus });
            const where = {
              AND: [RECRUITER_PARTNER, ACTIVE, VENDOR, { callStatus }],
            };
            expect(whereOf()).toEqual(where);
            expect(prisma.submission.count).toHaveBeenCalledWith({ where });
          },
        );

        it('`none` keeps the ones nobody has called', async () => {
          await listVendor('BOSS', { callStatus: 'none' });
          expect((whereOf() as { AND: unknown[] }).AND).toContainEqual({
            callStatus: null,
          });
        });

        // The sidebar badge is this total (T-2530, D-22523 line 8).
        const NOT_FINISHED = { stage: { notIn: ['JOINED', 'DROPPED'] } };

        it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
          '`none` for a %s: live rows of the partner scope with no call, Joined and Dropped left out, rows and count on one where (T-2530)',
          async (role) => {
            prisma.submission.count.mockResolvedValueOnce(3);
            const page = await listVendor(role, {
              callStatus: 'none',
              pageSize: 1,
            });
            const where = {
              AND: [
                partnerSubmissionScope(as(role)),
                ACTIVE,
                VENDOR,
                { callStatus: null },
                NOT_FINISHED,
              ],
            };
            expect(whereOf()).toEqual(where);
            expect(prisma.submission.count).toHaveBeenCalledWith({ where });
            expect(page.total).toBe(3);
          },
        );

        it.each(['INTERESTED', 'JOINED', 'DROPPED'] as const)(
          '`none` with stage %s keeps that stage, finished or not (T-2530)',
          async (stage) => {
            await listVendor('BOSS', { callStatus: 'none', stage });
            const and = (whereOf() as { AND: unknown[] }).AND;
            expect(and).toContainEqual({ stage });
            expect(and).toContainEqual({ callStatus: null });
            expect(and).not.toContainEqual(NOT_FINISHED);
          },
        );

        it('`none` adds nothing to the board’s own source filter (T-2530)', async () => {
          await listVendor('BOSS', { pipeline: true, callStatus: 'none' });
          expect(whereOf()).toEqual({
            AND: [submissionScope(as('BOSS')), ACTIVE, VENDOR],
          });
        });

        it.each([undefined, 'STAFF'] as const)(
          'ignores the call status filter with origin %s',
          async (origin) => {
            await service.list(as('BOSS'), {
              origin,
              callStatus: 'INTERESTED',
              page: 1,
              pageSize: 20,
            });
            const and = (whereOf() as { AND: object[] }).AND;
            expect(and.some((f) => 'callStatus' in f)).toBe(false);
          },
        );

        it('maps the call status, who set it, who picked it and when, and the right to log', async () => {
          prisma.submission.findMany
            .mockResolvedValueOnce([
              vendorRow({
                callStatus: 'INTERESTED',
                callStatusAt: CALLED_AT,
                pickedAt: CALLED_AT,
              }),
            ])
            // The people are read apart, by the called row ids only.
            .mockResolvedValueOnce([
              {
                id: SUBMISSION,
                callStatusBy: { id: OTHER, name: 'Deepa TL' },
                pickedBy: { id: ME, name: 'Deepa' },
              },
            ]);
          const [item] = (await listVendor('RECRUITER')).items;
          expect(prisma.submission.findMany.mock.calls[1][0]).toEqual({
            where: { id: { in: [SUBMISSION] } },
            select: {
              id: true,
              callStatusBy: { select: { id: true, name: true } },
              pickedBy: { select: { id: true, name: true } },
            },
          });
          expect(item).toMatchObject({
            callStatus: 'INTERESTED',
            callStatusAt: CALLED_AT.toISOString(),
            callStatusBy: { id: OTHER, name: 'Deepa TL' },
            pickedBy: { id: ME, name: 'Deepa' },
            pickedAt: CALLED_AT.toISOString(),
            // The Recruiter owns the row.
            canLogCall: true,
            requirement: { client: { id: OTHER, name: 'Deepa Textiles' } },
          });
          // The owner needs no assignment read.
          expect(prisma.requirementAssignment.findMany).not.toHaveBeenCalled();
        });

        it('a row never called reads Not called, and selects the call columns', async () => {
          prisma.submission.findMany.mockResolvedValueOnce([vendorRow()]);
          const [item] = (await listVendor('BOSS')).items;
          expect(item).toMatchObject({
            callStatus: null,
            callStatusAt: null,
            callStatusBy: null,
            pickedBy: null,
            pickedAt: null,
            canLogCall: true,
          });
          // No people read for a row never called: the only other read is the candidate profile (T-2481).
          expect(prisma.submission.findMany).toHaveBeenCalledTimes(2);
          expect(
            prisma.submission.findMany.mock.calls[1][0].select,
          ).toHaveProperty('candidate');
          const { select } = prisma.submission.findMany.mock.calls[0][0] as {
            select: Record<string, unknown>;
          };
          expect(select).toMatchObject({
            callStatus: true,
            callStatusAt: true,
            pickedAt: true,
          });
        });

        it('a TL not owning the row may log only when put on its job', async () => {
          const theirs = { ...as('TL'), id: OTHER };
          prisma.submission.findMany.mockResolvedValueOnce([vendorRow()]);
          prisma.requirementAssignment.findMany.mockResolvedValueOnce([
            { requirementId: REQUIREMENT },
          ]);
          const [onJob] = (
            await service.list(theirs, {
              origin: 'VENDOR',
              page: 1,
              pageSize: 20,
            })
          ).items;
          expect(onJob?.canLogCall).toBe(true);
          expect(prisma.requirementAssignment.findMany).toHaveBeenCalledWith({
            where: {
              userId: OTHER,
              requirementId: { in: [REQUIREMENT] },
              requirement: {
                covers: { none: { status: 'ACTIVE', toUserId: OTHER } },
              },
            },
            select: { requirementId: true },
          });
          prisma.submission.findMany.mockResolvedValueOnce([vendorRow()]);
          const [offJob] = (
            await service.list(theirs, {
              origin: 'VENDOR',
              page: 1,
              pageSize: 20,
            })
          ).items;
          expect(offJob?.canLogCall).toBe(false);
        });

        it('never lets anyone log a call on a staff submission', async () => {
          const [item] = (
            await service.list(as('BOSS'), { page: 1, pageSize: 20 })
          ).items;
          expect(item?.canLogCall).toBe(false);
        });
      });

      describe('candidate profile (T-2481, Book1 Partner application sheet)', () => {
        const vendorRow = () => {
          const r = row();
          r.candidate.vendor = {
            id: VENDOR_ID,
            code: 4,
            name: 'Deepa Staffing',
          };
          return { ...r, callStatus: null, callStatusAt: null, pickedAt: null };
        };
        const PROFILE_SELECT = {
          id: true,
          candidate: {
            select: {
              // The Number column (T-2502): the recruiter put on the job calls the candidate.
              phone: true,
              currentLocation: true,
              education: true,
              sector: true,
              experienceMonths: true,
              currentCompany: true,
              currentCtcPaise: true,
              customFields: true,
            },
          },
        };

        it('each row carries the candidate location, qualification, industry, experience, company and CTC from one read by the page ids', async () => {
          prisma.submission.findMany
            .mockResolvedValueOnce([vendorRow()])
            .mockResolvedValueOnce([
              {
                id: SUBMISSION,
                candidate: {
                  phone: '9876543210',
                  currentLocation: 'Pune',
                  education: 'B.Com',
                  sector: 'Retail',
                  experienceMonths: 0,
                  currentCompany: 'Acme',
                  currentCtcPaise: 0,
                },
              },
            ]);
          const [item] = (await listVendor('RECRUITER')).items;
          expect(prisma.submission.findMany).toHaveBeenCalledTimes(2);
          expect(prisma.submission.findMany.mock.calls[1][0]).toEqual({
            where: { id: { in: [SUBMISSION] } },
            select: PROFILE_SELECT,
          });
          expect(item?.partnerCandidate).toEqual({
            phone: '9876543210',
            location: 'Pune',
            qualification: 'B.Com',
            industry: 'Retail',
            experienceMonths: 0,
            currentCompany: 'Acme',
            currentCtcPaise: 0,
            customFields: {},
          });
        });

        it('a candidate with no profile reads nulls', async () => {
          prisma.submission.findMany
            .mockResolvedValueOnce([vendorRow()])
            .mockResolvedValueOnce([
              {
                id: SUBMISSION,
                candidate: {
                  phone: '9876543210',
                  currentLocation: null,
                  education: null,
                  sector: null,
                  experienceMonths: null,
                  currentCompany: null,
                  currentCtcPaise: null,
                },
              },
            ]);
          const [item] = (await listVendor('BOSS')).items;
          expect(item?.partnerCandidate).toEqual({
            phone: '9876543210',
            location: null,
            qualification: null,
            industry: null,
            experienceMonths: null,
            currentCompany: null,
            currentCtcPaise: null,
            customFields: {},
          });
        });

        it('a row the profile read did not return reads null, not a crash', async () => {
          prisma.submission.findMany
            .mockResolvedValueOnce([vendorRow()])
            .mockResolvedValueOnce([]);
          const [item] = (await listVendor('BOSS')).items;
          expect(item?.partnerCandidate).toBeNull();
        });

        it('an empty page reads no profile', async () => {
          prisma.submission.findMany.mockResolvedValueOnce([]);
          const page = await listVendor('BOSS');
          expect(page.items).toEqual([]);
          expect(prisma.submission.findMany).toHaveBeenCalledTimes(1);
        });

        it('a staff list neither reads nor returns the profile', async () => {
          const page = await service.list(as('BOSS'), {
            page: 1,
            pageSize: 20,
          });
          expect(prisma.submission.findMany).toHaveBeenCalledTimes(1);
          expect(page.items[0]).not.toHaveProperty('partnerCandidate');
          expect(page.items[0]?.candidate).not.toHaveProperty('phone');
          // The shared select never reads it (T-2502), so no other list carries it.
          expect(
            JSON.stringify(
              prisma.submission.findMany.mock.calls[0][0].select.candidate,
            ),
          ).not.toContain('phone');
        });
      });

      it('Accounts gets nothing', async () => {
        await listVendor('ACCOUNTS');
        const [scope] = (whereOf() as { AND: unknown[] }).AND;
        expect(scope).toEqual(submissionScope(as('ACCOUNTS')));
      });

      it('keeps the stage, status and search filters with the vendor one', async () => {
        await listVendor('RECRUITER', {
          stage: 'SCREENING',
          status: 'TELEPHONIC_DONE',
          q: 'deepa',
          page: 3,
          pageSize: 5,
        });
        expect(prisma.submission.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                RECRUITER_PARTNER,
                ACTIVE,
                { stage: 'SCREENING' },
                { status: 'TELEPHONIC_DONE' },
                VENDOR,
                submissionSearch('deepa'),
              ],
            },
            skip: 10,
            take: 5,
          }),
        );
      });

      it('carries the vendor of each candidate, null for a staff one', async () => {
        const vendorRow = row();
        vendorRow.candidate.vendor = {
          id: VENDOR_ID,
          code: 4,
          name: 'Deepa Staffing',
        };
        prisma.submission.findMany.mockResolvedValueOnce([vendorRow, row()]);
        const page = await listVendor('BOSS');
        expect(page.items[0].candidate.vendor).toEqual({
          id: VENDOR_ID,
          code: 4,
          name: 'Deepa Staffing',
        });
        expect(page.items[1].candidate.vendor).toBeNull();
        const { select } = prisma.submission.findMany.mock.calls[0][0] as {
          select: { candidate: { select: Record<string, unknown> } };
        };
        expect(select.candidate.select).toEqual({
          id: true,
          code: true,
          name: true,
          currentCompany: true,
          vendor: { select: { id: true, code: true, name: true } },
          email: true,
          education: true,
          experienceMonths: true,
          dateOfBirth: true,
        });
      });
    });

    it('a Manager’s staff or unfiltered list stays on their clients only', async () => {
      await service.list(as('MANAGER'), { page: 1, pageSize: 20 });
      await service.list(as('MANAGER'), {
        origin: 'STAFF',
        page: 1,
        pageSize: 20,
      });
      const clientOnly = { requirement: { client: { managerId: ME } } };
      expect(prisma.submission.findMany.mock.calls[0][0].where).toEqual({
        AND: [clientOnly, ACTIVE],
      });
      expect(prisma.submission.findMany.mock.calls[1][0].where).toEqual({
        AND: [clientOnly, ACTIVE, { candidate: { vendorId: null } }],
      });
    });
  });

  describe('duplicateCheck', () => {
    it('reports a standing application, a joined candidate and other live jobs', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce({ id: SUBMISSION })
        .mockResolvedValueOnce(null);
      prisma.submission.findMany.mockResolvedValueOnce([
        {
          id: OTHER,
          stage: 'SCREENING',
          requirement: { id: OTHER, code: 4, title: 'Cook' },
        },
      ]);
      const res = await service.duplicateCheck(as('RECRUITER'), {
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
      });
      expect(res).toEqual({
        alreadyOnThisJob: true,
        joined: false,
        activeElsewhere: [
          {
            id: OTHER,
            stage: 'SCREENING',
            requirement: { id: OTHER, code: 4, title: 'Cook' },
          },
        ],
        activeElsewhereHidden: 0,
        lastContactOutcome: null,
        needsInterested: true,
      });
    });

    it('counts live applications the scope hides, with no detail (T-1725)', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.submission.findMany.mockResolvedValueOnce([]);
      prisma.submission.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
      const res = await service.duplicateCheck(as('RECRUITER'), {
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
      });
      expect(res.activeElsewhere).toEqual([]);
      expect(res.activeElsewhereHidden).toBe(2);
    });

    it('needs no Interested contact for a vendor’s candidate (T-2538, D-22533)', async () => {
      prisma.candidate.findFirst.mockResolvedValueOnce({
        id: CANDIDATE,
        vendorId: OTHER,
      });
      prisma.submission.findMany.mockResolvedValueOnce([]);
      prisma.submission.count.mockResolvedValue(0);
      const res = await service.duplicateCheck(as('RECRUITER'), {
        candidateId: CANDIDATE,
      });
      expect(res).toMatchObject({
        lastContactOutcome: null,
        needsInterested: false,
      });
    });

    it('reports joined next to a hidden count: the joined lock stands whatever the scope hides (T-1646, T-1725)', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: SUBMISSION });
      prisma.submission.findMany.mockResolvedValueOnce([]);
      prisma.submission.count.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
      const res = await service.duplicateCheck(as('RECRUITER'), {
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
      });
      expect(res).toEqual({
        alreadyOnThisJob: false,
        joined: true,
        activeElsewhere: [],
        activeElsewhereHidden: 2,
        lastContactOutcome: null,
        needsInterested: true,
      });
    });

    it('reports no hidden applications when the caller sees them all', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.submission.findMany.mockResolvedValueOnce([]);
      prisma.submission.count.mockResolvedValueOnce(2).mockResolvedValueOnce(2);
      const res = await service.duplicateCheck(as('BOSS'), {
        candidateId: CANDIDATE,
      });
      expect(res.activeElsewhereHidden).toBe(0);
    });

    it('refuses a candidate outside the caller’s scope (400)', async () => {
      prisma.candidate.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.duplicateCheck(as('RECRUITER'), { candidateId: CANDIDATE }),
      ).rejects.toThrow(new BadRequestException(NO_CANDIDATE));
    });
  });

  describe('create', () => {
    it('puts forward a joined candidate once the replacement period is over (T-2055)', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: SUBMISSION });
      prisma.submission.findMany
        .mockResolvedValueOnce([
          {
            joining: {
              joiningDate: new Date('2020-01-01T00:00:00Z'),
              rateSnapshotAt: null,
              rateFeePaise: null,
              rateFeePercentBp: null,
              rateReplacementDays: null,
            },
            requirement: JOINED_JD,
          },
        ])
        .mockResolvedValueOnce([]);
      const res = await service.create(as('TL'), {
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
      });
      expect(res.stage).toBe('INTERESTED');
    });

    it('puts the candidate forward at Interested, owned by the caller, with the first log row', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      // No earlier pipeline of this candidate: nothing is reused (T-1912).
      prisma.submission.findMany.mockResolvedValueOnce([]);
      const res = await service.create(as('TL'), {
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
      });
      expect(prisma.submission.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            candidateId: CANDIDATE,
            requirementId: REQUIREMENT,
            ownerId: ME,
            stage: 'INTERESTED',
            stageChanges: {
              create: {
                fromStage: null,
                toStage: 'INTERESTED',
                changedById: ME,
                note: null,
              },
            },
          },
        }),
      );
      expect(res.stage).toBe('INTERESTED');
    });

    it('works inside the caller’s transaction and writes the note on the first log row', async () => {
      const own = {
        candidate: { findFirst: vi.fn().mockResolvedValue({ id: CANDIDATE }) },
        customField: { findMany: vi.fn().mockResolvedValue([]) },
        requirement: {
          findFirst: vi.fn().mockResolvedValue({
            id: REQUIREMENT,
            status: 'OPEN',
            approvalStatus: 'APPROVED',
            client: { archivedAt: null, requiredSubmissionFields: [] },
          }),
        },
        submission: {
          findFirst: vi.fn().mockResolvedValue(null),
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue(row()),
        },
      };
      await service.create(
        as('TL'),
        { candidateId: CANDIDATE, requirementId: REQUIREMENT },
        own as never,
        'From the lead bank.',
      );
      expect(prisma.submission.create).not.toHaveBeenCalled();
      expect(own.submission.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stageChanges: {
              create: expect.objectContaining({ note: 'From the lead bank.' }),
            },
          }),
        }),
      );
    });

    it('with requireInterested, refuses unless the latest contact is Interested (T-2057)', async () => {
      const dto = { candidateId: CANDIDATE, requirementId: REQUIREMENT };
      const call = () =>
        service.create(
          as('RECRUITER'),
          dto,
          prisma as never,
          null,
          false,
          false,
          true,
        );
      await expect(call()).rejects.toThrow(
        new ConflictException(notInterestedMessage(null)),
      );
      prisma.candidateContact.findFirst.mockResolvedValueOnce({
        outcome: 'CALL_BACK_LATER',
      });
      await expect(call()).rejects.toThrow(
        new ConflictException(notInterestedMessage('CALL_BACK_LATER')),
      );
      expect(prisma.submission.create).not.toHaveBeenCalled();
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.candidateContact.findFirst.mockResolvedValueOnce({
        outcome: 'INTERESTED',
      });
      await expect(call()).resolves.toMatchObject({ stage: 'INTERESTED' });
      // Without the flag (imports, leads, the vendor portal) no contact is read.
      prisma.candidateContact.findFirst.mockClear();
      await service.create(as('RECRUITER'), dto);
      expect(prisma.candidateContact.findFirst).not.toHaveBeenCalled();
    });

    it('with requireInterested, takes a vendor’s candidate with no contact logged (T-2538, D-22533)', async () => {
      prisma.candidate.findFirst.mockResolvedValue({
        id: CANDIDATE,
        vendorId: OTHER,
        submittedByVendorUserId: null,
      });
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.candidateContact.findFirst.mockClear();
      await expect(
        service.create(
          as('RECRUITER'),
          { candidateId: CANDIDATE, requirementId: REQUIREMENT },
          // A transaction of its own, so the caps' lock holds until the insert.
          { ...prisma } as never,
          null,
          false,
          false,
          true,
        ),
      ).resolves.toMatchObject({ stage: 'INTERESTED' });
      // Only the call to carry is looked for (T-2543), never the gate's newest contact.
      expect(prisma.candidateContact.findFirst).toHaveBeenCalledTimes(1);
      expect(
        prisma.candidateContact.findFirst.mock.calls[0]?.[0].where,
      ).toHaveProperty('outcome');
      // The vendor's caps still hold.
      expect(assertWithinVendorCaps).toHaveBeenLastCalledWith(
        expect.anything(),
        OTHER,
        REQUIREMENT,
      );
    });

    describe('a vendor’s candidate called while it had no job (T-2543, D-22543)', () => {
      const CALLED = new Date('2026-12-20T06:00:00Z');
      const setup = (vendorId: string | null) => {
        prisma.candidate.findFirst.mockResolvedValue({
          id: CANDIDATE,
          vendorId,
          submittedByVendorUserId: null,
        });
        prisma.submission.findFirst.mockResolvedValue(null);
        prisma.candidateContact.findFirst.mockResolvedValue({
          outcome: 'INTERESTED',
          note: 'Keen',
          createdAt: CALLED,
          contactedById: OTHER,
        });
        const called = {
          ...row('INTERESTED', [CREATED]),
          callStatus: 'INTERESTED',
          callStatusAt: CALLED,
          pickedAt: CALLED,
        };
        const own = {
          ...prisma,
          $executeRaw: vi.fn().mockResolvedValue(1),
          submissionCallChange: { create: vi.fn() },
          submission: {
            ...prisma.submission,
            // Earlier pipelines, then the people of the called row, then `canMove`.
            findMany: vi.fn(({ select }: { select?: object }) =>
              Promise.resolve(
                select && 'pickedBy' in select
                  ? [
                      {
                        id: SUBMISSION,
                        callStatusBy: { id: OTHER, name: 'Deepa TL' },
                        pickedBy: { id: OTHER, name: 'Deepa TL' },
                      },
                    ]
                  : [],
              ),
            ),
            update: vi.fn(),
            findUniqueOrThrow: vi
              .fn()
              .mockResolvedValueOnce({ callStatus: null, pickedById: null })
              .mockResolvedValue(called),
          },
        };
        return {
          own,
          create: () =>
            service.create(
              as('RECRUITER'),
              { candidateId: CANDIDATE, requirementId: REQUIREMENT },
              own as never,
            ),
        };
      };

      it('keeps the call on the new submission and answers with it', async () => {
        const { own, create } = setup(OTHER);
        expect(await create()).toMatchObject({
          callStatus: 'INTERESTED',
          callStatusAt: CALLED.toISOString(),
          callStatusBy: { id: OTHER, name: 'Deepa TL' },
          pickedBy: { id: OTHER, name: 'Deepa TL' },
        });
        expect(own.submissionCallChange.create).toHaveBeenCalledTimes(1);
        // After the insert, so a call logged at the same moment is seen.
        expect(own.submission.create.mock.invocationCallOrder[0]).toBeLessThan(
          prisma.candidateContact.findFirst.mock.invocationCallOrder[0] ?? 0,
        );
      });

      it('carries nothing for a staff candidate', async () => {
        const { own, create } = setup(null);
        expect(await create()).toMatchObject({ callStatus: null });
        expect(prisma.candidateContact.findFirst).not.toHaveBeenCalled();
        expect(own.submissionCallChange.create).not.toHaveBeenCalled();
      });
    });

    it('refuses a second application for the same requirement (409)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce({ id: SUBMISSION });
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new ConflictException(ALREADY_SUBMITTED));
    });

    it('refuses a candidate who has already joined (409, T-1646)', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: SUBMISSION });
      // Joined with no joining row on record: the lock stands (T-2055).
      prisma.submission.findMany.mockResolvedValueOnce([
        { joining: null, requirement: JOINED_JD },
      ]);
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new ConflictException(CANDIDATE_JOINED));
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('refuses a candidate outside the caller’s scope (400)', async () => {
      prisma.candidate.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new BadRequestException(NO_CANDIDATE));
    });

    it('refuses a requirement outside the caller’s scope (400)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new BadRequestException(NO_REQUIREMENT));
    });

    it('refuses a requirement that is not open (400)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({
        id: REQUIREMENT,
        status: 'ON_HOLD',
        client: { archivedAt: null, requiredSubmissionFields: [] },
      });
      await expect(
        service.create(as('BOSS'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new BadRequestException(NOT_OPEN));
    });

    it('refuses a requirement that is not approved (400, D-234)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({
        id: REQUIREMENT,
        status: 'OPEN',
        approvalStatus: 'PENDING',
        client: { archivedAt: null, requiredSubmissionFields: [] },
      });
      await expect(
        service.create(as('BOSS'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new BadRequestException(NOT_APPROVED));
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('refuses a requirement whose client is archived (400)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({
        id: REQUIREMENT,
        status: 'OPEN',
        approvalStatus: 'APPROVED',
        client: { archivedAt: new Date('2026-10-01T00:00:00Z') },
      });
      await expect(
        service.create(as('BOSS'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new BadRequestException(CLIENT_ARCHIVED));
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('refuses a second submission of the same pair, also when it races (409)', async () => {
      const body = { candidateId: CANDIDATE, requirementId: REQUIREMENT };
      await expect(service.create(as('BOSS'), body)).rejects.toThrow(
        new ConflictException(ALREADY_SUBMITTED),
      );

      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.submission.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.create(as('BOSS'), body)).rejects.toThrow(
        new ConflictException(ALREADY_SUBMITTED),
      );
    });
  });

  describe('createScreened with round 1 (T-2356)', () => {
    let recordAnswers: ReturnType<typeof vi.fn>;
    let lockRequirement: ReturnType<typeof vi.fn>;
    let assertNoRequiredQuestions: ReturnType<typeof vi.fn>;
    let screened: SubmissionsService;
    const body = { candidateId: CANDIDATE, requirementId: REQUIREMENT };

    beforeEach(() => {
      vi.mocked(scheduleRound).mockClear();
      recordAnswers = vi.fn().mockResolvedValue(undefined);
      lockRequirement = vi.fn().mockResolvedValue(undefined);
      assertNoRequiredQuestions = vi.fn().mockResolvedValue(undefined);
      // One client stands in for the transaction, so the create's reads and the round see the same mocks.
      prisma.$transaction = vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof prisma) => Promise<unknown>)(prisma),
      );
      prisma.candidateContact.findFirst.mockResolvedValue({
        outcome: 'INTERESTED',
      });
      // Not on this job yet, never joined; then the re-read after the round.
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(row('INTERVIEW_SCHEDULED'));
      prisma.submission.findMany.mockResolvedValueOnce([]);
      screened = new SubmissionsService(
        prisma as unknown as PrismaService,
        {
          assertNoRequiredQuestions,
          lockRequirement,
          recordAnswers,
        } as unknown as PrescreeningService,
        {} as FeeRevisionsService,
        { get: vi.fn().mockResolvedValue(30) } as never,
      );
    });

    it('books round 1 at the given time in the same transaction and answers with the moved row', async () => {
      const res = await screened.createScreened(
        as('RECRUITER'),
        {
          ...body,
          interviewAt: '2026-12-01T10:30:00+05:30',
          interviewMode: 'VIDEO',
          interviewLocation: 'meet.example/deepa',
          interviewerName: 'Deepa HR',
        },
        { requireInterested: true },
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(recordAnswers).toHaveBeenCalledWith(
        prisma,
        REQUIREMENT,
        SUBMISSION,
        [],
        undefined,
      );
      expect(scheduleRound).toHaveBeenCalledWith(prisma, {
        submissionId: SUBMISSION,
        scheduledAt: new Date('2026-12-01T05:00:00Z'),
        timeSet: true,
        mode: 'VIDEO',
        location: 'meet.example/deepa',
        interviewerName: 'Deepa HR',
        createdById: ME,
      });
      // The round is booked after the submission and its answers.
      expect(
        vi.mocked(scheduleRound).mock.invocationCallOrder[0],
      ).toBeGreaterThan(recordAnswers.mock.invocationCallOrder[0]);
      expect(res.stage).toBe('INTERVIEW_SCHEDULED');
      // The re-read is the caller's own read scope.
      expect(prisma.submission.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: SUBMISSION },
              submissionScope(as('RECRUITER')),
              expect.anything(),
            ],
          },
        }),
      );
    });

    it('books a day-only round as the India day start with no time set', async () => {
      await screened.createScreened(as('TL'), {
        ...body,
        interviewAt: '2026-12-31',
      });
      expect(scheduleRound).toHaveBeenCalledWith(prisma, {
        submissionId: SUBMISSION,
        scheduledAt: new Date('2026-12-30T18:30:00Z'),
        timeSet: false,
        mode: null,
        location: null,
        interviewerName: null,
        createdById: ME,
      });
    });

    it('books no round without a date and answers with the created row', async () => {
      const res = await screened.createScreened(as('BOSS'), body);
      expect(scheduleRound).not.toHaveBeenCalled();
      expect(res.stage).toBe('INTERESTED');
      // Only the two checks before the insert read a submission: no re-read.
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(2);
    });

    it.each([
      { interviewMode: 'PHONE' as const },
      { interviewLocation: 'Room 2' },
      { interviewerName: 'Deepa' },
    ])(
      'refuses %o without the date (400) and writes nothing',
      async (extra) => {
        await expect(
          screened.createScreened(as('MANAGER'), { ...body, ...extra }),
        ).rejects.toThrow(new BadRequestException(INTERVIEW_DETAILS_NEED_TIME));
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.submission.create).not.toHaveBeenCalled();
        expect(scheduleRound).not.toHaveBeenCalled();
      },
    );

    it('accepts cleared details (null) without a date', async () => {
      await screened.createScreened(as('BOSS'), {
        ...body,
        interviewMode: null,
        interviewLocation: null,
        interviewerName: null,
      });
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('refuses a missing client field (400) before any write, so no round is booked', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({
        id: REQUIREMENT,
        status: 'OPEN',
        approvalStatus: 'APPROVED',
        client: {
          archivedAt: null,
          requiredSubmissionFields: ['currentLocation'],
        },
      });
      prisma.candidate.findFirst.mockResolvedValueOnce({
        id: CANDIDATE,
        currentLocation: '  ',
      });
      await expect(
        screened.createScreened(as('RECRUITER'), {
          ...body,
          interviewAt: '2026-12-01',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.submission.create).not.toHaveBeenCalled();
      expect(recordAnswers).not.toHaveBeenCalled();
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('locks the requirement before it inserts the submission, then records the answers (T-2565)', async () => {
      await screened.createScreened(as('RECRUITER'), body);
      expect(lockRequirement).toHaveBeenCalledTimes(1);
      expect(lockRequirement).toHaveBeenCalledWith(prisma, REQUIREMENT);
      expect(assertNoRequiredQuestions).not.toHaveBeenCalled();
      const [locked] = lockRequirement.mock.invocationCallOrder;
      const [inserted] = prisma.submission.create.mock.invocationCallOrder;
      const [answered] = recordAnswers.mock.invocationCallOrder;
      expect(locked).toBeLessThan(inserted ?? 0);
      expect(inserted).toBeLessThan(answered ?? 0);
    });

    it('an unscreened create checks the required questions, which locks, before it inserts (T-2565)', async () => {
      await screened.create(as('RECRUITER'), body);
      expect(assertNoRequiredQuestions).toHaveBeenCalledWith(
        prisma,
        REQUIREMENT,
      );
      expect(lockRequirement).not.toHaveBeenCalled();
      expect(
        assertNoRequiredQuestions.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.submission.create.mock.invocationCallOrder[0] ?? 0);
    });

    it('never locks a requirement outside the caller’s scope (T-2565)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        screened.createScreened(as('RECRUITER'), body),
      ).rejects.toThrow(BadRequestException);
      expect(lockRequirement).not.toHaveBeenCalled();
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('refuses a candidate outside the caller’s write scope (400) and books nothing', async () => {
      prisma.candidate.findFirst.mockResolvedValueOnce(null);
      await expect(
        screened.createScreened(as('RECRUITER'), {
          ...body,
          interviewAt: '2026-12-01',
        }),
      ).rejects.toThrow(new BadRequestException(NO_CANDIDATE));
      expect(prisma.candidate.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: CANDIDATE },
              candidateWriteScope(as('RECRUITER')),
              { archivedAt: null },
            ],
          },
        }),
      );
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('refuses a requirement outside the caller’s scope (400) and books nothing', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        screened.createScreened(as('TL'), {
          ...body,
          interviewAt: '2026-12-01',
        }),
      ).rejects.toThrow(new BadRequestException(NO_REQUIREMENT));
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('refuses a candidate whose latest contact is not Interested (409) and books nothing', async () => {
      prisma.candidateContact.findFirst.mockResolvedValueOnce({
        outcome: 'NOT_INTERESTED',
      });
      await expect(
        screened.createScreened(
          as('RECRUITER'),
          { ...body, interviewAt: '2026-12-01' },
          { requireInterested: true },
        ),
      ).rejects.toThrow(
        new ConflictException(notInterestedMessage('NOT_INTERESTED')),
      );
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('lets a refused booking undo the whole request', async () => {
      vi.mocked(scheduleRound).mockRejectedValueOnce(
        new BadRequestException('This candidate is dropped.'),
      );
      await expect(
        screened.createScreened(as('BOSS'), {
          ...body,
          interviewAt: '2026-12-01',
        }),
      ).rejects.toThrow(BadRequestException);
      // Thrown inside the one transaction callback, so Prisma rolls the submission back.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('createScreened client submission fields (T-2457, D-22457)', () => {
    const F_TEXT = '11111111-1111-4111-8111-111111111111';
    const F_NUM = '22222222-2222-4222-8222-222222222222';
    const F_DATE = '33333333-3333-4333-8333-333333333333';
    const F_CHOICE = '44444444-4444-4444-8444-444444444444';
    const ARCHIVED = '55555555-5555-4555-8555-555555555555';
    const fields = [
      {
        id: F_TEXT,
        label: 'Notice served',
        type: 'TEXT',
        options: [],
        required: true,
        position: 0,
      },
      {
        id: F_NUM,
        label: 'Years in sales',
        type: 'NUMBER',
        options: [],
        required: false,
        position: 1,
      },
      {
        id: F_DATE,
        label: 'Free from',
        type: 'DATE',
        options: [],
        required: false,
        position: 2,
      },
      {
        id: F_CHOICE,
        label: 'Shift',
        type: 'CHOICE',
        options: ['Day', 'Night'],
        required: true,
        position: 3,
      },
    ];
    const body = { candidateId: CANDIDATE, requirementId: REQUIREMENT };
    let screened: SubmissionsService;
    let update: ReturnType<typeof vi.fn>;

    /** `create` reads the requirement first; the second read is the client's live fields. */
    const withFields = (live: unknown[]) => {
      prisma.requirement.findFirst
        .mockResolvedValueOnce({
          id: REQUIREMENT,
          status: 'OPEN',
          approvalStatus: 'APPROVED',
          client: { archivedAt: null, requiredSubmissionFields: [] },
        })
        .mockResolvedValueOnce({ client: { submissionCustomFields: live } });
    };

    beforeEach(() => {
      prisma.$transaction = vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof prisma) => Promise<unknown>)(prisma),
      );
      update = vi.fn().mockResolvedValue({});
      (prisma.submission as Record<string, unknown>).update = update;
      prisma.candidateContact.findFirst.mockResolvedValue({
        outcome: 'INTERESTED',
      });
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.submission.findMany.mockResolvedValueOnce([]);
      screened = new SubmissionsService(
        prisma as unknown as PrismaService,
        {
          assertNoRequiredQuestions: vi.fn(),
          lockRequirement: vi.fn(),
          recordAnswers: vi.fn().mockResolvedValue(undefined),
        } as unknown as PrescreeningService,
        {} as FeeRevisionsService,
        { get: vi.fn().mockResolvedValue(30) } as never,
      );
    });

    const ask = { requireInterested: true, askClientFields: true };

    it('stores the answers before booking round 1 in the same transaction, so the client form gate reads them (T-2479)', async () => {
      withFields(fields);
      vi.mocked(scheduleRound).mockClear();
      await screened
        .createScreened(
          as('RECRUITER'),
          {
            ...body,
            interviewAt: '2026-12-20',
            clientFieldAnswers: { [F_CHOICE]: 'Day', [F_TEXT]: 'Yes' },
          },
          ask,
        )
        .catch(() => undefined);
      expect(update).toHaveBeenCalledTimes(1);
      expect(scheduleRound).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ submissionId: SUBMISSION }),
      );
      expect(update.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(scheduleRound).mock.invocationCallOrder[0]!,
      );
    });

    it('refuses round 1 with 409 CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW and the missing field ids, booking nothing (T-2479)', async () => {
      withFields(fields);
      vi.mocked(scheduleRound).mockClear();
      const err = await screened
        .createScreened(
          as('RECRUITER'),
          {
            ...body,
            interviewAt: '2026-12-20',
            clientFieldAnswers: { [F_TEXT]: ' ', [F_NUM]: 'ten' },
          },
          ask,
        )
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).getStatus()).toBe(409);
      expect((err as ConflictException).getResponse()).toMatchObject({
        statusCode: 409,
        code: 'CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW',
        fieldIds: [F_TEXT, F_CHOICE],
      });
      expect(update).not.toHaveBeenCalled();
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('with round 1 and every required answer, a bad optional answer is still 400 CLIENT_FIELDS_INVALID', async () => {
      withFields(fields);
      vi.mocked(scheduleRound).mockClear();
      const err = await screened
        .createScreened(
          as('TL'),
          {
            ...body,
            interviewAt: '2026-12-20',
            clientFieldAnswers: {
              [F_TEXT]: 'Yes',
              [F_CHOICE]: 'Day',
              [F_NUM]: 'ten',
            },
          },
          ask,
        )
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'CLIENT_FIELDS_INVALID',
        fieldIds: [F_NUM],
      });
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('with round 1 and a client with no live fields books without asking', async () => {
      withFields([]);
      vi.mocked(scheduleRound).mockClear();
      await screened
        .createScreened(as('BOSS'), { ...body, interviewAt: '2026-12-20' }, ask)
        .catch(() => undefined);
      expect(update).not.toHaveBeenCalled();
      expect(scheduleRound).toHaveBeenCalledTimes(1);
    });

    it('stores the answers in form order with a label and type snapshot and answers with them', async () => {
      withFields(fields);
      const res = await screened.createScreened(
        as('RECRUITER'),
        {
          ...body,
          clientFieldAnswers: {
            [F_CHOICE]: 'Night',
            [F_TEXT]: '  Yes, 30 days ',
            [F_NUM]: '4.5',
            [F_DATE]: '2027-01-15',
          },
        },
        ask,
      );
      const stored = [
        {
          fieldId: F_TEXT,
          label: 'Notice served',
          type: 'TEXT',
          value: 'Yes, 30 days',
        },
        {
          fieldId: F_NUM,
          label: 'Years in sales',
          type: 'NUMBER',
          value: '4.5',
        },
        {
          fieldId: F_DATE,
          label: 'Free from',
          type: 'DATE',
          value: '2027-01-15',
        },
        { fieldId: F_CHOICE, label: 'Shift', type: 'CHOICE', value: 'Night' },
      ];
      expect(update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFieldAnswers: stored,
          clientFormFilledAt: expect.any(Date) as Date,
        },
      });
      expect(res.clientFieldAnswers).toEqual(stored);
      // The fields read are the client's live ones, in form order, bounded.
      expect(prisma.requirement.findFirst).toHaveBeenLastCalledWith({
        where: { id: REQUIREMENT },
        select: {
          client: {
            select: {
              submissionCustomFields: {
                where: { archivedAt: null },
                select: CLIENT_CUSTOM_FIELD_SELECT,
                orderBy: [
                  { position: 'asc' },
                  { createdAt: 'asc' },
                  { id: 'asc' },
                ],
                take: 20,
              },
            },
          },
        },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('leaves optional fields out of the snapshot when not answered', async () => {
      withFields(fields);
      await screened.createScreened(
        as('BOSS'),
        {
          ...body,
          clientFieldAnswers: {
            [F_TEXT]: 'Yes',
            [F_CHOICE]: 'Day',
            [F_NUM]: '  ',
          },
        },
        ask,
      );
      expect(update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFieldAnswers: [
            {
              fieldId: F_TEXT,
              label: 'Notice served',
              type: 'TEXT',
              value: 'Yes',
            },
            { fieldId: F_CHOICE, label: 'Shift', type: 'CHOICE', value: 'Day' },
          ],
          clientFormFilledAt: expect.any(Date) as Date,
        },
      });
    });

    it('refuses a missing required answer with 400 CLIENT_FIELDS_MISSING and the field ids, writing nothing', async () => {
      withFields(fields);
      const err = await screened
        .createScreened(
          as('RECRUITER'),
          { ...body, clientFieldAnswers: { [F_TEXT]: ' ' } },
          ask,
        )
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        message: [
          'This client needs "Notice served" before a candidate can be put forward. Fill it in.',
        ],
        error: 'Bad Request',
        code: 'CLIENT_FIELDS_MISSING',
        fieldIds: [F_TEXT, F_CHOICE],
        fields: {
          clientFieldAnswers: [
            'This client needs "Notice served" before a candidate can be put forward. Fill it in.',
          ],
        },
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('refuses with no answers at all when a field is required', async () => {
      withFields(fields);
      await expect(
        screened.createScreened(as('TL'), body, ask),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      [F_NUM, 'ten', 'Enter a number for "Years in sales".'],
      [F_DATE, '2027-02-30', 'Enter a date for "Free from".'],
      [F_CHOICE, 'Evening', 'Choose one of the options for "Shift".'],
    ])(
      'refuses an answer that does not fit (%s) with 400 CLIENT_FIELDS_INVALID',
      async (fieldId, value, sentence) => {
        withFields(fields);
        const answers = {
          [F_TEXT]: 'Yes',
          [F_CHOICE]: 'Day',
          [fieldId]: value,
        };
        const err = await screened
          .createScreened(
            as('RECRUITER'),
            { ...body, clientFieldAnswers: answers },
            ask,
          )
          .catch((e: unknown) => e);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          code: 'CLIENT_FIELDS_INVALID',
          fieldIds: [fieldId],
          message: [sentence],
        });
        expect(update).not.toHaveBeenCalled();
      },
    );

    it('keeps a hidden client’s name out of the refusal and stores the real option (T-2502)', async () => {
      const naming = {
        ...fields[3],
        label: 'Shift at Deepa Textiles',
        options: ['Deepa Textiles day', 'Night'],
      };
      const hidden = { ...ask, hiddenClientName: 'Deepa Textiles' };
      withFields([naming]);
      const err = await screened
        .createScreened(as('MANAGER'), body, hidden)
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'CLIENT_FIELDS_MISSING',
        fieldIds: [F_CHOICE],
        message: [
          'This client needs "Shift at Confidential Client" before a candidate can be put forward. Fill it in.',
        ],
      });
      expect(update).not.toHaveBeenCalled();

      withFields([naming]);
      prisma.submission.findFirst
        .mockReset()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.submission.findMany.mockResolvedValueOnce([]);
      await screened.createScreened(
        as('MANAGER'),
        {
          ...body,
          clientFieldAnswers: { [F_CHOICE]: 'Confidential Client day' },
        },
        hidden,
      );
      expect(update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFormFilledAt: expect.any(Date),
          clientFieldAnswers: [
            {
              fieldId: F_CHOICE,
              label: 'Shift at Deepa Textiles',
              type: 'CHOICE',
              value: 'Deepa Textiles day',
            },
          ],
        },
      });
    });

    it('ignores answers to archived or unknown fields', async () => {
      // The archived field is not among the live ones the query returns.
      withFields([fields[0]]);
      await screened.createScreened(
        as('RECRUITER'),
        { ...body, clientFieldAnswers: { [F_TEXT]: 'Yes', [ARCHIVED]: 'old' } },
        ask,
      );
      expect(update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFieldAnswers: [
            {
              fieldId: F_TEXT,
              label: 'Notice served',
              type: 'TEXT',
              value: 'Yes',
            },
          ],
          clientFormFilledAt: expect.any(Date) as Date,
        },
      });
    });

    it('writes nothing when the client has no live fields', async () => {
      withFields([]);
      const res = await screened.createScreened(
        as('RECRUITER'),
        { ...body, clientFieldAnswers: { [ARCHIVED]: 'x' } },
        ask,
      );
      expect(update).not.toHaveBeenCalled();
      expect(res.clientFieldAnswers).toEqual([]);
    });

    it('writes nothing when only optional fields exist and none is answered', async () => {
      withFields([fields[1]]);
      const res = await screened.createScreened(as('RECRUITER'), body, ask);
      expect(update).not.toHaveBeenCalled();
      expect(res.clientFieldAnswers).toEqual([]);
    });

    it('skips the client fields on a path that does not ask them (vendor portal, job applications)', async () => {
      withFields(fields);
      const res = await screened.createScreened(as('RECRUITER'), body, {
        requireInterested: true,
      });
      expect(update).not.toHaveBeenCalled();
      // Only `create`'s own requirement read ran.
      expect(prisma.requirement.findFirst).toHaveBeenCalledTimes(1);
      expect(res.stage).toBe('INTERESTED');
    });

    it('is not reached for a requirement out of scope (create refuses it first)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        screened.createScreened(as('RECRUITER'), body, ask),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.requirement.findFirst).toHaveBeenCalledTimes(1);
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe('stored client field answers on a read (T-2457)', () => {
    it('reads the stored answers back, and none for an old row', async () => {
      const answers = [
        { fieldId: 'f', label: 'Shift', type: 'CHOICE', value: 'Day' },
      ];
      prisma.submission.findFirst.mockResolvedValueOnce({
        ...row(),
        clientFieldAnswers: answers,
      });
      expect(
        (await service.findOne(as('BOSS'), SUBMISSION)).clientFieldAnswers,
      ).toEqual(answers);
      prisma.submission.findFirst.mockResolvedValueOnce(row());
      expect(
        (await service.findOne(as('BOSS'), SUBMISSION)).clientFieldAnswers,
      ).toEqual([]);
    });
  });

  describe('pending request (T-800)', () => {
    it('shows the request waiting for approval on the submission, or null', async () => {
      const waiting = {
        id: OTHER,
        toStage: 'SELECTED',
        createdAt: MOVED,
        requestedBy: { id: ME, name: 'Deepa' },
      };
      prisma.submission.findFirst
        .mockResolvedValueOnce({ ...row(), stageRequests: [waiting] })
        .mockResolvedValueOnce(row());
      const asked = await service.findOne(as('RECRUITER'), SUBMISSION);
      expect(asked.pendingRequest).toEqual({
        ...waiting,
        createdAt: MOVED.toISOString(),
      });
      const none = await service.findOne(as('RECRUITER'), SUBMISSION);
      expect(none.pendingRequest).toBeNull();
    });
  });

  describe('move of a vendor’s candidate by the people on its job (T-2518, D-22518)', () => {
    const AGENCY = as('TL').agencyId;
    /** The row lookup answers only when the real `where` matches the stored row: OTHER's, `team` on the job. */
    const store = (
      over: {
        vendorId?: string | null;
        team?: string[];
        agencyId?: string;
        ownerReportsToId?: string;
        /** The client's named onboarding owner, under its Manager `mgr`. */
        onboardingOwnerId?: string;
        joining?: object | null;
        covering?: string[];
      } = {},
      stage: Stage = 'SCREENING',
    ) => {
      const db = {
        id: SUBMISSION,
        archivedAt: null,
        ownerId: OTHER,
        owner: { id: OTHER, reportsToId: over.ownerReportsToId ?? null },
        candidate: {
          archivedAt: null,
          vendorId: over.vendorId === undefined ? 'v1' : over.vendorId,
        },
        requirement: {
          archivedAt: null,
          assignments: (over.team ?? [ME]).map((userId) => ({ userId })),
          covers: (over.covering ?? []).map((toUserId) => ({
            status: 'ACTIVE',
            toUserId,
          })),
          client: {
            agencyId: over.agencyId ?? AGENCY,
            managerId: 'mgr',
            onboardingOwnerId: over.onboardingOwnerId ?? null,
            onboardingOwner: null,
          },
        },
        stage,
        joining: over.joining === undefined ? { id: 'j' } : over.joining,
      };
      prisma.submission.findFirst.mockImplementation(
        (args: { where: unknown }) =>
          Promise.resolve(
            matchesRow(args.where, db)
              ? { ...row(stage), owner: { id: OTHER, name: 'Deepa' } }
              : null,
          ),
      );
    };

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s on the job moves it forward; the credited recruiter stays',
      async (role) => {
        store();
        const res = await service.move(as(role), SUBMISSION, {
          stage: 'CV_SUBMITTED',
        });
        const { data } = tx.submission.updateMany.mock.calls[0][0] as {
          data: Record<string, unknown>;
        };
        expect(data.stage).toBe('CV_SUBMITTED');
        expect(data).not.toHaveProperty('ownerId');
        expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            fromStage: 'SCREENING',
            toStage: 'CV_SUBMITTED',
            changedById: ME,
          }),
        });
        expect(res.owner.id).toBe(OTHER);
      },
    );

    it.each<[string, Role, Parameters<typeof store>[0]]>([
      ['a recruiter not on the job', 'RECRUITER', { team: [] }],
      ['a Team Lead not on the job', 'TL', { team: ['someone'] }],
      [
        'the Team Lead of its recruiter, not on the job',
        'TL',
        { team: [], ownerReportsToId: ME },
      ],
      [
        'a recruiter who only covers on the job',
        'RECRUITER',
        { covering: [ME] },
      ],
      ['a Team Lead who only covers on the job', 'TL', { covering: [ME] }],
      ['a staff candidate on their job', 'RECRUITER', { vendorId: null }],
      [
        'a job of another agency',
        'RECRUITER',
        { agencyId: '00000000-0000-4000-8000-000000000002' },
      ],
    ])('is 404 for %s, and writes nothing', async (_label, role, over) => {
      store(over);
      await expect(
        service.move(as(role), SUBMISSION, { stage: 'CV_SUBMITTED' }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each<Stage>(['SELECTED', 'DROPPED'])(
      'a Recruiter on the job still asks for %s: 403',
      async (stage) => {
        store({}, 'INTERVIEW_COMPLETED');
        await expect(
          service.move(as('RECRUITER'), SUBMISSION, { stage, note: 'Hi' }),
        ).rejects.toMatchObject({ status: 403 });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s on the job never confirms Joined: 403',
      async (role) => {
        store({}, 'SELECTED');
        await expect(
          service.move(as(role), SUBMISSION, { stage: 'JOINED' }),
        ).rejects.toMatchObject({
          status: 403,
          response: { code: 'NOT_JOINING_CONFIRMER' },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );
  });

  describe('a Team Lead who owns the client’s onboarding, not on the job, decides a vendor’s joining (T-2486a)', () => {
    const lead = { ...as('TL'), reportsToId: 'mgr' };
    const onboarding = {
      id: ME,
      role: 'TL',
      reportsToId: 'mgr',
      archivedAt: null,
    };
    /** The stored row: OTHER's vendor candidate, nobody on its job, at `stage`; `owner` owns the client's onboarding. */
    const stored = (
      stage: Stage,
      target: Stage,
      over: { owner?: string; joining?: object | null } = {},
    ) => {
      const owner = over.owner ?? ME;
      const db = {
        id: SUBMISSION,
        archivedAt: null,
        stage: stage as string,
        ownerId: OTHER,
        owner: { id: OTHER, reportsToId: ME },
        candidate: { archivedAt: null, vendorId: 'v1' },
        joining: over.joining === undefined ? { id: 'j' } : over.joining,
        requirement: {
          archivedAt: null,
          assignments: [],
          covers: [],
          client: {
            agencyId: lead.agencyId,
            managerId: 'mgr',
            onboardingOwnerId: owner,
            onboardingOwner: null,
          },
        },
      };
      prisma.submission.findFirst.mockImplementation(
        (args: { where: unknown }) =>
          Promise.resolve(
            matchesRow(args.where, db)
              ? {
                  ...row(db.stage as Stage),
                  owner: { id: OTHER, name: 'Deepa' },
                }
              : null,
          ),
      );
      // The writes of a move have their own specs; here the row is read back at its new stage.
      prisma.$transaction.mockImplementation((arg: unknown) => {
        if (Array.isArray(arg)) return Promise.all(arg);
        db.stage = target;
        return Promise.resolve();
      });
      movable.mockResolvedValue([]);
      prisma.rejectionReason.findFirst.mockResolvedValue({ id: 'r1' });
      const client = {
        managerId: 'mgr',
        onboardingOwner: { ...onboarding, id: owner },
        agency: { onboardingOwner: null },
      };
      prisma.submission.findUnique.mockResolvedValue({
        requirement: { client },
        _count: { stageChanges: 0 },
      });
      prisma.joining.findUnique.mockResolvedValue({
        id: 'j',
        submission: { requirement: { client } },
      });
    };

    it.each<[string, Stage, Stage]>([
      ['Joined', 'SELECTED', 'JOINED'],
      ['Joined over Not joined', 'DROPPED', 'JOINED'],
      ['Not joined', 'SELECTED', 'DROPPED'],
    ])('confirms %s and gets the row back', async (_label, from, to) => {
      stored(from, to);
      const res = await service.move(lead, SUBMISSION, {
        stage: to,
        rejectionReasonId: to === 'DROPPED' ? 'r1' : undefined,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({ stage: to, canMove: false });
    });

    it('asks the client’s Manager for a drop after joining: 403 (T-2516, D-22516a)', async () => {
      stored('JOINED', 'DROPPED');
      await expect(
        service.move(lead, SUBMISSION, {
          stage: 'DROPPED',
          rejectionReasonId: 'r1',
        }),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'NOT_STAGE_DECIDER' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each<[string, Stage, Stage, Parameters<typeof stored>[2]]>([
      ['any other move', 'SELECTED', 'SCREENING', {}],
      [
        'a drop before there is a joining',
        'SELECTED',
        'DROPPED',
        { joining: null },
      ],
      ['a change inside Joined', 'JOINED', 'JOINED', {}],
      [
        'Joined at a client whose onboarding is someone else’s',
        'SELECTED',
        'JOINED',
        { owner: OTHER },
      ],
    ])('is still 404 for %s', async (_label, from, to, over) => {
      stored(from, to, over);
      await expect(
        service.move(lead, SUBMISSION, { stage: to }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('gives a Recruiter or a Manager nothing more', async () => {
      stored('SELECTED', 'JOINED');
      for (const role of ['RECRUITER', 'MANAGER'] as const) {
        await expect(
          service.move({ ...lead, role }, SUBMISSION, { stage: 'JOINED' }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      }
    });
  });

  describe('move', () => {
    it('changes the stage and logs who, from, to and the note in one transaction', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(row('INTERESTED'))
        .mockResolvedValueOnce(row('SCREENING'));
      const res = await service.move(as('MANAGER'), SUBMISSION, {
        stage: 'SCREENING',
        note: 'Spoke on the phone.',
      });
      expect(prisma.submission.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: SUBMISSION },
              { requirement: { client: { managerId: ME } } },
              ACTIVE,
            ],
          },
        }),
      );
      expect(tx.submission.updateMany).toHaveBeenCalledWith({
        where: { id: SUBMISSION, stage: 'INTERESTED' },
        data: {
          stage: 'SCREENING',
          status: null,
          customStageId: null,
          rejectionReasonId: null,
        },
      });
      expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
        data: {
          submissionId: SUBMISSION,
          fromStage: 'INTERESTED',
          toStage: 'SCREENING',
          toStatus: null,
          toCustomStageId: null,
          changedById: ME,
          note: 'Spoke on the phone.',
        },
      });
      expect(res.stage).toBe('SCREENING');
    });

    it('asks the pipeline rules and stops without changing anything when they refuse', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(row('INTERESTED'));
      vi.mocked(assertMoveAllowed).mockRejectedValueOnce(
        new BadRequestException('Screening is switched off for this agency.'),
      );
      await expect(
        service.move(as('MANAGER'), SUBMISSION, {
          stage: 'SCREENING',
          note: 'Hi',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(assertMoveAllowed).toHaveBeenLastCalledWith(reads, {
        submissionId: SUBMISSION,
        from: 'INTERESTED',
        to: 'SCREENING',
        note: 'Hi',
      });
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    });

    it('asks for the client form before the stage changes, and moves nobody without it (T-2535)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(row('INTERESTED'));
      vi.mocked(takeClientFormForMove).mockRejectedValueOnce(
        new ConflictException('form'),
      );
      await expect(
        service.move(as('MANAGER'), SUBMISSION, {
          stage: 'INTERVIEW_COMPLETED',
        }),
      ).rejects.toThrow('form');
      expect(takeClientFormForMove).toHaveBeenLastCalledWith(tx, {
        submissionId: SUBMISSION,
        from: 'INTERESTED',
        to: 'INTERVIEW_COMPLETED',
      });
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    });

    it('closes the interview on a move into Interview completed, in the same transaction (T-2521)', async () => {
      vi.mocked(closeInterviewOnMove).mockClear();
      prisma.submission.findFirst.mockResolvedValueOnce(
        row('INTERVIEW_SCHEDULED'),
      );
      await service.move(as('MANAGER'), SUBMISSION, {
        stage: 'INTERVIEW_COMPLETED',
        note: 'Went well.',
      });
      expect(closeInterviewOnMove).toHaveBeenCalledExactlyOnceWith(tx, {
        submissionId: SUBMISSION,
        from: 'INTERVIEW_SCHEDULED',
        to: 'INTERVIEW_COMPLETED',
        status: null,
        changedById: ME,
        note: 'Went well.',
        now: expect.any(Date),
      });
    });

    it.each<[Stage, Stage]>([['INTERVIEW_COMPLETED', 'INTERVIEW_COMPLETED']])(
      'leaves the interview alone on a move from %s to %s (T-2521)',
      async (from, to) => {
        vi.mocked(closeInterviewOnMove).mockClear();
        prisma.submission.findFirst.mockResolvedValueOnce(row(from));
        await service
          .move(as('MANAGER'), SUBMISSION, {
            stage: to,
            ...(from === to && { status: 'SELECTED_HOLD' as const }),
          })
          .catch(() => undefined);
        expect(closeInterviewOnMove).not.toHaveBeenCalled();
      },
    );

    it('allows a move back to an earlier stage', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(row('DROPPED'));
      await service.move(as('BOSS'), SUBMISSION, { stage: 'INTERESTED' });
      expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStage: 'DROPPED',
          toStage: 'INTERESTED',
          note: null,
        }),
      });
    });

    it('moves to Joined once the submission has a joining row (T-432, D-095)', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(row('SELECTED'))
        .mockResolvedValueOnce(row('JOINED'));
      const res = await service.move(as('BOSS'), SUBMISSION, {
        stage: 'JOINED',
      });
      expect(prisma.joining.findUnique).toHaveBeenCalledWith({
        where: { submissionId: SUBMISSION },
        select: { id: true },
      });
      expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStage: 'SELECTED',
          toStage: 'JOINED',
        }),
      });
      expect(res.stage).toBe('JOINED');
    });

    it('refuses Joined without a joining row (400) and writes nothing', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(row('SELECTED'));
      prisma.joining.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.move(as('BOSS'), SUBMISSION, { stage: 'JOINED' }),
      ).rejects.toThrow(new BadRequestException(NO_JOINING_DATE));
      expect(NO_JOINING_DATE).toBe('Set the joining date first.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('confirming a Pending joining (T-2240, D-22240) and who confirms Joined (T-2363, D-22363)', () => {
      const tlUnder = (managerId: string, id = ME) => ({
        id,
        role: 'TL',
        reportsToId: managerId,
        archivedAt: null,
      });
      const clientOf = (
        managerId: string,
        onboardingOwner: unknown,
        agencyDefault: unknown = null,
      ) => ({
        managerId,
        onboardingOwner,
        agency: { onboardingOwner: agencyDefault },
      });
      /** The submission `assertOutcomeDecider` reads. */
      const submissionAt = (
        client: ReturnType<typeof clientOf>,
        joinedBefore = 0,
        joining: { id: string } | null = { id: 'j' },
      ) => ({
        joining,
        requirement: { client },
        _count: { stageChanges: joinedBefore },
      });
      const NOT_CONFIRMER = notJoiningConfirmer();

      it('refuses Joined with the code NOT_JOINING_CONFIRMER', () => {
        expect(NOT_CONFIRMER.getStatus()).toBe(403);
        expect(NOT_CONFIRMER.getResponse()).toMatchObject({
          code: NOT_JOINING_CONFIRMER,
          message: expect.stringContaining('onboarding owner'),
        });
      });

      it.each<[Role, ReturnType<typeof clientOf>]>([
        // A Recruiter never confirms.
        ['RECRUITER', clientOf('m', null)],
        // A TL on the line, but another TL is the named onboarding owner.
        ['TL', clientOf('m', tlUnder('m', OTHER))],
        // A TL with no named owner: the Manager confirms by fallback.
        ['TL', clientOf('m', null)],
        // The client's Manager, but a TL is the named onboarding owner.
        ['MANAGER', clientOf(ME, tlUnder(ME, OTHER))],
        // The client's Manager, but a valid agency default owns onboarding.
        ['MANAGER', clientOf(ME, null, tlUnder(ME, OTHER))],
      ])(
        'is 403 NOT_JOINING_CONFIRMER to Joined for a %s who is not the onboarding owner, and writes nothing',
        async (role, client) => {
          prisma.submission.findFirst.mockResolvedValueOnce(row('SELECTED'));
          prisma.submission.findUnique.mockResolvedValue(submissionAt(client));
          await expect(
            service.move(as(role), SUBMISSION, { stage: 'JOINED' }),
          ).rejects.toThrow(NOT_CONFIRMER);
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it('reads who confirms from the submission being moved', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(row('SELECTED'));
        prisma.submission.findUnique.mockResolvedValue(
          submissionAt(clientOf(ME, null)),
        );
        await service.move(as('MANAGER'), SUBMISSION, { stage: 'JOINED' });
        expect(prisma.submission.findUnique).toHaveBeenCalledWith({
          where: { id: SUBMISSION },
          select: expect.objectContaining({
            _count: {
              select: { stageChanges: { where: { toStage: 'JOINED' } } },
            },
          }),
        });
      });

      it.each<[string, Role, ReturnType<typeof clientOf>]>([
        [
          'the named onboarding owner (a TL)',
          'TL',
          clientOf('m', tlUnder('m')),
        ],
        [
          'the agency default (a TL) when none is named',
          'TL',
          clientOf('m', null, tlUnder('m')),
        ],
        [
          'the client’s Manager by fallback when neither is valid',
          'MANAGER',
          clientOf(ME, tlUnder('m2', OTHER), tlUnder('m2', OTHER)),
        ],
        [
          'the Owner, whoever owns onboarding',
          'BOSS',
          clientOf('m', tlUnder('m', OTHER)),
        ],
      ])('lets %s confirm Joined', async (_, role, client) => {
        prisma.submission.findFirst
          .mockResolvedValueOnce(row('SELECTED'))
          .mockResolvedValueOnce(row('JOINED'));
        prisma.submission.findUnique.mockResolvedValue(submissionAt(client));
        const res = await service.move(as(role), SUBMISSION, {
          stage: 'JOINED',
        });
        expect(res.stage).toBe('JOINED');
      });

      it('is 403 NOT_OUTCOME_DECIDER to Not joined for a Team Lead who does not decide the joining, and writes nothing', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(row('SELECTED'));
        prisma.submission.findUnique.mockResolvedValue(
          submissionAt(clientOf('m', null)),
        );
        await expect(
          service.move(as('TL'), SUBMISSION, { stage: 'DROPPED' }),
        ).rejects.toMatchObject({
          status: 403,
          response: notOutcomeDecider().getResponse(),
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("still lets the client's Manager confirm Not joined while a TL owns onboarding (D-22240)", async () => {
        prisma.submission.findFirst
          .mockResolvedValueOnce(row('SELECTED'))
          .mockResolvedValueOnce(row('DROPPED'));
        prisma.submission.findUnique.mockResolvedValue(
          submissionAt(clientOf(ME, tlUnder(ME, OTHER))),
        );
        const res = await service.move(as('MANAGER'), SUBMISSION, {
          stage: 'DROPPED',
        });
        expect(res.stage).toBe('DROPPED');
      });

      it('is 403 NOT_STAGE_DECIDER for a Team Lead dropping a candidate with no joining, the onboarding owner included (T-2516)', async () => {
        for (const client of [
          clientOf('m', null),
          clientOf('m', tlUnder('m')),
        ]) {
          prisma.submission.findFirst.mockResolvedValueOnce(row('SELECTED'));
          prisma.submission.findUnique.mockResolvedValue(
            submissionAt(client, 0, null),
          );
          await expect(
            service.move(as('TL'), SUBMISSION, { stage: 'DROPPED' }),
          ).rejects.toThrow(notStageDecider('Dropped'));
        }
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is 403 from Not joined back to Joined for the client’s Manager who is not the onboarding owner', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(row('DROPPED'));
        prisma.submission.findUnique.mockResolvedValue(
          submissionAt(clientOf(ME, tlUnder(ME, OTHER))),
        );
        await expect(
          service.move(as('MANAGER'), SUBMISSION, { stage: 'JOINED' }),
        ).rejects.toThrow(NOT_CONFIRMER);
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it.each<Role>(['TL', 'RECRUITER'])(
        'is 403 NOT_OUTCOME_DECIDER for a %s moving a dropped joiner back to Joined, and writes nothing (T-2541)',
        async (role) => {
          prisma.submission.findFirst.mockResolvedValueOnce(row('DROPPED'));
          prisma.submission.findUnique.mockResolvedValue(
            submissionAt(clientOf('m', tlUnder('m', OTHER)), 1),
          );
          await expect(
            service.move(as(role), SUBMISSION, { stage: 'JOINED' }),
          ).rejects.toMatchObject({
            status: 403,
            response: notOutcomeDecider(true).getResponse(),
          });
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it.each<[string, Role, ReturnType<typeof clientOf>]>([
        ['the onboarding owner', 'TL', clientOf('m', tlUnder('m'))],
        [
          'the client’s Manager while a TL owns onboarding',
          'MANAGER',
          clientOf(ME, tlUnder(ME, OTHER)),
        ],
        ['the Owner', 'BOSS', clientOf('m', null)],
      ])(
        'lets %s move a dropped joiner back to Joined (T-2541)',
        async (_, role, client) => {
          prisma.submission.findFirst
            .mockResolvedValueOnce(row('DROPPED'))
            .mockResolvedValueOnce(row('JOINED'));
          prisma.submission.findUnique.mockResolvedValue(
            submissionAt(client, 1),
          );
          // What the move releases is tested with `changeStage`; here only who gets to it.
          prisma.$transaction.mockResolvedValueOnce(undefined);
          const res = await service.move(as(role), SUBMISSION, {
            stage: 'JOINED',
          });
          expect(prisma.$transaction).toHaveBeenCalledTimes(1);
          expect(res.stage).toBe('JOINED');
        },
      );

      it('refuses Joined when the submission is gone (read like a stranger’s)', async () => {
        prisma.submission.findUnique.mockResolvedValue(null);
        await expect(
          assertOutcomeDecider(prisma as never, as('MANAGER'), {
            submissionId: SUBMISSION,
            from: 'SELECTED',
            to: 'JOINED',
          }),
        ).rejects.toThrow(NOT_CONFIRMER);
      });

      it('reads nothing for the Owner or a move that confirms no outcome', async () => {
        await assertOutcomeDecider(prisma as never, as('BOSS'), {
          submissionId: SUBMISSION,
          from: 'SELECTED',
          to: 'JOINED',
        });
        await assertOutcomeDecider(prisma as never, as('TL'), {
          submissionId: SUBMISSION,
          from: 'SCREENING',
          to: 'INTERVIEW_COMPLETED',
        });
        expect(prisma.submission.findUnique).not.toHaveBeenCalled();
      });
    });

    it('does not look for a joining row on any other stage', async () => {
      await service.move(as('BOSS'), SUBMISSION, { stage: 'SCREENING' });
      expect(prisma.joining.findUnique).not.toHaveBeenCalled();
    });

    it.each<[Role, Stage]>([
      ['RECRUITER', 'SELECTED'],
      ['RECRUITER', 'DROPPED'],
      ['TL', 'SELECTED'],
      ['TL', 'DROPPED'],
      // Not this client's Manager (the write scope hides the row from them first; the rule refuses them too).
      ['MANAGER', 'SELECTED'],
      ['MANAGER', 'DROPPED'],
    ])(
      'sends a %s’s move to %s to a request (403 NOT_STAGE_DECIDER) and writes nothing (T-800, T-2516)',
      async (role, stage) => {
        const refusal = await service
          .move(as(role), SUBMISSION, { stage })
          .catch((e: unknown) => e);
        expect((refusal as ForbiddenException).getResponse()).toEqual({
          statusCode: 403,
          error: 'Forbidden',
          code: 'NOT_STAGE_DECIDER',
          message: `Only the client's Manager or the Owner moves a candidate to ${STAGE_LABEL[stage]}. Send a request instead.`,
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each<Stage>(['SELECTED', 'DROPPED'])(
      'lets the client’s Manager and the Owner move to %s directly (T-2516)',
      async (stage) => {
        await service.move({ ...as('MANAGER'), id: OTHER }, SUBMISSION, {
          stage,
        });
        await service.move(as('BOSS'), SUBMISSION, { stage });
        expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      },
    );

    it('sends a Recruiter’s move to Joined to the onboarding owner (403 NOT_JOINING_CONFIRMER, T-2363), even before the joining date', async () => {
      prisma.joining.findUnique.mockResolvedValue(null);
      await expect(
        service.move(as('RECRUITER'), SUBMISSION, { stage: 'JOINED' }),
      ).rejects.toThrow(notJoiningConfirmer());
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets a Recruiter and a Team Lead move to any other stage', async () => {
      await service.move(as('RECRUITER'), SUBMISSION, { stage: 'SCREENING' });
      await service.move(as('TL'), SUBMISSION, { stage: 'SCREENING' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it("names a stage by the agency's own name when it refuses a move (T-2508)", async () => {
      stageRules.mockResolvedValue([
        { stage: 'INTERESTED', label: 'New profile', allowedFrom: [] },
        { stage: 'DROPPED', label: 'Closed', allowedFrom: [] },
      ]);
      await expect(
        service.move(as('BOSS'), SUBMISSION, { stage: 'INTERESTED' }),
      ).rejects.toThrow('This candidate is already at New profile.');
      await expect(
        service.move(as('RECRUITER'), SUBMISSION, { stage: 'DROPPED' }),
      ).rejects.toThrow(notStageDecider('Closed'));
    });

    it('refuses the stage it is already at (400) and writes nothing', async () => {
      await expect(
        service.move(as('BOSS'), SUBMISSION, { stage: 'INTERESTED' }),
      ).rejects.toThrow(
        new BadRequestException('This candidate is already at Interested.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 404 outside the caller’s scope', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.move(as('RECRUITER'), SUBMISSION, { stage: 'JOINED' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('answers 409 and logs nothing when someone moved it meanwhile', async () => {
      tx.submission.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.move(as('BOSS'), SUBMISSION, { stage: 'JOINED' }),
      ).rejects.toThrow(new ConflictException(MOVED_MEANWHILE));
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    });

    describe('custom stages (T-2456, D-22456)', () => {
      const C1 = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d01';
      const C2 = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d02';
      const live = (kind: Stage) => ({ kind, archivedAt: null });
      const inCustom = (stage: Stage, status: string | null = null) => ({
        ...row(stage),
        status,
        customStage: { id: C1, label: 'Client round 2' },
      });
      beforeEach(() => vi.mocked(assertMoveAllowed).mockClear());

      it('moves to a custom stage of another stage after checking it in the caller agency', async () => {
        prisma.pipelineCustomStage.findFirst.mockResolvedValueOnce(
          live('SCREENING'),
        );
        tx.$queryRaw.mockResolvedValueOnce([
          { kind: 'SCREENING', archived: false },
        ]);
        await service.move(as('MANAGER'), SUBMISSION, {
          stage: 'SCREENING',
          customStageId: C1,
        });
        expect(prisma.pipelineCustomStage.findFirst).toHaveBeenCalledWith({
          where: {
            id: C1,
            agencyId: '00000000-0000-4000-8000-000000000001',
          },
          select: { kind: true, archivedAt: true },
        });
        expect(assertMoveAllowed).toHaveBeenCalled();
        expect(tx.submission.updateMany.mock.calls[0][0].data).toMatchObject({
          stage: 'SCREENING',
          customStageId: C1,
        });
        expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ toCustomStageId: C1 }),
        });
      });

      it('is 404 for a custom stage of another agency (or none) and writes nothing', async () => {
        await expect(
          service.move(as('BOSS'), SUBMISSION, {
            stage: 'SCREENING',
            customStageId: C1,
          }),
        ).rejects.toThrow(new NotFoundException(CUSTOM_STAGE_NOT_FOUND));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is 400 for an archived custom stage', async () => {
        prisma.pipelineCustomStage.findFirst.mockResolvedValueOnce({
          kind: 'SCREENING',
          archivedAt: new Date(),
        });
        await expect(
          service.move(as('BOSS'), SUBMISSION, {
            stage: 'SCREENING',
            customStageId: C1,
          }),
        ).rejects.toThrow(new BadRequestException(CUSTOM_STAGE_GONE));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is 400 for a custom stage of another kind', async () => {
        prisma.pipelineCustomStage.findFirst.mockResolvedValueOnce(
          live('INTERVIEW_SCHEDULED'),
        );
        await expect(
          service.move(as('BOSS'), SUBMISSION, {
            stage: 'SCREENING',
            customStageId: C1,
          }),
        ).rejects.toThrow(new BadRequestException(CUSTOM_STAGE_OTHER_STAGE));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('moves between the columns of one stage with a log row, no rules, no approval, the status kept', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('DROPPED', 'REJECTED'),
        );
        prisma.pipelineCustomStage.findFirst.mockResolvedValueOnce(
          live('DROPPED'),
        );
        tx.$queryRaw.mockResolvedValueOnce([
          { kind: 'DROPPED', archived: false },
        ]);
        tx.submission.findUniqueOrThrow.mockResolvedValueOnce({
          stage: 'DROPPED',
          status: 'REJECTED',
          rejectionReasonId: 'r1',
          customStageId: C1,
        });
        // A Recruiter may move a Dropped candidate between Dropped's columns: no request (T-800 does not apply).
        await service.move(as('RECRUITER'), SUBMISSION, {
          stage: 'DROPPED',
          customStageId: C2,
        });
        expect(assertMoveAllowed).not.toHaveBeenCalled();
        expect(tx.submission.updateMany).toHaveBeenCalledWith({
          where: {
            id: SUBMISSION,
            stage: 'DROPPED',
            status: 'REJECTED',
            customStageId: C1,
          },
          data: {
            stage: 'DROPPED',
            status: 'REJECTED',
            customStageId: C2,
            rejectionReasonId: 'r1',
          },
        });
        expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            fromStage: 'DROPPED',
            toStage: 'DROPPED',
            fromCustomStageId: C1,
            toCustomStageId: C2,
          }),
        });
        expect(tx.joining.updateMany).not.toHaveBeenCalled();
      });

      it('moves back to the base column of the same stage on an explicit null', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('SCREENING'),
        );
        await service.move(as('BOSS'), SUBMISSION, {
          stage: 'SCREENING',
          customStageId: null,
        });
        expect(prisma.pipelineCustomStage.findFirst).not.toHaveBeenCalled();
        expect(tx.$queryRaw).not.toHaveBeenCalled();
        expect(assertMoveAllowed).not.toHaveBeenCalled();
        expect(tx.submission.updateMany.mock.calls[0][0].data).toMatchObject({
          customStageId: null,
        });
      });

      it('keeps the custom stage on a status-only change that leaves it out', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('DROPPED', 'REJECTED'),
        );
        tx.submission.findUniqueOrThrow.mockResolvedValueOnce({
          stage: 'DROPPED',
          status: 'REJECTED',
          rejectionReasonId: 'r1',
          customStageId: C1,
        });
        await service.move(as('BOSS'), SUBMISSION, {
          stage: 'DROPPED',
          status: 'NOT_INTERESTED',
        });
        expect(prisma.pipelineCustomStage.findFirst).not.toHaveBeenCalled();
        expect(tx.$queryRaw).not.toHaveBeenCalled();
        expect(tx.submission.updateMany.mock.calls[0][0].data).toMatchObject({
          stage: 'DROPPED',
          status: 'NOT_INTERESTED',
          customStageId: C1,
        });
        expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            fromCustomStageId: C1,
            toCustomStageId: C1,
            fromStatus: 'REJECTED',
            toStatus: 'NOT_INTERESTED',
          }),
        });
      });

      it('refuses a same-stage move that leaves the custom stage out and changes nothing (400)', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('SCREENING'),
        );
        await expect(
          service.move(as('BOSS'), SUBMISSION, { stage: 'SCREENING' }),
        ).rejects.toThrow(
          new BadRequestException(
            'This candidate is already at Client round 2.',
          ),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('refuses the custom stage it is already in (400)', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('SCREENING'),
        );
        await expect(
          service.move(as('BOSS'), SUBMISSION, {
            stage: 'SCREENING',
            customStageId: C1,
          }),
        ).rejects.toThrow(
          new BadRequestException(
            'This candidate is already at Client round 2.',
          ),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('clears the custom stage on a move to another stage that names none', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(
          inCustom('SCREENING'),
        );
        await service.move(as('BOSS'), SUBMISSION, {
          stage: 'INTERVIEW_COMPLETED',
        });
        expect(assertMoveAllowed).toHaveBeenCalled();
        expect(tx.submission.updateMany.mock.calls[0][0].data).toMatchObject({
          stage: 'INTERVIEW_COMPLETED',
          customStageId: null,
        });
      });

      it.each<Stage>(['SELECTED', 'DROPPED'])(
        'still sends a Recruiter’s move to a custom stage of %s to a request (403)',
        async (stage) => {
          prisma.pipelineCustomStage.findFirst.mockResolvedValueOnce(
            live(stage),
          );
          await expect(
            service.move(as('RECRUITER'), SUBMISSION, {
              stage,
              customStageId: C1,
            }),
          ).rejects.toThrow(notStageDecider(STAGE_LABEL[stage]));
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it('filters the list by a custom stage, or the base column', async () => {
        await service.list(as('BOSS'), {
          stage: 'SCREENING',
          customStageId: C1,
          page: 1,
          pageSize: 10,
        });
        expect(
          prisma.submission.findMany.mock.calls[0][0].where.AND,
        ).toContainEqual({ customStageId: C1 });
        await service.list(as('BOSS'), {
          stage: 'SCREENING',
          customStageId: 'none',
          page: 1,
          pageSize: 10,
        });
        expect(
          prisma.submission.findMany.mock.calls[1][0].where.AND,
        ).toContainEqual({ customStageId: null });
        expect(
          prisma.submission.count.mock.calls[1][0].where.AND,
        ).toContainEqual({ customStageId: null });
      });

      it('selects the custom stage on every submission and the stage log', async () => {
        await service.list(as('BOSS'), { page: 1, pageSize: 10 });
        expect(
          prisma.submission.findMany.mock.calls[0][0].select.customStage,
        ).toEqual({ select: { id: true, label: true } });
        await service.stageChanges(as('BOSS'), SUBMISSION, {
          page: 1,
          pageSize: 10,
        });
        const select =
          prisma.submissionStageChange.findMany.mock.calls[0][0].select;
        expect(select.fromCustomStage).toEqual({
          select: { id: true, label: true },
        });
        expect(select.toCustomStage).toEqual({
          select: { id: true, label: true },
        });
      });
    });
  });

  describe('stageChanges', () => {
    it('checks the submission is visible, then pages its log newest first', async () => {
      prisma.submissionStageChange.findMany.mockResolvedValueOnce([
        {
          id: OTHER,
          fromStage: null,
          toStage: 'INTERESTED',
          note: null,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: CREATED,
          _count: { noteEdits: 2 },
        },
      ]);
      prisma.submissionStageChange.count.mockResolvedValueOnce(1);
      const page = await service.stageChanges(as('TL'), SUBMISSION, {
        page: 1,
        pageSize: 20,
      });
      expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { submissionId: SUBMISSION },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 20,
        }),
      );
      expect(page).toEqual({
        items: [
          {
            id: OTHER,
            fromStage: null,
            toStage: 'INTERESTED',
            note: null,
            changedBy: { id: ME, name: 'Deepa' },
            editCount: 2,
            createdAt: CREATED.toISOString(),
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
    });

    it('is a 404 outside the caller’s scope', async () => {
      // Outside both the staff scope and the partner fallback (T-2494).
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      await expect(
        service.stageChanges(as('RECRUITER'), SUBMISSION, {
          page: 1,
          pageSize: 20,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
    });
  });

  describe('joiningEmails (T-1728, T-2398a)', () => {
    const SENT_AT = new Date('2026-10-11T05:00:00Z');
    const email = (status: 'SENT' | 'FAILED', error: string | null) => ({
      id: OTHER,
      toEmails: 'rec@x.test',
      ccEmails: '',
      subject: 'Joining confirmation',
      status,
      error,
      createdAt: SENT_AT,
    });
    let joiningEmail: Record<'findMany' | 'count', ReturnType<typeof vi.fn>>;

    beforeEach(() => {
      joiningEmail = { findMany: vi.fn(), count: vi.fn() };
      Object.assign(prisma, { joiningEmail });
    });

    it('shows an old row’s raw relay reason as the plain sentence, and null stays null', async () => {
      joiningEmail.findMany.mockResolvedValueOnce([
        email('FAILED', 'connect ECONNREFUSED smtp.example.com:587'),
        email('SENT', null),
      ]);
      joiningEmail.count.mockResolvedValueOnce(2);
      const page = await service.joiningEmails(as('TL'), SUBMISSION, {
        page: 1,
        pageSize: 20,
      });
      expect(joiningEmail.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { submissionId: SUBMISSION },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 20,
        }),
      );
      expect(page.items.map((i) => i.error)).toEqual([MAIL_SEND_FAILED, null]);
      expect(JSON.stringify(page)).not.toMatch(
        /smtp\.example\.com|587|ECONNREFUSED/,
      );
      expect(page.items[0]?.createdAt).toBe(SENT_AT.toISOString());
      expect(page.total).toBe(2);
    });

    it('is a 404 outside the caller’s scope', async () => {
      // Outside both the staff scope and the partner fallback (T-2494).
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      await expect(
        service.joiningEmails(as('RECRUITER'), SUBMISSION, {
          page: 1,
          pageSize: 20,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(joiningEmail.findMany).not.toHaveBeenCalled();
    });
  });

  describe('stageRemarkEdits (T-1640, T-2410)', () => {
    const CHANGE = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
    const query = { page: 1, pageSize: 20 };

    beforeEach(() => {
      prisma.submissionStageChange.findFirst.mockResolvedValue({ id: CHANGE });
      prisma.submissionStageChangeNoteEdit.findMany.mockResolvedValue([
        {
          id: OTHER,
          previousNote: 'old',
          newNote: 'new',
          reason: 'Typo',
          editedBy: { id: ME, name: 'Deepa' },
          createdAt: CREATED,
        },
      ]);
      prisma.submissionStageChangeNoteEdit.count.mockResolvedValue(1);
    });

    it('pages the edits of a change of this submission, newest first', async () => {
      const page = await service.stageRemarkEdits(
        as('TL'),
        SUBMISSION,
        CHANGE,
        query,
      );
      expect(prisma.submissionStageChange.findFirst).toHaveBeenCalledWith({
        where: { id: CHANGE, submissionId: SUBMISSION },
        select: { id: true },
      });
      expect(
        prisma.submissionStageChangeNoteEdit.findMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            stageChangeId: CHANGE,
            stageChange: { submissionId: SUBMISSION },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 20,
        }),
      );
      expect(page).toEqual({
        items: [
          {
            id: OTHER,
            previousNote: 'old',
            newNote: 'new',
            reason: 'Typo',
            editedBy: { id: ME, name: 'Deepa' },
            createdAt: CREATED.toISOString(),
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
    });

    it('a change with no edits is an empty page, not a 404', async () => {
      prisma.submissionStageChangeNoteEdit.findMany.mockResolvedValueOnce([]);
      prisma.submissionStageChangeNoteEdit.count.mockResolvedValueOnce(0);
      await expect(
        service.stageRemarkEdits(as('TL'), SUBMISSION, CHANGE, query),
      ).resolves.toMatchObject({ items: [], total: 0 });
    });

    it('an unknown change, or one of another submission, is a 404 (T-2410)', async () => {
      prisma.submissionStageChange.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.stageRemarkEdits(as('TL'), SUBMISSION, CHANGE, query),
      ).rejects.toThrow(NotFoundException);
      expect(
        prisma.submissionStageChangeNoteEdit.findMany,
      ).not.toHaveBeenCalled();
    });

    it('is a 404 when the submission is outside the caller’s scope', async () => {
      // Outside both the staff scope and the partner fallback (T-2494).
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      await expect(
        service.stageRemarkEdits(as('RECRUITER'), SUBMISSION, CHANGE, query),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.submissionStageChange.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('earlierAttempts (T-1754, FLOW-023)', () => {
    const page = { page: 1, pageSize: 20 };
    const row = (reason: { label: string } | null, note: string | null) => ({
      id: OTHER,
      submissionId: '5f5f5f5f-1111-4111-8111-000000000001',
      fromStage: 'SHORTLISTED',
      toStage: 'DROPPED',
      note,
      changedBy: { id: ME, name: 'Deepa' },
      createdAt: CREATED,
      _count: { noteEdits: 1 },
      submission: { owner: { id: ME, name: 'Deepa' }, rejectionReason: reason },
    });

    it('pages the log of other submissions of the same candidate and job, in scope', async () => {
      prisma.submissionStageChange.findMany.mockResolvedValueOnce([
        row({ label: 'Salary expectation' }, 'Salary too high'),
      ]);
      prisma.submissionStageChange.count.mockResolvedValueOnce(1);
      const res = await service.earlierAttempts(as('TL'), SUBMISSION, page);
      const args = prisma.submissionStageChange.findMany.mock.calls[0][0] as {
        where: { submission: { AND: unknown[] } };
      };
      expect(args.where.submission.AND[0]).toEqual({
        candidateId: CANDIDATE,
        requirementId: REQUIREMENT,
        id: { not: SUBMISSION },
        createdAt: { lt: CREATED },
      });
      expect(args.where.submission.AND).toHaveLength(3);
      expect(res.items[0]).toMatchObject({
        note: 'Salary too high',
        editCount: 1,
        attemptRejectionReason: 'Salary expectation',
        attemptOwner: { id: ME, name: 'Deepa' },
      });
    });

    it('has no reason when none was chosen', async () => {
      prisma.submissionStageChange.findMany.mockResolvedValueOnce([
        row(null, null),
      ]);
      prisma.submissionStageChange.count.mockResolvedValueOnce(1);
      const res = await service.earlierAttempts(as('TL'), SUBMISSION, page);
      expect(res.items[0].attemptRejectionReason).toBeNull();
    });

    it('is a 404 outside the caller’s scope and reads nothing', async () => {
      // Outside both the staff scope and the partner fallback (T-2494).
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      await expect(
        service.earlierAttempts(as('RECRUITER'), SUBMISSION, page),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
    });
  });

  describe('same job block (T-1727, FLOW-023)', () => {
    const now = new Date('2026-12-01T00:00:00Z');

    it('blocks a standing submission for good and a drop for 30 days, measured from the drop log', () => {
      const where = sameJobBlock(CANDIDATE, REQUIREMENT, now);
      const cutoff = new Date('2026-11-01T00:00:00Z');
      expect(where.candidateId).toBe(CANDIDATE);
      expect(where.requirementId).toBe(REQUIREMENT);
      expect(where.OR).toEqual([
        { stage: { not: 'DROPPED' } },
        {
          stage: 'DROPPED',
          stageChanges: {
            some: { toStage: 'DROPPED', createdAt: { gt: cutoff } },
          },
        },
        {
          stage: 'DROPPED',
          stageChanges: { none: { toStage: 'DROPPED' } },
          updatedAt: { gt: cutoff },
        },
      ]);
      expect(SAME_JOB_BLOCK_DAYS).toBe(30);
    });

    it('moves the cutoff with the clock: exactly 30 days old is open, 29 days is blocked', () => {
      const drop29 = new Date(now.getTime() - 29 * 86_400_000);
      const drop30 = new Date(now.getTime() - 30 * 86_400_000);
      const cutoff = (
        sameJobBlock(CANDIDATE, REQUIREMENT, now).OR as {
          stageChanges?: { some?: { createdAt: { gt: Date } } };
        }[]
      )[1].stageChanges!.some!.createdAt.gt;
      expect(drop29.getTime() > cutoff.getTime()).toBe(true);
      expect(drop30.getTime() > cutoff.getTime()).toBe(false);
    });

    it('does not read updatedAt for a dropped row that has a drop log, so a remark edit cannot extend the block', () => {
      const or = sameJobBlock(CANDIDATE, REQUIREMENT, now).OR as Record<
        string,
        unknown
      >[];
      expect(or[1]).not.toHaveProperty('updatedAt');
    });

    it('does not filter by owner: the same recruiter is blocked like any other', () => {
      const where = sameJobBlock(CANDIDATE, REQUIREMENT, now);
      expect(JSON.stringify(where)).not.toContain('ownerId');
      expect(Object.keys(where).sort()).toEqual([
        'OR',
        'candidateId',
        'requirementId',
      ]);
    });

    it('still refuses a joined candidate when the same-job block has lapsed', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(null) // no blocking row on this job
        .mockResolvedValueOnce({ id: SUBMISSION }); // joined elsewhere
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new ConflictException(CANDIDATE_JOINED));
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('asks the database for the blocking row with that rule on create', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce({ id: SUBMISSION });
      await expect(
        service.create(as('RECRUITER'), {
          candidateId: CANDIDATE,
          requirementId: REQUIREMENT,
        }),
      ).rejects.toThrow(new ConflictException(ALREADY_SUBMITTED));
      const arg = prisma.submission.findFirst.mock.calls.find(
        (c: unknown[]) =>
          (c[0] as { where: { OR?: unknown } }).where.OR !== undefined,
      );
      expect(arg).toBeDefined();
    });
  });
  describe('findOne and list gaps (r2-16)', () => {
    it('findOne reads with the read scope and the live filter, 404 when nothing matches', async () => {
      prisma.submission.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      await expect(service.findOne(as('TL'), SUBMISSION)).rejects.toThrow(
        new NotFoundException(NO_SUBMISSION),
      );
      expect(prisma.submission.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: SUBMISSION }, submissionScope(as('TL')), LIVE_SUBMISSION],
      });
      // Then the partner fallback (T-2494): vendor rows in the partner tab's scope only.
      expect(prisma.submission.findFirst.mock.calls[1][0].where).toEqual({
        AND: [
          { id: SUBMISSION },
          partnerSubmissionScope(as('TL')),
          { candidate: { vendorId: { not: null } } },
          LIVE_SUBMISSION,
        ],
      });
    });

    it('lists an empty page past the last page with the real total', async () => {
      prisma.submission.findMany.mockResolvedValueOnce([]);
      prisma.submission.count.mockResolvedValueOnce(40);
      const page = await service.list(as('BOSS'), {
        page: 9,
        pageSize: 10,
      } as never);
      expect(page).toMatchObject({
        items: [],
        total: 40,
        page: 9,
        pageSize: 10,
      });
      expect(prisma.submission.findMany.mock.calls[0][0]).toMatchObject({
        skip: 80,
        take: 10,
      });
    });

    it('lists staff origin as candidates with no vendor under the plain scope', async () => {
      await service.list(as('MANAGER'), {
        page: 1,
        pageSize: 10,
        origin: 'STAFF',
      } as never);
      expect(prisma.submission.findMany.mock.calls[0][0].where.AND).toEqual([
        submissionScope(as('MANAGER')),
        LIVE_SUBMISSION,
        { candidate: { vendorId: null } },
      ]);
    });
  });

  describe('editStageRemark (T-1640)', () => {
    const CHANGE = '5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f';
    const dto = { note: 'New text', reason: 'Typo' } as never;
    let edit: {
      submissionStageChange: { findFirst: Fn; update: Fn };
      submissionStageChangeNoteEdit: { create: Fn };
    };
    type Fn = ReturnType<typeof vi.fn>;

    beforeEach(() => {
      edit = {
        submissionStageChange: {
          findFirst: vi.fn().mockResolvedValue({ note: 'Old text' }),
          update: vi.fn().mockResolvedValue({
            id: CHANGE,
            fromStage: 'INTERESTED',
            toStage: 'SCREENING',
            fromStatus: null,
            toStatus: null,
            note: 'New text',
            changedBy: { id: ME, name: 'Deepa' },
            createdAt: MOVED,
            _count: { noteEdits: 2 },
          }),
        },
        submissionStageChangeNoteEdit: { create: vi.fn() },
      };
      prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) =>
        fn(edit),
      );
    });

    it('is held to the write scope: a submission the caller may only read is a 404 before any lookup', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.editStageRemark(as('TL'), SUBMISSION, CHANGE, dto),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.submission.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: SUBMISSION },
          submissionWriteScope(as('TL')),
          LIVE_SUBMISSION,
        ],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 404 for a change that belongs to another submission, and writes nothing', async () => {
      edit.submissionStageChange.findFirst.mockResolvedValue(null);
      await expect(
        service.editStageRemark(as('BOSS'), SUBMISSION, CHANGE, dto),
      ).rejects.toThrow(new NotFoundException(NO_STAGE_CHANGE));
      expect(edit.submissionStageChange.findFirst).toHaveBeenCalledWith({
        where: { id: CHANGE, submissionId: SUBMISSION },
        select: { note: true },
      });
      expect(edit.submissionStageChangeNoteEdit.create).not.toHaveBeenCalled();
      expect(edit.submissionStageChange.update).not.toHaveBeenCalled();
    });

    it('refuses text that is unchanged (400) and writes nothing', async () => {
      await expect(
        service.editStageRemark(as('BOSS'), SUBMISSION, CHANGE, {
          note: 'Old text',
          reason: 'Nothing',
        } as never),
      ).rejects.toThrow(
        new BadRequestException('The remark is already this text.'),
      );
      expect(edit.submissionStageChangeNoteEdit.create).not.toHaveBeenCalled();
      expect(edit.submissionStageChange.update).not.toHaveBeenCalled();
    });

    it('writes the edit row with before and after, then the new note, and answers with the edit count', async () => {
      const res = await service.editStageRemark(
        as('RECRUITER'),
        SUBMISSION,
        CHANGE,
        dto,
      );
      expect(edit.submissionStageChangeNoteEdit.create).toHaveBeenCalledWith({
        data: {
          stageChangeId: CHANGE,
          previousNote: 'Old text',
          newNote: 'New text',
          reason: 'Typo',
          editedById: ME,
        },
      });
      expect(edit.submissionStageChange.update.mock.calls[0][0]).toMatchObject({
        where: { id: CHANGE },
        data: { note: 'New text' },
      });
      expect(res).toMatchObject({
        id: CHANGE,
        note: 'New text',
        editCount: 2,
        createdAt: MOVED.toISOString(),
      });
      expect(res).not.toHaveProperty('_count');
      expect(
        edit.submissionStageChangeNoteEdit.create.mock.invocationCallOrder[0],
      ).toBeLessThan(
        edit.submissionStageChange.update.mock.invocationCallOrder[0],
      );
    });

    it('records a null previous note when the row had none', async () => {
      edit.submissionStageChange.findFirst.mockResolvedValue({ note: null });
      await service.editStageRemark(as('BOSS'), SUBMISSION, CHANGE, dto);
      expect(
        edit.submissionStageChangeNoteEdit.create.mock.calls[0][0].data
          .previousNote,
      ).toBeNull();
    });
  });

  describe('duplicateCheck gaps (r2-16)', () => {
    it('skips the same-job read and the NOT clause without a requirement', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.submission.findMany.mockResolvedValue([]);
      prisma.submission.count.mockResolvedValue(0);
      const res = await service.duplicateCheck(as('BOSS'), {
        candidateId: CANDIDATE,
      } as never);
      expect(res).toMatchObject({
        alreadyOnThisJob: false,
        joined: false,
        activeElsewhere: [],
        activeElsewhereHidden: 0,
      });
      // Only the joined read hits submission.findFirst.
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.submission.count.mock.calls[0][0].where).not.toHaveProperty(
        'NOT',
      );
    });

    it('never reports a negative hidden count', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.submission.count.mockResolvedValueOnce(1).mockResolvedValueOnce(4);
      const res = await service.duplicateCheck(as('BOSS'), {
        candidateId: CANDIDATE,
      } as never);
      expect(res.activeElsewhereHidden).toBe(0);
    });

    it('checks the candidate with the write scope and live rows only', async () => {
      await service.duplicateCheck(as('TL'), {
        candidateId: CANDIDATE,
      } as never);
      expect(prisma.candidate.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: CANDIDATE },
          candidateWriteScope(as('TL')),
          { archivedAt: null },
        ],
      });
    });
  });

  describe('create gaps (r2-16)', () => {
    const dto = { candidateId: CANDIDATE, requirementId: REQUIREMENT };
    const candidateRow = (extra: Record<string, unknown> = {}) => ({
      id: CANDIDATE,
      code: 12,
      name: 'Deepa',
      vendorId: null,
      submittedByVendorUserId: null,
      customFields: {},
      ...extra,
    });
    const requirementRow = (client: Record<string, unknown> = {}) => ({
      id: REQUIREMENT,
      code: 3,
      status: 'OPEN',
      approvalStatus: 'APPROVED',
      client: { archivedAt: null, requiredSubmissionFields: [], ...client },
    });

    beforeEach(() => {
      prisma.candidate.findFirst.mockResolvedValue(candidateRow());
      prisma.requirement.findFirst.mockResolvedValue(requirementRow());
      prisma.submission.findFirst.mockResolvedValue(null);
      prisma.submission.findMany.mockResolvedValue([]);
      vi.mocked(notifyReuse).mockClear();
      vi.mocked(assertWithinVendorCaps).mockClear();
      vi.mocked(assertWithinSeatCap).mockClear();
    });

    it('refuses a missing agency-required custom field (400) and writes nothing', async () => {
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f1', label: 'PAN' },
      ]);
      await expect(service.create(as('TL'), dto)).rejects.toMatchObject({
        status: 400,
        response: {
          message: 'Fill in PAN on the candidate before submitting.',
          code: 'CANDIDATE_INCOMPLETE',
        },
      });
      expect(prisma.customField.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: as('TL').agencyId,
          entity: 'CANDIDATE',
          archivedAt: null,
          requiredAtSubmission: true,
        },
        select: { id: true, label: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: expect.any(Number),
      });
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('accepts a candidate who has the required custom field', async () => {
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f1', label: 'PAN' },
      ]);
      prisma.candidate.findFirst.mockResolvedValue(
        candidateRow({ customFields: { f1: 'ABCDE1234F' } }),
      );
      await expect(service.create(as('TL'), dto)).resolves.toBeDefined();
    });

    it('skips the custom-field read for a published job and the requirement scope with it', async () => {
      await service.create(as('TL'), dto, prisma as never, null, false, true);
      expect(prisma.customField.findMany).not.toHaveBeenCalled();
      expect(prisma.requirement.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: REQUIREMENT }, {}, { archivedAt: null }],
      });
    });

    it('with "scope" skips only the requirement scope and still reads the required fields', async () => {
      await service.create(
        as('TL'),
        dto,
        prisma as never,
        null,
        false,
        'scope',
      );
      expect(prisma.customField.findMany).toHaveBeenCalledTimes(1);
      expect(
        prisma.requirement.findFirst.mock.calls[0][0].where.AND[1],
      ).toEqual({});
    });

    it('refuses an archived client before the status check', async () => {
      prisma.requirement.findFirst.mockResolvedValue({
        ...requirementRow({ archivedAt: new Date() }),
        status: 'CLOSED',
      });
      await expect(service.create(as('TL'), dto)).rejects.toThrow(
        new BadRequestException(CLIENT_ARCHIVED),
      );
    });

    it('refuses a candidate of a vendor over its caps (409) and writes nothing', async () => {
      const own = { ...prisma };
      prisma.candidate.findFirst.mockResolvedValue(
        candidateRow({ vendorId: 'V1', submittedByVendorUserId: 'VU1' }),
      );
      vi.mocked(assertWithinVendorCaps).mockRejectedValueOnce(
        new ConflictException('Over the vendor cap.'),
      );
      await expect(service.create(as('TL'), dto, own as never)).rejects.toThrow(
        new ConflictException('Over the vendor cap.'),
      );
      expect(assertWithinVendorCaps).toHaveBeenCalledWith(
        own,
        'V1',
        REQUIREMENT,
      );
      expect(assertWithinSeatCap).not.toHaveBeenCalled();
      expect(prisma.submission.create).not.toHaveBeenCalled();
    });

    it('checks the vendor caps and the seat cap before the insert, inside the caller’s transaction', async () => {
      const own = { ...prisma };
      prisma.candidate.findFirst.mockResolvedValue(
        candidateRow({ vendorId: 'V1', submittedByVendorUserId: 'VU1' }),
      );
      await service.create(as('TL'), dto, own as never);
      expect(assertWithinVendorCaps).toHaveBeenCalledWith(
        own,
        'V1',
        REQUIREMENT,
      );
      expect(assertWithinSeatCap).toHaveBeenCalledWith(own, 'V1', 'VU1');
      expect(
        vi.mocked(assertWithinVendorCaps).mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.submission.create.mock.invocationCallOrder[0]);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('opens its own transaction for a vendor candidate so the lock lasts until the insert commits', async () => {
      const inner = { ...prisma };
      prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) =>
        fn(inner),
      );
      prisma.candidate.findFirst.mockResolvedValue(
        candidateRow({ vendorId: 'V1' }),
      );
      await service.create(as('TL'), dto);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(assertWithinVendorCaps).toHaveBeenCalledWith(
        inner,
        'V1',
        REQUIREMENT,
      );
    });

    it('applies neither vendor cap to a staff candidate', async () => {
      await service.create(as('TL'), dto);
      expect(assertWithinVendorCaps).not.toHaveBeenCalled();
      expect(assertWithinSeatCap).not.toHaveBeenCalled();
    });

    describe('reusing a candidate (T-1912)', () => {
      const earlier = [
        { requirement: { code: 2 }, owner: { id: 'o2', name: 'Deepa Owner' } },
      ];

      it('writes the reuse note after the given note and tells the caller’s line', async () => {
        prisma.submission.findMany.mockResolvedValue(earlier);
        prisma.user.findFirst.mockResolvedValue({
          name: 'Deepa Me',
          reportsToId: 'boss',
          reportsTo: { id: 'boss', role: 'BOSS' },
        });
        await service.create(as('TL'), dto, prisma as never, 'From the bank.');
        const note =
          prisma.submission.create.mock.calls[0][0].data.stageChanges.create
            .note;
        expect(note).toBe(
          'From the bank. Reused from another job: Deepa (CAND-0012) is also in the pipeline for REQ-0002 (Deepa Owner), now put forward on REQ-0003.',
        );
        expect(prisma.user.findFirst).toHaveBeenCalledWith({
          where: { id: ME, agencyId: as('TL').agencyId },
          select: {
            name: true,
            reportsToId: true,
            reportsTo: { select: { id: true, role: true } },
          },
        });
        expect(notifyReuse).toHaveBeenCalledWith(prisma, {
          caller: { id: ME, name: 'Deepa Me', reportsToId: 'boss' },
          agencyId: as('TL').agencyId,
          candidate: expect.objectContaining({ id: CANDIDATE, name: 'Deepa' }),
          requirementCode: 3,
          earlier: [
            { requirementCode: 2, owner: { id: 'o2', name: 'Deepa Owner' } },
          ],
        });
      });

      it.each([
        ['not on the job', [], null],
        ['put on the job', [{ userId: 'lead' }], 'lead'],
      ])(
        'names a vendor’s candidate to the Team Lead above only when they are %s (T-2486a)',
        async (_label, team, told) => {
          prisma.submission.findMany.mockResolvedValue(earlier);
          prisma.candidate.findFirst.mockResolvedValue(
            candidateRow({ vendorId: 'V1' }),
          );
          prisma.user.findFirst.mockResolvedValue({
            name: 'Deepa Me',
            reportsToId: 'lead',
            reportsTo: { id: 'lead', role: 'TL' },
          });
          const findMany = vi.fn().mockResolvedValue(team);
          Object.assign(prisma, { requirementAssignment: { findMany } });
          await service.create(as('RECRUITER'), dto, prisma as never);
          expect(findMany).toHaveBeenCalledWith({
            where: {
              requirementId: REQUIREMENT,
              userId: 'lead',
              requirement: {
                covers: { none: { status: 'ACTIVE', toUserId: 'lead' } },
              },
            },
            select: { userId: true },
            take: 1,
          });
          expect(vi.mocked(notifyReuse).mock.calls[0]?.[1].caller).toEqual({
            id: ME,
            name: 'Deepa Me',
            reportsToId: told,
          });
        },
      );

      it('writes only the reuse note when no note is given', async () => {
        prisma.submission.findMany.mockResolvedValue(earlier);
        await service.create(as('TL'), dto);
        expect(
          prisma.submission.create.mock.calls[0][0].data.stageChanges.create
            .note,
        ).toMatch(/^Reused from another job: /);
      });

      it('still returns the submission when the caller is not found in the agency, with no notice', async () => {
        prisma.submission.findMany.mockResolvedValue(earlier);
        prisma.user.findFirst.mockResolvedValue(null);
        await expect(service.create(as('TL'), dto)).resolves.toBeDefined();
        expect(notifyReuse).not.toHaveBeenCalled();
      });

      it('sends no notice and reads no person without an earlier pipeline', async () => {
        await service.create(as('TL'), dto);
        expect(prisma.user.findFirst).not.toHaveBeenCalled();
        expect(notifyReuse).not.toHaveBeenCalled();
      });
    });

    it('rethrows any error that is not a unique violation unchanged', async () => {
      const failure = new Error('connection lost');
      prisma.submission.create.mockRejectedValue(failure);
      await expect(service.create(as('TL'), dto)).rejects.toBe(failure);
    });
  });

  describe('move gaps (r2-16)', () => {
    const at = (stage: Stage, extra: Record<string, unknown> = {}) => ({
      ...row(stage),
      status: null,
      ...extra,
    });

    it('refuses the status it already has in the same stage (400) with the status label', async () => {
      prisma.submission.findFirst.mockResolvedValue(
        at('SCREENING', { status: 'TELEPHONIC_DONE' }),
      );
      await expect(
        service.move(as('TL'), SUBMISSION, {
          stage: 'SCREENING',
          status: 'TELEPHONIC_DONE',
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'This candidate is already at Telephonic done.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('moves to a new status in the same stage without the stage guards or the pipeline rules', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      vi.mocked(assertMoveAllowed).mockClear();
      await service.move(as('TL'), SUBMISSION, {
        stage: 'SCREENING',
        status: 'TELEPHONIC_DONE',
      });
      expect(assertMoveAllowed).not.toHaveBeenCalled();
      expect(prisma.submission.findUnique).not.toHaveBeenCalled();
      expect(tx.submission.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: SUBMISSION, stage: 'SCREENING' },
        data: { stage: 'SCREENING', status: 'TELEPHONIC_DONE' },
      });
      // Within the same stage no side effect runs: the Joined notice and payout sync look up the joining.
      expect(tx.joining.findFirst).not.toHaveBeenCalled();
      expect(tx.user.findMany).not.toHaveBeenCalled();
    });

    it('refuses a status of another stage (400) before the approval rule, so a Recruiter gets the 400', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      await expect(
        service.move(as('RECRUITER'), SUBMISSION, {
          stage: 'SELECTED',
          status: 'REJECTED',
        }),
      ).rejects.toThrow(
        new BadRequestException(statusNotInStage('Rejected', 'Selected')),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('into Interview scheduled with no round (T-2509, D-22509)', () => {
      const refused = async (dto: Parameters<typeof service.move>[2]) => {
        const error = await service
          .move(as('TL'), SUBMISSION, dto)
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          statusCode: 400,
          code: 'INTERVIEW_ROUND_REQUIRED',
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      };

      it('refuses no status, 1st round and 2nd round (400 with the code), and writes nothing', async () => {
        prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
        await refused({ stage: 'INTERVIEW_SCHEDULED' });
        await refused({ stage: 'INTERVIEW_SCHEDULED', status: 'FIRST_ROUND' });
        await refused({ stage: 'INTERVIEW_SCHEDULED', status: 'SECOND_ROUND' });
      });

      it('refuses a custom stage under it, and a candidate brought back from Dropped', async () => {
        prisma.pipelineCustomStage.findFirst.mockResolvedValue({
          id: 'c1',
          kind: 'INTERVIEW_SCHEDULED',
          archivedAt: null,
        });
        prisma.submission.findFirst.mockResolvedValue(at('DROPPED'));
        await refused({ stage: 'INTERVIEW_SCHEDULED', customStageId: 'c1' });
      });

      it('lets a candidate with a round that is not cancelled move there', async () => {
        prisma.submission.findFirst.mockResolvedValue(
          at('DROPPED', { interviews: [{ id: 'iv1' }] }),
        );
        const out = await service.move(as('TL'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
        });
        expect(out.hasInterviewRound).toBe(true);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(
          prisma.submission.findFirst.mock.calls[0][0].select.interviews,
        ).toEqual({
          where: { status: { not: 'CANCELLED' } },
          select: { id: true },
          take: 1,
        });
      });

      it('leaves a status change within the stage alone', async () => {
        prisma.submission.findFirst.mockResolvedValue(
          at('INTERVIEW_SCHEDULED'),
        );
        const out = await service.move(as('TL'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
          status: 'FIRST_ROUND',
        });
        expect(out.hasInterviewRound).toBe(false);
      });
    });

    it('needs the interview time with Proceed for interview (400)', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      await expect(
        service.move(as('TL'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
          status: 'PROCEED_FOR_INTERVIEW',
        }),
      ).rejects.toThrow(new BadRequestException(INTERVIEW_TIME_REQUIRED));
    });

    it('refuses a drop date on a move that is not to Dropped (400)', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      await expect(
        service.move(as('BOSS'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
          droppedOn: '2026-01-01',
        }),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_NOT_DROPPED));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a drop date after today in India (400) and accepts today', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      const today = indiaDay(new Date());
      await expect(
        service.move(as('BOSS'), SUBMISSION, {
          stage: 'DROPPED',
          droppedOn: addDays(today, 1),
        }),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_IN_FUTURE));
      expect(prisma.$transaction).not.toHaveBeenCalled();
      await expect(
        service.move(as('BOSS'), SUBMISSION, {
          stage: 'DROPPED',
          droppedOn: today,
        }),
      ).resolves.toBeDefined();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses an unknown, archived or other-agency rejection reason (400) before the transaction', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      prisma.rejectionReason.findFirst.mockResolvedValue(null);
      await expect(
        service.move(as('BOSS'), SUBMISSION, {
          stage: 'DROPPED',
          rejectionReasonId: 'reason-1',
        }),
      ).rejects.toThrow(new BadRequestException(NO_REJECTION_REASON));
      expect(prisma.rejectionReason.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'reason-1',
          agencyId: as('BOSS').agencyId,
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('books round 1 inside the same transaction, after the stage change, then re-reads the row', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      await service.move(as('TL'), SUBMISSION, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: '2026-12-20T10:30:00+05:30',
        interviewMode: 'VIDEO',
        interviewLocation: 'meet.example/deepa',
        interviewerName: 'Deepa HR',
      });
      expect(scheduleRound).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        scheduledAt: new Date('2026-12-20T05:00:00Z'),
        timeSet: true,
        mode: 'VIDEO',
        location: 'meet.example/deepa',
        interviewerName: 'Deepa HR',
        createdById: ME,
      });
      expect(
        tx.submissionStageChange.create.mock.invocationCallOrder[0],
      ).toBeLessThan(vi.mocked(scheduleRound).mock.invocationCallOrder.at(-1)!);
      // The re-read (findOne) comes after the transaction resolved.
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(2);
    });

    it('books nothing and re-reads nothing when the round is refused, so the stage change rolls back', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      const refusal = new BadRequestException('Interviewer is busy.');
      vi.mocked(scheduleRound).mockRejectedValueOnce(refusal);
      await expect(
        service.move(as('TL'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
          status: 'PROCEED_FOR_INTERVIEW',
          interviewAt: '2026-12-20T10:30:00+05:30',
        }),
      ).rejects.toBe(refusal);
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(1);
    });

    it('lets the client form gate refuse Proceed for interview with its 409, so the stage change rolls back (T-2479)', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('SCREENING'));
      const refusal = clientFormRequired(
        [{ id: 'f1', label: 'Shift', required: true }],
        ['f1'],
      );
      vi.mocked(scheduleRound).mockRejectedValueOnce(refusal);
      const error = await service
        .move(as('TL'), SUBMISSION, {
          stage: 'INTERVIEW_SCHEDULED',
          status: 'PROCEED_FOR_INTERVIEW',
          interviewAt: '2026-12-20',
        })
        .catch((e: unknown) => e);
      expect(error).toBe(refusal);
      expect((error as ConflictException).getStatus()).toBe(409);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW',
        fieldIds: ['f1'],
      });
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(1);
    });

    it('books no round without an interview time', async () => {
      prisma.submission.findFirst.mockResolvedValue(at('INTERESTED'));
      vi.mocked(scheduleRound).mockClear();
      await service.move(as('TL'), SUBMISSION, { stage: 'SCREENING' });
      expect(scheduleRound).not.toHaveBeenCalled();
    });

    it('is held to the write scope when moving', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.move(as('TL'), SUBMISSION, { stage: 'SCREENING' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.submission.findFirst.mock.calls[0][0].where.AND[1]).toEqual(
        submissionWriteScope(as('TL')),
      );
    });
  });
});
