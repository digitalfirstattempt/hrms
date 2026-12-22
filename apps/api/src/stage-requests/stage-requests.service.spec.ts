import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  STAGE_LABEL,
  type Role,
  type Stage,
  type StageRequestStatus,
} from '@fa/shared';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import { changeStage } from '../submissions/change-stage.js';
import { notJoiningConfirmer } from '../submissions/submission-messages.js';
import { onboardingOwnedClients } from '../clients/onboarding-owner.js';
import {
  stageRequestScope,
  stageRequestWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_PENDING,
  CONFIRM_JOINED_YOURSELF,
  NOT_JOINED_DECIDER,
  NOT_LINE_DECIDER,
  NO_REQUEST,
  ONLY_JOINED_ASKED,
  OUT_OF_DATE,
  approvedMoveNote,
  approvedOutcomeNote,
  canDecideStageRequest,
  stageRequestAskedMessage,
  stageRequestDecidedMessage,
  StageRequestsService,
  toDecideWhere,
} from './stage-requests.service.js';
import { raiseStageRequest, requestApproverId } from './raise-stage-request.js';

// Only the database read is stubbed; the real rules run in pipeline-config/pipeline-rules.spec.ts and the e2e specs (T-836).
// These specs check that the service calls it with the right move and stops when it refuses.
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../pipeline-config/pipeline-rules.js')
  >()),
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));

// The move itself (stage log, payouts, the Joined notice) is tested in submissions; here only that approval makes it.
vi.mock('../submissions/change-stage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../submissions/change-stage.js')>()),
  changeStage: vi.fn().mockResolvedValue(undefined),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const RECRUITER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const REQUEST = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const WHEN = new Date('2026-11-01T08:30:00Z');
const MANAGER = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';
const ONBOARDER = '7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b';

type Person = {
  id: string;
  name: string;
  role: Role;
  reportsToId: string | null;
  archivedAt: Date | null;
};
const person = (
  id: string,
  role: Role,
  reportsToId: string | null = null,
  archivedAt: Date | null = null,
): Person => ({ id, name: `Deepa ${role}`, role, reportsToId, archivedAt });

/** A client run by MANAGER, with an optional named onboarding owner and agency default. */
const clientOf = (
  onboardingOwner: Person | null = null,
  agencyDefault: Person | null = null,
) => ({
  id: ME,
  name: 'Deepa Textiles',
  managerId: MANAGER,
  manager: { id: MANAGER, name: 'Deepa Manager' },
  onboardingOwner,
  agency: { onboardingOwner: agencyDefault },
});
/** The client with a Team Lead under its Manager as the named onboarding owner. */
const ONBOARDED = clientOf(person(ONBOARDER, 'TL', MANAGER));
const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  name: 'Deepa',
  role,
  reportsToId: null,
});

describe('canDecideStageRequest', () => {
  const asked = (
    reportsToId: string | null,
    toStage: Stage = 'SELECTED',
    client = ONBOARDED,
  ) => ({
    toStage,
    requestedBy: { reportsToId },
    submission: { requirement: { client } },
  });

  it('lets the Owner decide for anyone', () => {
    expect(canDecideStageRequest(as('BOSS'), asked(RECRUITER))).toBe(true);
    expect(canDecideStageRequest(as('BOSS'), asked(RECRUITER, 'JOINED'))).toBe(
      true,
    );
  });

  it.each<Role>(['MANAGER', 'TL'])(
    'lets a %s decide Selected or Dropped only for their direct report',
    (role) => {
      expect(canDecideStageRequest(as(role), asked(ME))).toBe(true);
      expect(canDecideStageRequest(as(role), asked(ME, 'DROPPED'))).toBe(true);
      expect(canDecideStageRequest(as(role), asked(RECRUITER))).toBe(false);
      expect(canDecideStageRequest(as(role), asked(null))).toBe(false);
    },
  );

  describe('Joined goes to the onboarding owner (T-2363, D-22363)', () => {
    const onboarder = { ...as('TL'), id: ONBOARDER };
    const manager = { ...as('MANAGER'), id: MANAGER };

    it('lets the named onboarding owner decide, whoever the requester reports to', () => {
      expect(canDecideStageRequest(onboarder, asked(RECRUITER, 'JOINED'))).toBe(
        true,
      );
    });

    it('refuses the requester’s own Team Lead or Manager when they are not the onboarding owner', () => {
      expect(canDecideStageRequest(as('TL'), asked(ME, 'JOINED'))).toBe(false);
      expect(canDecideStageRequest(manager, asked(MANAGER, 'JOINED'))).toBe(
        false,
      );
    });

    it('falls back to the agency default, then to the client’s Manager', () => {
      const byDefault = clientOf(null, person(ONBOARDER, 'TL', MANAGER));
      expect(
        canDecideStageRequest(onboarder, asked(ME, 'JOINED', byDefault)),
      ).toBe(true);
      expect(
        canDecideStageRequest(manager, asked(ME, 'JOINED', byDefault)),
      ).toBe(false);
      // An archived named owner and another Manager's TL as default: the client's Manager confirms.
      const fallback = clientOf(
        person(ONBOARDER, 'TL', MANAGER, WHEN),
        person(RECRUITER, 'TL', ME),
      );
      expect(
        canDecideStageRequest(manager, asked(ME, 'JOINED', fallback)),
      ).toBe(true);
      expect(
        canDecideStageRequest(onboarder, asked(ME, 'JOINED', fallback)),
      ).toBe(false);
    });
  });
});

describe('toDecideWhere (T-2363)', () => {
  it('gives a Recruiter only the line rule (they own no onboarding)', () => {
    expect(toDecideWhere(as('RECRUITER'))).toEqual({
      toStage: { not: 'JOINED' },
      requestedBy: { reportsToId: ME },
    });
  });

  it.each<Role>(['TL', 'MANAGER'])(
    'adds, for a %s, the Joined requests on clients they own onboarding for',
    (role) => {
      const caller = { ...as(role), reportsToId: MANAGER };
      expect(toDecideWhere(caller)).toEqual({
        OR: [
          { toStage: { not: 'JOINED' }, requestedBy: { reportsToId: ME } },
          {
            toStage: 'JOINED',
            submission: {
              requirement: { client: onboardingOwnedClients(caller) },
            },
          },
        ],
      });
    },
  );
});

describe('requestApproverId (T-2363)', () => {
  const tx = (client: ReturnType<typeof clientOf>) => ({
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ requirement: { client } }),
    },
  });
  const requester = {
    id: RECRUITER,
    name: 'Deepa',
    reportsToId: ME,
    agencyId: '00000000-0000-4000-8000-000000000001',
  };

  it('asks the requester’s line for Selected and Dropped, reading nothing', async () => {
    const db = tx(ONBOARDED);
    for (const to of ['SELECTED', 'DROPPED'] as const) {
      await expect(
        requestApproverId(db as never, {
          submissionId: SUBMISSION,
          requester,
          to,
        }),
      ).resolves.toBe(ME);
    }
    expect(db.submission.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('asks the onboarding owner for Joined: named, else agency default, else the client’s Manager', async () => {
    const at = (client: ReturnType<typeof clientOf>) =>
      requestApproverId(tx(client) as never, {
        submissionId: SUBMISSION,
        requester,
        to: 'JOINED',
      });
    await expect(at(ONBOARDED)).resolves.toBe(ONBOARDER);
    await expect(
      at(clientOf(null, person(ONBOARDER, 'TL', MANAGER))),
    ).resolves.toBe(ONBOARDER);
    await expect(at(clientOf())).resolves.toBe(MANAGER);
    await expect(
      at(clientOf(person(ONBOARDER, 'TL', MANAGER, WHEN))),
    ).resolves.toBe(MANAGER);
  });
});

describe('raiseStageRequest stores the asked outcome (T-2479, D-22479)', () => {
  const db = () => ({
    stageChangeRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: REQUEST }),
    },
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
  });
  const input = {
    submissionId: SUBMISSION,
    candidateName: 'Ravi',
    requester: {
      id: RECRUITER,
      name: 'Deepa',
      reportsToId: null,
      agencyId: '00000000-0000-4000-8000-000000000001',
    },
    from: 'INTERVIEW_COMPLETED' as Stage,
    to: 'SELECTED' as Stage,
  };

  it('writes the outcome an interview result asked for', async () => {
    const t = db();
    await raiseStageRequest(t as never, {
      ...input,
      postInterviewStatus: 'SELECTED',
    });
    expect(t.stageChangeRequest.create.mock.calls[0][0].data).toMatchObject({
      postInterviewStatus: 'SELECTED',
    });
  });

  it('writes null when none is given', async () => {
    const t = db();
    await raiseStageRequest(t as never, input);
    expect(
      t.stageChangeRequest.create.mock.calls[0][0].data.postInterviewStatus,
    ).toBeNull();
  });
});

describe('stage request sentences', () => {
  const defaultName = (stage: Stage) => STAGE_LABEL[stage];

  it('names the stage as the agency renamed it (T-2508)', () => {
    const renamed = () => 'Offer stage';
    expect(stageRequestAskedMessage('Deepa', 'Ravi', 'SELECTED', renamed)).toBe(
      'Deepa asked to move Ravi to Offer stage.',
    );
    expect(
      stageRequestDecidedMessage(
        'Deepa',
        'Ravi',
        'SELECTED',
        'APPROVED',
        null,
        renamed,
      ),
    ).toBe('Deepa approved moving Ravi to Offer stage.');
  });

  it('says who asked and for what', () => {
    expect(
      stageRequestAskedMessage('Deepa', 'Ravi', 'SELECTED', defaultName),
    ).toBe('Deepa asked to move Ravi to Selected.');
  });

  it('asks the onboarding owner to confirm a Joined (T-2363)', () => {
    expect(
      stageRequestAskedMessage('Deepa', 'Ravi', 'JOINED', defaultName),
    ).toBe('Deepa marked Ravi as Joined. Confirm it in Candidates > Requests.');
  });

  it('says the decision and adds the reason when there is one', () => {
    expect(
      stageRequestDecidedMessage(
        'Deepa',
        'Ravi',
        'DROPPED',
        'APPROVED',
        null,
        defaultName,
      ),
    ).toBe('Deepa approved moving Ravi to Dropped.');
    expect(
      stageRequestDecidedMessage(
        'Deepa',
        'Ravi',
        'JOINED',
        'REJECTED',
        'No joining date yet.',
        defaultName,
      ),
    ).toBe('Deepa rejected moving Ravi to Joined. No joining date yet.');
  });

  it('puts the requester in the stage-log note', () => {
    expect(approvedMoveNote('Deepa', null)).toBe('Approved request from Deepa');
    expect(approvedMoveNote('Deepa', 'Offer accepted.')).toBe(
      'Approved request from Deepa: Offer accepted.',
    );
  });
});

describe('StageRequestsService', () => {
  const requestRow = (
    status: StageRequestStatus = 'PENDING',
    reportsToId: string | null = ME,
    toStage: Stage = 'SELECTED',
    client = ONBOARDED,
  ) => ({
    id: REQUEST,
    fromStage: 'SCREENING' as Stage,
    toStage,
    status,
    createdAt: WHEN,
    requestedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: RECRUITER,
      name: 'Deepa',
      role: 'RECRUITER' as Role,
      reportsToId,
      reportsTo: reportsToId ? { id: reportsToId, name: 'Deepa Lead' } : null,
    },
    submission: {
      id: SUBMISSION,
      stage: 'SCREENING' as Stage,
      candidate: { id: ME, code: 1, name: 'Ravi', currentCompany: null },
      requirement: {
        id: ME,
        code: 1,
        title: 'Telecaller',
        client,
      },
    },
    statusChanges: [
      {
        note: 'Offer accepted.',
        createdAt: WHEN,
        changedBy: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: RECRUITER,
          name: 'Deepa',
          role: 'RECRUITER' as Role,
        },
      },
    ],
  });

  const fn = () => vi.fn();
  let tx: {
    pipelineStageRule: { findMany: ReturnType<typeof vi.fn> };
    stageChangeRequest: { updateMany: ReturnType<typeof vi.fn> };
    stageRequestStatusChange: { create: ReturnType<typeof vi.fn> };
    submission: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    pipelineStageRule: { findMany: ReturnType<typeof vi.fn> };
    stageChangeRequest: Record<
      'findMany' | 'count' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    submission: { findFirst: ReturnType<typeof vi.fn> };
    joining: { findUnique: ReturnType<typeof vi.fn> };
    user: { findUnique: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: StageRequestsService;

  beforeEach(() => {
    tx = {
      pipelineStageRule: { findMany: fn().mockResolvedValue([]) },
      stageChangeRequest: { updateMany: fn().mockResolvedValue({ count: 1 }) },
      stageRequestStatusChange: { create: fn() },
      submission: {
        findUniqueOrThrow: fn().mockResolvedValue({ stage: 'SCREENING' }),
      },
    };
    prisma = {
      pipelineStageRule: { findMany: fn().mockResolvedValue([]) },
      stageChangeRequest: {
        findMany: fn().mockResolvedValue([requestRow()]),
        count: fn().mockResolvedValue(1),
        findFirst: fn().mockResolvedValue(requestRow()),
      },
      submission: { findFirst: fn() },
      joining: { findUnique: fn().mockResolvedValue({ id: ME }) },
      user: { findUnique: fn().mockResolvedValue(null) },
      $transaction: fn().mockImplementation((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: unknown) => unknown)(tx)
          : Promise.all(arg as unknown[]),
      ),
    };
    service = new StageRequestsService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('limits "to decide" to pending requests the caller decides: their reports’ and the Joined they confirm', async () => {
      const tl = { ...as('TL'), reportsToId: MANAGER };
      await service.list(tl, { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ status: 'PENDING' });
      expect(where.AND).toContainEqual(toDecideWhere(tl));
      expect(prisma.stageChangeRequest.count).toHaveBeenCalledWith({ where });
    });

    it('does not narrow "to decide" by person for the Owner', async () => {
      await service.list(as('BOSS'), { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ status: 'PENDING' });
      expect(where.AND).toHaveLength(3);
    });

    it('names who is asked: the line for Selected, the onboarding owner for Joined (T-2363)', async () => {
      prisma.stageChangeRequest.findMany.mockResolvedValueOnce([
        requestRow(),
        requestRow('PENDING', ME, 'JOINED'),
        requestRow('PENDING', null),
      ]);
      const items = (await service.list(as('BOSS'), { page: 1, pageSize: 20 }))
        .items;
      expect(items.map((i) => i.approver)).toEqual([
        { id: ME, name: 'Deepa Lead' },
        { id: ONBOARDER, name: 'Deepa TL' },
        null,
      ]);
      // The client brief keeps only its id and name.
      expect(items[1].submission.requirement.client).toEqual({
        id: ME,
        name: 'Deepa Textiles',
      });
    });

    it('lets the onboarding owner, not the requester’s TL, decide a Joined request', async () => {
      prisma.stageChangeRequest.findMany.mockResolvedValue([
        requestRow('PENDING', ME, 'JOINED'),
      ]);
      const [asLine] = (await service.list(as('TL'), { page: 1, pageSize: 20 }))
        .items;
      expect(asLine.canDecide).toBe(false);
      const [asOnboarder] = (
        await service.list(
          { ...as('TL'), id: ONBOARDER },
          { page: 1, pageSize: 20 },
        )
      ).items;
      expect(asOnboarder.canDecide).toBe(true);
    });

    it('tells each caller whether they can decide or cancel', async () => {
      const [asTl] = (await service.list(as('TL'), { page: 1, pageSize: 20 }))
        .items;
      expect(asTl).toMatchObject({
        canDecide: true,
        canCancel: false,
        note: 'Offer accepted.',
        decidedBy: null,
      });
      const mine = { ...as('RECRUITER'), id: RECRUITER };
      const [asRecruiter] = (
        await service.list(mine, { page: 1, pageSize: 20 })
      ).items;
      expect(asRecruiter).toMatchObject({ canDecide: false, canCancel: true });
    });

    it('shows who decided and why once it is decided', async () => {
      const decided = requestRow('REJECTED');
      decided.statusChanges.push({
        note: 'Not yet.',
        createdAt: WHEN,
        changedBy: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          name: 'Deepa',
          role: 'TL' as Role,
        },
      });
      prisma.stageChangeRequest.findMany.mockResolvedValueOnce([decided]);
      const [item] = (await service.list(as('TL'), { page: 1, pageSize: 20 }))
        .items;
      expect(item).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Not yet.',
        decidedBy: { id: ME },
        decidedAt: WHEN.toISOString(),
        canDecide: false,
      });
    });
  });

  describe('create', () => {
    const recruiter = { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME };
    const submission = {
      id: SUBMISSION,
      stage: 'SCREENING',
      candidate: { name: 'Ravi' },
    };

    it('is a 404 for a submission outside the caller’s scope', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'DROPPED',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('refuses the stage the candidate is already at (400)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce({
        ...submission,
        stage: 'SELECTED',
      });
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'SELECTED',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses Joined before the joining date is set (400)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(submission);
      prisma.joining.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'JOINED',
        }),
      ).rejects.toThrow(new BadRequestException('Set the joining date first.'));
    });

    it('refuses a second open request (409)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(submission);
      prisma.stageChangeRequest.findFirst.mockResolvedValueOnce({
        id: REQUEST,
      });
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'SELECTED',
        }),
      ).rejects.toThrow(new ConflictException(ALREADY_PENDING));
    });

    describe('Joined is sent to the onboarding owner (T-2363, D-22363)', () => {
      const joinedSubmission = (client = ONBOARDED) => ({
        ...submission,
        stage: 'SELECTED',
        requirement: { client },
      });
      /** The transaction `raiseStageRequest` runs in, with the notice it sends. */
      const raiseTx = (client = ONBOARDED) => {
        Object.assign(tx, {
          stageChangeRequest: {
            ...tx.stageChangeRequest,
            findFirst: fn().mockResolvedValue(null),
            create: fn().mockResolvedValue({ id: REQUEST }),
          },
          submission: {
            ...tx.submission,
            findUniqueOrThrow: fn().mockResolvedValue({
              requirement: { client },
            }),
          },
          user: {
            findUnique: fn().mockImplementation(
              ({ where }: { where: { id: string } }) => ({
                id: where.id,
                archivedAt: null,
              }),
            ),
            findMany: fn().mockResolvedValue([]),
          },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(requestRow('PENDING', ME, 'JOINED', client));
        return tx as typeof tx & {
          user: { findUnique: ReturnType<typeof vi.fn> };
          notification: { createMany: ReturnType<typeof vi.fn> };
        };
      };
      const toldTo = (t: ReturnType<typeof raiseTx>) =>
        t.user.findUnique.mock.calls.map(
          (call) => (call[0] as { where: { id: string } }).where.id,
        );

      it.each<Role>(['RECRUITER', 'TL', 'MANAGER'])(
        'routes a %s’s Joined to the named onboarding owner, not their own line',
        async (role) => {
          const t = raiseTx();
          prisma.submission.findFirst.mockResolvedValueOnce(joinedSubmission());
          const asker = { ...as(role), id: RECRUITER, reportsToId: ME };
          const res = await service.create(asker, {
            submissionId: SUBMISSION,
            stage: 'JOINED',
          });
          expect(toldTo(t)).toEqual([ONBOARDER]);
          expect(t.notification.createMany).toHaveBeenCalled();
          expect(res.approver).toEqual({ id: ONBOARDER, name: 'Deepa TL' });
        },
      );

      it('routes to the agency default when no owner is named', async () => {
        const client = clientOf(null, person(ONBOARDER, 'TL', MANAGER));
        const t = raiseTx(client);
        prisma.submission.findFirst.mockResolvedValueOnce(
          joinedSubmission(client),
        );
        await service.create(
          { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME },
          { submissionId: SUBMISSION, stage: 'JOINED' },
        );
        expect(toldTo(t)).toEqual([ONBOARDER]);
      });

      it('routes to the client’s Manager when neither owner is valid', async () => {
        const client = clientOf(person(ONBOARDER, 'TL', MANAGER, WHEN));
        const t = raiseTx(client);
        prisma.submission.findFirst.mockResolvedValueOnce(
          joinedSubmission(client),
        );
        await service.create(
          { ...as('TL'), reportsToId: MANAGER },
          { submissionId: SUBMISSION, stage: 'JOINED' },
        );
        expect(toldTo(t)).toEqual([MANAGER]);
      });

      it('tells nobody when the onboarding owner is archived meanwhile (the Owner still decides)', async () => {
        const t = raiseTx();
        t.user.findUnique.mockResolvedValueOnce({
          id: ONBOARDER,
          archivedAt: WHEN,
        });
        prisma.submission.findFirst.mockResolvedValueOnce(joinedSubmission());
        await service.create(
          { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME },
          { submissionId: SUBMISSION, stage: 'JOINED' },
        );
        expect(t.notification.createMany).not.toHaveBeenCalled();
      });

      it.each<Role>(['TL', 'MANAGER'])(
        'refuses a %s’s request for any stage but Joined (400): they move it themselves',
        async (role) => {
          prisma.submission.findFirst.mockResolvedValueOnce(joinedSubmission());
          await expect(
            service.create(as(role), {
              submissionId: SUBMISSION,
              stage: 'SELECTED',
            }),
          ).rejects.toThrow(new BadRequestException(ONLY_JOINED_ASKED));
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it('refuses the onboarding owner asking themselves (400)', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(joinedSubmission());
        await expect(
          service.create(
            { ...as('TL'), id: ONBOARDER, reportsToId: MANAGER },
            { submissionId: SUBMISSION, stage: 'JOINED' },
          ),
        ).rejects.toThrow(new BadRequestException(CONFIRM_JOINED_YOURSELF));
        // The client's Manager by fallback, too.
        prisma.submission.findFirst.mockResolvedValueOnce(
          joinedSubmission(clientOf()),
        );
        await expect(
          service.create(
            { ...as('MANAGER'), id: MANAGER },
            { submissionId: SUBMISSION, stage: 'JOINED' },
          ),
        ).rejects.toThrow(new BadRequestException(CONFIRM_JOINED_YOURSELF));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is a 404 for a TL’s Joined request outside their write scope', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(null);
        await expect(
          service.create(as('TL'), {
            submissionId: SUBMISSION,
            stage: 'JOINED',
          }),
        ).rejects.toThrow(NotFoundException);
      });
    });
  });

  describe('decide', () => {
    it('is a 404 outside the caller’s scope', async () => {
      prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.decide(as('TL'), REQUEST, 'APPROVED', null),
      ).rejects.toThrow(NotFoundException);
    });

    it('is a 403 for someone who is not the Recruiter’s direct line', async () => {
      prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
        requestRow('PENDING', RECRUITER),
      );
      await expect(
        service.decide(as('MANAGER'), REQUEST, 'APPROVED', null),
      ).rejects.toThrow(new ForbiddenException(NOT_LINE_DECIDER));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('a Joined request (T-2363, D-22363)', () => {
      const approveTx = () =>
        Object.assign(tx, {
          submission: {
            findUniqueOrThrow: fn().mockResolvedValue({ stage: 'SCREENING' }),
            // `assertOutcomeDecider` reads who confirms.
            findUnique: fn().mockResolvedValue({
              requirement: { client: ONBOARDED },
              _count: { stageChanges: 0 },
            }),
          },
          joining: { findUnique: fn().mockResolvedValue({ id: ME }) },
          user: { findMany: fn().mockResolvedValue([]) },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });

      it('is a 403 for the Recruiter’s own Team Lead who is not the onboarding owner, and changes nothing', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('PENDING', ME, 'JOINED'),
        );
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_JOINED_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is a 403 for the client’s Manager when a TL owns onboarding', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('PENDING', MANAGER, 'JOINED'),
        );
        await expect(
          service.decide(
            { ...as('MANAGER'), id: MANAGER },
            REQUEST,
            'REJECTED',
            'No.',
          ),
        ).rejects.toThrow(new ForbiddenException(NOT_JOINED_DECIDER));
      });

      it('is a 404 for the onboarding owner outside the request’s write scope', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
        await expect(
          service.decide(
            { ...as('TL'), id: ONBOARDER, reportsToId: MANAGER },
            REQUEST,
            'APPROVED',
            null,
          ),
        ).rejects.toThrow(NotFoundException);
      });

      it.each<[string, Role, string]>([
        ['the onboarding owner', 'TL', ONBOARDER],
        ['the Owner', 'BOSS', ME],
      ])('lets %s approve: the move to Joined is made', async (_, role, id) => {
        approveTx();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          requestRow('PENDING', ME, 'JOINED'),
        );
        const caller = { ...as(role), id, reportsToId: MANAGER };
        await service.decide(caller, REQUEST, 'APPROVED', null);
        // Read under the write scope, which holds the Joined requests the TL confirms.
        expect(
          prisma.stageChangeRequest.findFirst.mock.calls[0][0].where.AND[1],
        ).toEqual(stageRequestWriteScope(caller));
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({
            submissionId: SUBMISSION,
            from: 'SCREENING',
            to: 'JOINED',
            changedById: id,
          }),
        );
        expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            toStatus: 'APPROVED',
            changedById: id,
          }),
        });
      });

      it('refuses the approval again in the transaction when the onboarding owner changed meanwhile', async () => {
        approveTx();
        (
          tx as unknown as {
            submission: { findUnique: ReturnType<typeof vi.fn> };
          }
        ).submission.findUnique.mockResolvedValueOnce({
          requirement: { client: clientOf(person(RECRUITER, 'TL', MANAGER)) },
          _count: { stageChanges: 0 },
        });
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          requestRow('PENDING', ME, 'JOINED'),
        );
        await expect(
          service.decide(
            { ...as('TL'), id: ONBOARDER, reportsToId: MANAGER },
            REQUEST,
            'APPROVED',
            null,
          ),
        ).rejects.toThrow(notJoiningConfirmer());
        expect(changeStage).not.toHaveBeenCalled();
      });
    });

    it('is a 409 when it is no longer pending', async () => {
      prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
        requestRow('APPROVED'),
      );
      await expect(
        service.decide(as('TL'), REQUEST, 'REJECTED', 'No.'),
      ).rejects.toThrow(
        new ConflictException('This request is already approved.'),
      );
    });

    it('is a 409 for the second of two people deciding at once', async () => {
      tx.stageChangeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.decide(as('TL'), REQUEST, 'REJECTED', 'No.'),
      ).rejects.toThrow(ConflictException);
      expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
    });

    it('refuses to approve when the candidate has moved since the request (409)', async () => {
      tx.submission.findUniqueOrThrow.mockResolvedValueOnce({
        stage: 'INTERVIEW_COMPLETED',
      });
      await expect(
        service.decide(as('TL'), REQUEST, 'APPROVED', null),
      ).rejects.toThrow(
        new ConflictException(
          'This candidate is no longer at Screening. Reject this request and ask again.',
        ),
      );
    });
  });

  describe('decide and the pipeline rules (T-836)', () => {
    it('checks the rules again on approval, with the request note, and stops when they refuse', async () => {
      vi.mocked(assertMoveAllowed).mockRejectedValueOnce(
        new BadRequestException('Before moving to Selected: resume uploaded.'),
      );
      await expect(
        service.decide(as('TL'), REQUEST, 'APPROVED', null),
      ).rejects.toThrow(BadRequestException);
      expect(assertMoveAllowed).toHaveBeenLastCalledWith(tx, {
        submissionId: SUBMISSION,
        from: 'SCREENING',
        to: 'SELECTED',
        note: 'Offer accepted.',
      });
    });

    it('does not check the rules to reject', async () => {
      vi.mocked(assertMoveAllowed).mockClear();
      Object.assign(tx, {
        user: { findMany: fn().mockResolvedValue([]) },
        notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
        platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
      });
      await service.decide(as('TL'), REQUEST, 'REJECTED', 'No.');
      expect(assertMoveAllowed).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('is a 403 for anyone but the person who asked', async () => {
      await expect(service.cancel(as('TL'), REQUEST, null)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('lets a Team Lead cancel the Joined request they asked (T-2363)', async () => {
      prisma.stageChangeRequest.findFirst.mockResolvedValue({
        ...requestRow('PENDING', MANAGER, 'JOINED'),
        requestedBy: {
          ...requestRow().requestedBy,
          id: ME,
          role: 'TL' as Role,
        },
      });
      await service.cancel(as('TL'), REQUEST, null);
      expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ toStatus: 'CANCELLED' }),
      });
    });
  });

  describe('filters, writes and decisions (r2-23)', () => {
    const tl = { ...as('TL'), reportsToId: MANAGER };

    /** The notices `createNotifications` reads, with nobody told by a rule. */
    const quietNotices = () =>
      Object.assign(tx, {
        user: {
          findMany: fn().mockResolvedValue([]),
          findUnique: fn().mockResolvedValue(null),
        },
        notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
        platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
      }) as typeof tx & {
        user: { findUnique: ReturnType<typeof vi.fn> };
        notification: { createMany: ReturnType<typeof vi.fn> };
      };

    it('narrows the list to one status, with the scope and live-submission terms, and no to-decide term', async () => {
      await service.list(tl, { page: 1, pageSize: 20, status: 'APPROVED' });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toEqual([
        stageRequestScope(tl),
        { submission: LIVE_SUBMISSION },
        { status: 'APPROVED' },
      ]);
      expect(prisma.stageChangeRequest.count).toHaveBeenCalledWith({ where });
    });

    it('searches the list by candidate or requirement text and adds no status term', async () => {
      await service.list(tl, { page: 2, pageSize: 5, q: 'Deepa' });
      const args = prisma.stageChangeRequest.findMany.mock.calls[0][0];
      expect(args.where.AND).toEqual([
        stageRequestScope(tl),
        { submission: LIVE_SUBMISSION },
        { submission: submissionSearch('Deepa') },
      ]);
      expect(args.skip).toBe(5);
      expect(args.take).toBe(5);
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('lists an empty page past the end with the total', async () => {
      prisma.stageChangeRequest.findMany.mockResolvedValue([]);
      prisma.stageChangeRequest.count.mockResolvedValue(3);
      const out = await service.list(tl, { page: 9, pageSize: 20 });
      expect(out).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    });

    describe('create races and the stored request', () => {
      const recruiter = { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME };
      const submission = {
        id: SUBMISSION,
        stage: 'SCREENING',
        candidate: { name: 'Ravi' },
        requirement: { client: ONBOARDED },
      };
      const ask = { submissionId: SUBMISSION, stage: 'SELECTED' } as const;

      const raise = () => {
        const t = quietNotices();
        Object.assign(t, {
          stageChangeRequest: {
            ...t.stageChangeRequest,
            findFirst: fn().mockResolvedValue(null),
            create: fn().mockResolvedValue({ id: REQUEST }),
          },
        });
        prisma.submission.findFirst.mockResolvedValueOnce(submission);
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(requestRow());
        return t as typeof t & {
          stageChangeRequest: { create: ReturnType<typeof vi.fn> };
        };
      };

      it('looks the submission up inside the write scope of live submissions', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(null);
        await expect(service.create(recruiter, ask)).rejects.toThrow(
          NotFoundException,
        );
        expect(prisma.submission.findFirst.mock.calls[0][0].where).toEqual({
          AND: [
            { id: SUBMISSION },
            submissionWriteScope(recruiter),
            LIVE_SUBMISSION,
          ],
        });
      });

      it('answers 409 when two requests race to the pending index', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(submission);
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
        prisma.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('x', {
            code: 'P2002',
            clientVersion: '7',
          }),
        );
        await expect(service.create(recruiter, ask)).rejects.toThrow(
          new ConflictException(ALREADY_PENDING),
        );
      });

      it('rethrows any other error from the transaction unchanged', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(submission);
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
        const boom = new Error('db down');
        prisma.$transaction.mockRejectedValueOnce(boom);
        await expect(service.create(recruiter, ask)).rejects.toBe(boom);
      });

      it('stores a null status when the request names none, and takes the requester from the session', async () => {
        const t = raise();
        await service.create(recruiter, { ...ask, note: 'Offer accepted.' });
        expect(t.stageChangeRequest.create).toHaveBeenCalledWith({
          data: {
            submissionId: SUBMISSION,
            requestedById: RECRUITER,
            fromStage: 'SCREENING',
            toStage: 'SELECTED',
            toStatus: null,
            rejectionReasonId: null,
            postInterviewStatus: null,
            statusChanges: {
              create: {
                fromStatus: null,
                toStatus: 'PENDING',
                changedById: RECRUITER,
                note: 'Offer accepted.',
              },
            },
          },
          select: { id: true },
        });
      });
    });

    describe('decide', () => {
      it('reads the request through the write scope, so a request out of reach is 404 before any role check', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
        await expect(
          service.decide(tl, REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new NotFoundException(NO_REQUEST));
        expect(
          prisma.stageChangeRequest.findFirst.mock.calls[0][0].where,
        ).toEqual({
          AND: [
            { id: REQUEST },
            stageRequestWriteScope(tl),
            { submission: LIVE_SUBMISSION },
          ],
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is a 409 for an out-of-date request, writing nothing', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('OUT_OF_DATE'),
        );
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ConflictException(OUT_OF_DATE));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('approves: guards the update by PENDING, logs the change, moves the stage and tells the requester', async () => {
        const t = quietNotices();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(requestRow())
          .mockResolvedValueOnce(requestRow('APPROVED'));
        await service.decide(as('TL'), REQUEST, 'APPROVED', 'Go ahead.');
        expect(t.stageChangeRequest.updateMany).toHaveBeenCalledWith({
          where: { id: REQUEST, status: 'PENDING' },
          data: { status: 'APPROVED' },
        });
        expect(t.stageRequestStatusChange.create).toHaveBeenCalledWith({
          data: {
            requestId: REQUEST,
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            changedById: ME,
            note: 'Go ahead.',
          },
        });
        expect(changeStage).toHaveBeenCalledWith(
          t,
          expect.objectContaining({
            submissionId: SUBMISSION,
            from: 'SCREENING',
            to: 'SELECTED',
            changedById: ME,
            note: 'Approved request from Deepa: Offer accepted.',
          }),
        );
        expect(t.notification.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              userId: RECRUITER,
              kind: 'STAGE_CHANGE_DECIDED',
              message: 'Deepa approved moving Ravi to Selected. Go ahead.',
            }),
          ],
          skipDuplicates: undefined,
        });
      });

      it('rejects without moving the stage or checking the move, and puts the note in the notice', async () => {
        const t = quietNotices();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(requestRow())
          .mockResolvedValueOnce(requestRow('REJECTED'));
        await service.decide(as('TL'), REQUEST, 'REJECTED', 'No fit.');
        expect(changeStage).not.toHaveBeenCalled();
        expect(t.submission.findUniqueOrThrow).not.toHaveBeenCalled();
        expect(t.stageRequestStatusChange.create.mock.calls[0][0].data).toEqual(
          {
            requestId: REQUEST,
            fromStatus: 'PENDING',
            toStatus: 'REJECTED',
            changedById: ME,
            note: 'No fit.',
          },
        );
        expect(t.notification.createMany.mock.calls[0][0].data[0].message).toBe(
          'Deepa rejected moving Ravi to Selected. No fit.',
        );
      });

      describe('the outcome an interview result asked for (T-2479, D-22479)', () => {
        const withOutcome = (status: StageRequestStatus = 'PENDING') => ({
          ...requestRow(status),
          postInterviewStatus: 'SELECTED' as const,
        });
        const outcomeTx = (from: string | null) => {
          const t = quietNotices();
          return Object.assign(t, {
            submission: {
              findUniqueOrThrow: fn().mockImplementation(
                async (args: { select: Record<string, boolean> }) =>
                  args.select.postInterviewStatus
                    ? { postInterviewStatus: from }
                    : { stage: 'SCREENING' },
              ),
              updateMany: fn().mockResolvedValue({ count: 1 }),
            },
            submissionPostInterviewChange: { create: fn() },
          });
        };

        it('approving sets it on the submission after the move and logs the approver', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          vi.mocked(changeStage).mockClear();
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('APPROVED'));
          const out = await service.decide(as('TL'), REQUEST, 'APPROVED', null);
          expect(changeStage).toHaveBeenCalledTimes(1);
          expect(t.submission.updateMany).toHaveBeenCalledWith({
            where: { id: SUBMISSION, postInterviewStatus: 'FIRST_ROUND_DONE' },
            data: { postInterviewStatus: 'SELECTED' },
          });
          expect(t.submissionPostInterviewChange.create).toHaveBeenCalledWith({
            data: {
              submissionId: SUBMISSION,
              fromStatus: 'FIRST_ROUND_DONE',
              toStatus: 'SELECTED',
              changedById: ME,
              note: 'Approved: Offer accepted.',
            },
          });
          expect(out.postInterviewStatus).toBe('SELECTED');
        });

        it('approving a request with no outcome leaves the submission outcome alone', async () => {
          const t = outcomeTx(null);
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(requestRow())
            .mockResolvedValueOnce(requestRow('APPROVED'));
          await service.decide(as('TL'), REQUEST, 'APPROVED', null);
          expect(t.submission.updateMany).not.toHaveBeenCalled();
          expect(t.submissionPostInterviewChange.create).not.toHaveBeenCalled();
        });

        it('rejecting leaves the submission outcome unchanged', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('REJECTED'));
          await service.decide(as('TL'), REQUEST, 'REJECTED', 'No fit.');
          expect(t.submission.updateMany).not.toHaveBeenCalled();
          expect(t.submissionPostInterviewChange.create).not.toHaveBeenCalled();
        });

        it('cancelling leaves the submission outcome unchanged', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('CANCELLED'));
          await service.cancel(
            { ...as('RECRUITER'), id: RECRUITER },
            REQUEST,
            null,
          );
          expect(t.submission.updateMany).not.toHaveBeenCalled();
        });

        it('reads the outcome with the request', async () => {
          outcomeTx(null);
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('REJECTED'));
          await service.decide(as('TL'), REQUEST, 'REJECTED', null);
          expect(
            prisma.stageChangeRequest.findFirst.mock.calls[0][0].select
              .postInterviewStatus,
          ).toBe(true);
        });

        it('words the outcome note from the request note, else the outcome', () => {
          expect(approvedOutcomeNote('SELECTED', 'Round 1: Selected')).toBe(
            'Approved: Round 1: Selected',
          );
          expect(approvedOutcomeNote('REJECTED', null)).toBe(
            'Approved: Rejected',
          );
        });
      });

      it('answers 403 with the Joined sentence for a Team Lead who is not the onboarding owner', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('PENDING', ME, 'JOINED'),
        );
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_JOINED_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    describe('cancel', () => {
      const asker = { ...as('RECRUITER'), id: RECRUITER };

      it('cancels the requester’s own pending request with no stage move and no notice', async () => {
        const t = quietNotices();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(requestRow())
          .mockResolvedValueOnce(requestRow('CANCELLED'));
        const out = await service.cancel(asker, REQUEST, 'Changed my mind.');
        expect(t.stageChangeRequest.updateMany).toHaveBeenCalledWith({
          where: { id: REQUEST, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
        expect(t.stageRequestStatusChange.create).toHaveBeenCalledWith({
          data: {
            requestId: REQUEST,
            fromStatus: 'PENDING',
            toStatus: 'CANCELLED',
            changedById: RECRUITER,
            note: 'Changed my mind.',
          },
        });
        expect(changeStage).not.toHaveBeenCalled();
        expect(t.notification.createMany).not.toHaveBeenCalled();
        expect(out.status).toBe('CANCELLED');
      });

      it('is a 409 for an already decided request, changing nothing', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('APPROVED'),
        );
        await expect(service.cancel(asker, REQUEST, null)).rejects.toThrow(
          new ConflictException('This request is already approved.'),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is a 404 for a request out of the write scope', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(null);
        await expect(service.cancel(asker, REQUEST, null)).rejects.toThrow(
          NotFoundException,
        );
      });
    });

    describe('the response of a request', () => {
      it('shows no decision while pending', async () => {
        const [item] = (
          await service.list(as('BOSS'), { page: 1, pageSize: 20 })
        ).items;
        expect(item).toMatchObject({
          status: 'PENDING',
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          note: 'Offer accepted.',
          canDecide: true,
          canCancel: false,
          requestedAt: WHEN.toISOString(),
        });
      });

      it('reports a cancel as the decision, with nobody left to decide', async () => {
        const cancelled = requestRow('CANCELLED');
        cancelled.statusChanges.push({
          note: 'Changed my mind.',
          createdAt: WHEN,
          changedBy: cancelled.statusChanges[0].changedBy,
        });
        prisma.stageChangeRequest.findMany.mockResolvedValueOnce([cancelled]);
        const [item] = (
          await service.list(as('BOSS'), { page: 1, pageSize: 20 })
        ).items;
        expect(item).toMatchObject({
          status: 'CANCELLED',
          decidedBy: { id: RECRUITER },
          decisionNote: 'Changed my mind.',
          canDecide: false,
          canCancel: false,
        });
      });

      it('never lets a Recruiter decide, even when the request reports to them', async () => {
        const mine = { ...as('RECRUITER'), id: ME };
        const [item] = (await service.list(mine, { page: 1, pageSize: 20 }))
          .items;
        expect(item.canDecide).toBe(false);
      });
    });

    it('adds no Joined branch to the to-decide rule when the caller owns no onboarding', () => {
      expect(toDecideWhere(as('RECRUITER'))).toEqual({
        toStage: { not: 'JOINED' },
        requestedBy: { reportsToId: ME },
      });
    });
  });
});
