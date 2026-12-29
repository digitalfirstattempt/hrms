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
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import { changeStage } from '../submissions/change-stage.js';
import {
  assertClientFormForMove,
  takeClientFormForMove,
} from '../interviews/client-form-check.js';
import { closeInterviewOnMove } from '../submissions/interview-completed-move.js';
import {
  DROP_DATE_IN_FUTURE,
  DROP_DATE_NOT_DROPPED,
  notOutcomeDecider,
  notJoiningConfirmer,
  notStageDecider,
} from '../submissions/submission-messages.js';
import {
  MANAGER_DECIDED_REQUEST,
  NOT_JOINED_REQUEST,
  REJOIN_REQUEST,
  onboardingOwnedClients,
} from '../clients/onboarding-owner.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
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
import { CANCELLED_BY_SELECTION } from '../interviews/cancel-coming-rounds.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_PENDING,
  CONFIRM_JOINED_YOURSELF,
  DECIDE_YOURSELF,
  NOT_CLIENT_DECIDER,
  NOT_JOINED_DECIDER,
  NOT_JOINED_OUTCOME_DECIDER,
  NOT_REJOIN_DECIDER,
  NO_REQUEST,
  OUT_OF_DATE,
  OWN_REQUEST,
  approvedMoveNote,
  approvedOutcomeNote,
  canDecideStageRequest,
  stageRequestAskedMessage,
  stageRequestDecidedMessage,
  StageRequestsService,
  toDecideWhere,
} from './stage-requests.service.js';
import {
  raiseStageRequest,
  requestApproverIds,
} from './raise-stage-request.js';
import { CreateStageRequestDto } from './dto/create-stage-request.dto.js';

// Only the database read is stubbed; the real rules run in pipeline-config/pipeline-rules.spec.ts and the e2e specs (T-836).
// These specs check that the service calls it with the right move and stops when it refuses.
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../pipeline-config/pipeline-rules.js')
  >()),
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));

// The move itself (stage log, payouts, the Joined notice) is tested in submissions; here only that approval makes it.
// The form rule has its own spec; here only when it is asked (T-2535).
vi.mock('../interviews/client-form-check.js', () => ({
  assertClientFormForMove: vi.fn().mockResolvedValue(null),
  takeClientFormForMove: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../submissions/interview-completed-move.js', () => ({
  closeInterviewOnMove: vi.fn(),
}));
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
  manager: {
    id: MANAGER,
    name: 'Deepa Manager',
    archivedAt: null as Date | null,
  },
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

/** The Manager of the client above: decides its Selected and Dropped (T-2516). */
const DECIDER = { ...as('MANAGER'), id: MANAGER };

describe('canDecideStageRequest', () => {
  const asked = (
    toStage: Stage = 'SELECTED',
    client = ONBOARDED,
    fromStage: Stage = 'SCREENING',
    joining: { id: string } | null = null,
    requesterId = RECRUITER,
    joinedMoves = 0,
  ) => ({
    fromStage,
    toStage,
    requestedBy: { id: requesterId },
    submission: {
      joining,
      _count: { stageChanges: joinedMoves },
      requirement: { client },
    },
  });

  it('lets the Owner decide for anyone', () => {
    for (const to of ['SELECTED', 'DROPPED', 'JOINED'] as const) {
      expect(canDecideStageRequest(as('BOSS'), asked(to))).toBe(true);
    }
  });

  describe('Selected and Dropped go to the client’s Manager (T-2516, D-22516)', () => {
    const requests = [
      asked('SELECTED'),
      asked('DROPPED'),
      asked('DROPPED', ONBOARDED, 'JOINED', { id: REQUEST }),
      asked('SELECTED', ONBOARDED, 'SCREENING', { id: REQUEST }),
    ];

    it('lets the client’s Manager decide, whoever asked', () => {
      for (const request of requests) {
        expect(canDecideStageRequest(DECIDER, request)).toBe(true);
      }
    });

    it.each([
      ['the Recruiter’s own Team Lead', as('TL')],
      ['another Manager', as('MANAGER')],
      ['another Recruiter', as('RECRUITER')],
      [
        'the Team Lead who owns the onboarding',
        { ...as('TL'), id: ONBOARDER, reportsToId: MANAGER },
      ],
    ])('refuses %s', (_, caller) => {
      for (const request of requests) {
        expect(canDecideStageRequest(caller, request)).toBe(false);
      }
    });

    it('moves a pending request to the new Manager when the client changes hands', () => {
      const handedOver = { ...ONBOARDED, managerId: ME };
      const request = asked('SELECTED', handedOver);
      expect(canDecideStageRequest(DECIDER, request)).toBe(false);
      expect(canDecideStageRequest(as('MANAGER'), request)).toBe(true);
    });

    it('never lets the requester decide their own request, the Owner and a new Manager included', () => {
      const own = asked('SELECTED', clientOf(), 'SCREENING', null, MANAGER);
      expect(canDecideStageRequest(DECIDER, own)).toBe(false);
      expect(canDecideStageRequest(as('BOSS'), own)).toBe(true);
      const byMe = (to: Stage) => asked(to, clientOf(), 'SCREENING', null, ME);
      expect(canDecideStageRequest(as('BOSS'), byMe('SELECTED'))).toBe(false);
      expect(canDecideStageRequest(as('BOSS'), byMe('JOINED'))).toBe(false);
    });
  });

  describe('Joined goes to the onboarding owner (T-2363, D-22363)', () => {
    const onboarder = { ...as('TL'), id: ONBOARDER };

    it('lets the named onboarding owner decide', () => {
      expect(canDecideStageRequest(onboarder, asked('JOINED'))).toBe(true);
    });

    it('refuses a Team Lead or the client’s Manager when they are not the onboarding owner', () => {
      expect(canDecideStageRequest(as('TL'), asked('JOINED'))).toBe(false);
      expect(canDecideStageRequest(DECIDER, asked('JOINED'))).toBe(false);
    });

    it('falls back to the agency default, then to the client’s Manager', () => {
      const byDefault = asked(
        'JOINED',
        clientOf(null, person(ONBOARDER, 'TL', MANAGER)),
      );
      expect(canDecideStageRequest(onboarder, byDefault)).toBe(true);
      expect(canDecideStageRequest(DECIDER, byDefault)).toBe(false);
      // An archived named owner and another Manager's TL as default: the client's Manager confirms.
      const fallback = asked(
        'JOINED',
        clientOf(
          person(ONBOARDER, 'TL', MANAGER, WHEN),
          person(RECRUITER, 'TL', ME),
        ),
      );
      expect(canDecideStageRequest(DECIDER, fallback)).toBe(true);
      expect(canDecideStageRequest(onboarder, fallback)).toBe(false);
    });
  });

  it('gives Not joined to the onboarding owner, the client’s Manager and the Owner, not the Recruiter’s Team Lead (T-2513, D-22513)', () => {
    for (const from of ['SCREENING', 'SELECTED'] as const) {
      const request = asked('DROPPED', ONBOARDED, from, { id: REQUEST });
      expect(canDecideStageRequest(as('TL'), request)).toBe(false);
      expect(
        canDecideStageRequest({ ...as('TL'), id: ONBOARDER }, request),
      ).toBe(true);
      expect(canDecideStageRequest(DECIDER, request)).toBe(true);
      expect(canDecideStageRequest(as('BOSS'), request)).toBe(true);
    }
  });
});

describe('back to Joined after a drop (T-2541, D-22541)', () => {
  const request = (joinedMoves: number, requesterId = RECRUITER) => ({
    fromStage: 'DROPPED' as const,
    toStage: 'JOINED' as const,
    requestedBy: { id: requesterId },
    submission: {
      joining: { id: REQUEST },
      _count: { stageChanges: joinedMoves },
      requirement: { client: ONBOARDED },
    },
  });

  it('is decided by the onboarding owner, the client’s Manager and the Owner, never by another Team Lead or Manager', () => {
    const back = request(1);
    expect(canDecideStageRequest({ ...as('TL'), id: ONBOARDER }, back)).toBe(
      true,
    );
    expect(canDecideStageRequest(DECIDER, back)).toBe(true);
    expect(canDecideStageRequest(as('BOSS'), back)).toBe(true);
    expect(canDecideStageRequest(as('TL'), back)).toBe(false);
    expect(canDecideStageRequest(as('MANAGER'), back)).toBe(false);
    expect(canDecideStageRequest(DECIDER, request(1, MANAGER))).toBe(false);
  });

  it('stays with the onboarding owner for a candidate who never joined (D-22363)', () => {
    expect(canDecideStageRequest(DECIDER, request(0))).toBe(false);
    expect(
      canDecideStageRequest({ ...as('TL'), id: ONBOARDER }, request(0)),
    ).toBe(true);
  });
});

describe('toDecideWhere (T-2363, T-2513, T-2516)', () => {
  const managed = (caller: { id: string; agencyId: string }) => ({
    AND: [
      MANAGER_DECIDED_REQUEST,
      {
        submission: {
          requirement: {
            client: { agencyId: caller.agencyId, managerId: caller.id },
          },
        },
      },
    ],
  });

  it('gives the Owner every request but their own', () => {
    expect(toDecideWhere(as('BOSS'))).toEqual({ requestedById: { not: ME } });
  });

  it('gives a Recruiter only the clients they manage, which is none', () => {
    expect(toDecideWhere(as('RECRUITER'))).toEqual({
      requestedById: { not: ME },
      OR: [managed(as('RECRUITER'))],
    });
  });

  it.each<Role>(['TL', 'MANAGER'])(
    'gives a %s Selected and Dropped by the client’s Manager, Joined and Not joined by the onboarding, never their own or their line’s',
    (role) => {
      const caller = { ...as(role), reportsToId: MANAGER };
      const owned = onboardingOwnedClients(caller);
      const decided =
        role === 'MANAGER'
          ? { agencyId: caller.agencyId, managerId: ME }
          : owned;
      const where = toDecideWhere(caller);
      expect(where).toEqual({
        requestedById: { not: ME },
        OR: [
          managed(caller),
          {
            AND: [
              { toStage: 'JOINED' },
              { submission: { requirement: { client: owned } } },
            ],
          },
          {
            AND: [
              NOT_JOINED_REQUEST,
              { submission: { requirement: { client: decided } } },
            ],
          },
          {
            AND: [
              REJOIN_REQUEST,
              { submission: { requirement: { client: decided } } },
            ],
          },
        ],
      });
      expect(JSON.stringify(where)).not.toContain('requestedBy"');
    },
  );
});

describe('requestApproverIds (T-2363, T-2513, T-2516)', () => {
  const ask = (
    client: ReturnType<typeof clientOf>,
    from: Stage,
    to: Stage,
    joining: { id: string } | null = null,
    requesterId = RECRUITER,
    joinedMoves = 0,
  ) =>
    requestApproverIds(
      {
        submission: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            requirement: { client },
            joining,
            _count: { stageChanges: joinedMoves },
          }),
        },
      } as never,
      {
        submissionId: SUBMISSION,
        requester: { ...as('RECRUITER'), id: requesterId },
        from,
        to,
      },
    );
  const joining = { id: REQUEST };

  it('asks the client’s Manager, not the requester’s line, for Selected, a plain drop and a drop after joining', async () => {
    await expect(ask(ONBOARDED, 'SCREENING', 'SELECTED')).resolves.toEqual([
      MANAGER,
    ]);
    await expect(ask(ONBOARDED, 'SELECTED', 'DROPPED')).resolves.toEqual([
      MANAGER,
    ]);
    await expect(ask(ONBOARDED, 'JOINED', 'DROPPED', joining)).resolves.toEqual(
      [MANAGER],
    );
  });

  it('asks the client’s Manager alone for a move back from Dropped after joining (T-2547)', async () => {
    await expect(
      ask(ONBOARDED, 'DROPPED', 'SCREENING', joining, RECRUITER, 1),
    ).resolves.toEqual([MANAGER]);
  });

  it('asks the onboarding owner and the client’s Manager for Not joined, once when they are the same', async () => {
    await expect(
      ask(ONBOARDED, 'SELECTED', 'DROPPED', joining),
    ).resolves.toEqual([ONBOARDER, MANAGER]);
    await expect(
      ask(clientOf(), 'SELECTED', 'DROPPED', joining),
    ).resolves.toEqual([MANAGER]);
  });

  it('asks the onboarding owner and the client’s Manager to move a dropped joiner back to Joined, the onboarding owner alone when they never joined (T-2541)', async () => {
    await expect(
      ask(ONBOARDED, 'DROPPED', 'JOINED', joining, RECRUITER, 1),
    ).resolves.toEqual([ONBOARDER, MANAGER]);
    await expect(
      ask(clientOf(), 'DROPPED', 'JOINED', joining, RECRUITER, 1),
    ).resolves.toEqual([MANAGER]);
    await expect(ask(ONBOARDED, 'DROPPED', 'JOINED', joining)).resolves.toEqual(
      [ONBOARDER],
    );
  });

  it('asks the onboarding owner for Joined: named, else agency default, else the client’s Manager', async () => {
    const at = (client: ReturnType<typeof clientOf>) =>
      ask(client, 'SELECTED', 'JOINED', joining);
    await expect(at(ONBOARDED)).resolves.toEqual([ONBOARDER]);
    await expect(
      at(clientOf(null, person(ONBOARDER, 'TL', MANAGER))),
    ).resolves.toEqual([ONBOARDER]);
    await expect(at(clientOf())).resolves.toEqual([MANAGER]);
    await expect(
      at(clientOf(person(ONBOARDER, 'TL', MANAGER, WHEN))),
    ).resolves.toEqual([MANAGER]);
  });

  it('a vendor row’s Selected goes to the client’s Manager, never to its recruiter’s Team Lead (T-2486ab)', async () => {
    const lead = { ...as('TL'), reportsToId: MANAGER };
    const findUniqueOrThrow = vi.fn().mockResolvedValue({
      owner: { id: RECRUITER, reportsToId: lead.id },
      candidate: { vendorId: 'v1' },
      requirement: { client: clientOf() },
      _count: { stageChanges: 0 },
      joining: null,
    });
    await expect(
      requestApproverIds({ submission: { findUniqueOrThrow } } as never, {
        submissionId: SUBMISSION,
        requester: { ...as('RECRUITER'), id: RECRUITER },
        from: 'INTERVIEW_COMPLETED',
        to: 'SELECTED',
      }),
    ).resolves.toEqual([MANAGER]);
    const request = {
      fromStage: 'INTERVIEW_COMPLETED' as const,
      toStage: 'SELECTED' as const,
      requestedBy: { id: RECRUITER },
      submission: {
        joining: null,
        _count: { stageChanges: 0 },
        requirement: { client: clientOf() },
      },
    };
    expect(canDecideStageRequest(lead, request)).toBe(false);
    expect(canDecideStageRequest(DECIDER, request)).toBe(true);
  });

  it('never asks the requester', async () => {
    await expect(
      ask(ONBOARDED, 'SCREENING', 'SELECTED', null, MANAGER),
    ).resolves.toEqual([]);
    await expect(
      ask(ONBOARDED, 'SELECTED', 'DROPPED', joining, MANAGER),
    ).resolves.toEqual([ONBOARDER]);
  });
});

describe('raiseStageRequest stores the asked outcome (T-2479, D-22479)', () => {
  const db = () => ({
    stageChangeRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: REQUEST }),
    },
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        requirement: { client: ONBOARDED },
        _count: { stageChanges: 0 },
        joining: { id: REQUEST },
      }),
    },
  });
  const input = {
    submissionId: SUBMISSION,
    candidateName: 'Ravi',
    requester: {
      id: RECRUITER,
      name: 'Deepa',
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

describe('CreateStageRequestDto droppedOn (T-2513)', () => {
  const problems = async (droppedOn?: unknown) => {
    const dto = plainToInstance(CreateStageRequestDto, {
      submissionId: SUBMISSION,
      stage: 'DROPPED',
      ...(droppedOn === undefined ? {} : { droppedOn }),
    });
    return (await validate(dto)).map((e) => e.property);
  };

  it('takes a real day or none', async () => {
    expect(await problems()).toEqual([]);
    expect(await problems('2026-11-29')).toEqual([]);
  });

  it.each(['29-11-2026', '2026-02-30', '2026-11-29T10:00:00Z', '', 5])(
    'refuses %j',
    async (value) => {
      expect(await problems(value)).toEqual(['droppedOn']);
    },
  );
});

describe('raiseStageRequest stores the drop day (T-2513, D-22513)', () => {
  afterEach(() => vi.useRealTimers());
  const raise = async (input: { to: Stage; droppedOn?: string }) => {
    const db = {
      stageChangeRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: REQUEST }),
      },
      pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      submission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          requirement: { client: ONBOARDED },
          _count: { stageChanges: 0 },
          joining: { id: REQUEST },
        }),
      },
    };
    await raiseStageRequest(db as never, {
      submissionId: SUBMISSION,
      candidateName: 'Ravi',
      requester: { ...as('RECRUITER'), id: RECRUITER },
      from: 'SELECTED',
      ...input,
    });
    return {
      db,
      data: db.stageChangeRequest.create.mock.calls[0][0].data as {
        droppedOn: Date | null;
      },
    };
  };

  it('stores the day given', async () => {
    const { data } = await raise({ to: 'DROPPED', droppedOn: '2026-11-29' });
    expect(data.droppedOn).toEqual(toDbDate('2026-11-29'));
  });

  it('stores the India day of the request when none is given (an interview result, a No show)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T19:00:00Z'));
    const { data } = await raise({ to: 'DROPPED' });
    expect(data.droppedOn).toEqual(toDbDate('2026-12-01'));
  });

  it('stores none for another stage, even when one is passed', async () => {
    const { data } = await raise({ to: 'SELECTED', droppedOn: '2026-11-29' });
    expect(data.droppedOn).toBeNull();
  });

  it('looks up both people to tell in the requester’s agency, without archived ones', async () => {
    const { db } = await raise({ to: 'DROPPED' });
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: [ONBOARDER, MANAGER] },
        agencyId: '00000000-0000-4000-8000-000000000001',
        archivedAt: null,
      },
      select: { id: true },
    });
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
    toStage: Stage = 'SELECTED',
    client = ONBOARDED,
    requesterId = RECRUITER,
  ) => ({
    id: REQUEST,
    fromStage: 'SCREENING' as Stage,
    toStage,
    droppedOn: null as Date | null,
    status,
    createdAt: WHEN,
    requestedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: requesterId,
      name: 'Deepa',
      role: 'RECRUITER' as Role,
    },
    submission: {
      id: SUBMISSION,
      stage: 'SCREENING' as Stage,
      _count: { stageChanges: 0 },
      joining: null as { id: string } | null,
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
  /** What `assertOutcomeDecider` reads of the submission: its client and whether it has a joining. */
  const decidedAt = (joining: { id: string } | null, client = ONBOARDED) => ({
    joining,
    requirement: { client },
    _count: { stageChanges: 0 },
  });
  let tx: {
    pipelineStageRule: { findMany: ReturnType<typeof vi.fn> };
    stageChangeRequest: { updateMany: ReturnType<typeof vi.fn> };
    stageRequestStatusChange: { create: ReturnType<typeof vi.fn> };
    submission: Record<
      'findUniqueOrThrow' | 'findUnique',
      ReturnType<typeof vi.fn>
    >;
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
        findUniqueOrThrow: fn().mockResolvedValue({
          stage: 'SCREENING',
          interviews: [],
        }),
        // `assertOutcomeDecider` reads who decides.
        findUnique: fn().mockResolvedValue(decidedAt(null)),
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
    it('limits "to decide" to pending requests the caller decides', async () => {
      const tl = { ...as('TL'), reportsToId: MANAGER };
      await service.list(tl, { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ status: 'PENDING' });
      expect(where.AND).toContainEqual(toDecideWhere(tl));
      expect(prisma.stageChangeRequest.count).toHaveBeenCalledWith({ where });
    });

    it('leaves out of "to decide" only the Owner’s own requests', async () => {
      await service.list(as('BOSS'), { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND.slice(2)).toEqual([
        { status: 'PENDING' },
        { requestedById: { not: ME } },
      ]);
    });

    it('names who is asked: the client’s Manager for Selected, the onboarding owner for Joined, null when that person asked or is archived (T-2363, T-2516)', async () => {
      prisma.stageChangeRequest.findMany.mockResolvedValueOnce([
        requestRow(),
        requestRow('PENDING', 'JOINED'),
        requestRow('PENDING', 'SELECTED', ONBOARDED, MANAGER),
        requestRow('PENDING', 'SELECTED', {
          ...ONBOARDED,
          manager: { ...ONBOARDED.manager, archivedAt: WHEN },
        }),
        requestRow('PENDING', 'JOINED', ONBOARDED, ONBOARDER),
        {
          ...requestRow('PENDING', 'DROPPED', ONBOARDED, ONBOARDER),
          submission: { ...requestRow().submission, joining: { id: ME } },
        },
      ]);
      const items = (await service.list(as('BOSS'), { page: 1, pageSize: 20 }))
        .items;
      expect(items.map((i) => i.approver)).toEqual([
        { id: MANAGER, name: 'Deepa Manager' },
        { id: ONBOARDER, name: 'Deepa TL' },
        null,
        null,
        null,
        // Not joined asked by the onboarding owner of then: the Manager may still decide it.
        { id: MANAGER, name: 'Deepa Manager' },
      ]);
      // The client brief keeps only its id and name.
      expect(items[1].submission.requirement.client).toEqual({
        id: ME,
        name: 'Deepa Textiles',
      });
    });

    it('lets the onboarding owner, not the requester’s TL, decide a Joined request', async () => {
      prisma.stageChangeRequest.findMany.mockResolvedValue([
        requestRow('PENDING', 'JOINED'),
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
      const [asLine] = (await service.list(as('TL'), { page: 1, pageSize: 20 }))
        .items;
      expect(asLine).toMatchObject({ canDecide: false, canCancel: false });
      const [asManager] = (
        await service.list(DECIDER, { page: 1, pageSize: 20 })
      ).items;
      expect(asManager).toMatchObject({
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
      _count: { stageChanges: 0 },
      joining: null as { id: string } | null,
      interviews: [] as { id: string }[],
      requirement: { client: ONBOARDED },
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

    it('refuses a drop day in the future or on another stage (400), before anything is written (T-2513)', async () => {
      const tomorrow = indiaDay(new Date(Date.now() + 24 * 60 * 60 * 1000));
      prisma.submission.findFirst.mockResolvedValue(submission);
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'DROPPED',
          droppedOn: tomorrow,
        }),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_IN_FUTURE));
      await expect(
        service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'SELECTED',
          droppedOn: '2026-10-29',
        }),
      ).rejects.toThrow(new BadRequestException(DROP_DATE_NOT_DROPPED));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('raises nothing while the client form the move needs is not filled (T-2535)', async () => {
      prisma.submission.findFirst.mockResolvedValueOnce(submission);
      vi.mocked(assertClientFormForMove).mockRejectedValueOnce(
        new ConflictException('form'),
      );
      await expect(
        service.create(
          { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME },
          { submissionId: SUBMISSION, stage: 'SELECTED' },
        ),
      ).rejects.toThrow('form');
      expect(prisma.$transaction).not.toHaveBeenCalled();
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

    describe('back from Selected or Joined (T-2526, D-22523)', () => {
      it.each<[Role, Stage, Stage]>([
        ['RECRUITER', 'SELECTED', 'SCREENING'],
        ['TL', 'JOINED', 'INTERVIEW_COMPLETED'],
      ])('takes a %s’s request from %s to %s', async (role, from, stage) => {
        prisma.submission.findFirst.mockResolvedValueOnce({
          ...submission,
          stage: from,
        });
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce({
          id: REQUEST,
        });
        // Past every check but the one for a request already waiting.
        await expect(
          service.create(
            { ...as(role), id: RECRUITER, reportsToId: ME },
            { submissionId: SUBMISSION, stage },
          ),
        ).rejects.toThrow(new ConflictException(ALREADY_PENDING));
      });

      it('refuses the client’s Manager, who moves it themselves, and a move that needs no approval (400)', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce({
          ...submission,
          stage: 'JOINED',
        });
        await expect(
          service.create(DECIDER, {
            submissionId: SUBMISSION,
            stage: 'SCREENING',
          }),
        ).rejects.toThrow(new BadRequestException(DECIDE_YOURSELF));
        prisma.submission.findFirst.mockResolvedValueOnce(submission);
        await expect(
          service.create(recruiter, {
            submissionId: SUBMISSION,
            stage: 'INTERESTED',
          }),
        ).rejects.toThrow(new BadRequestException(DECIDE_YOURSELF));
      });

      it('refuses Interview scheduled with no round booked, and takes it with one', async () => {
        const at = { ...submission, stage: 'SELECTED' };
        const ask = {
          submissionId: SUBMISSION,
          stage: 'INTERVIEW_SCHEDULED' as const,
        };
        prisma.submission.findFirst.mockResolvedValueOnce(at);
        await expect(service.create(recruiter, ask)).rejects.toMatchObject({
          response: { code: 'INTERVIEW_ROUND_REQUIRED' },
        });
        prisma.submission.findFirst.mockResolvedValueOnce({
          ...at,
          interviews: [{ id: ME }],
        });
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce({
          id: REQUEST,
        });
        await expect(service.create(recruiter, ask)).rejects.toThrow(
          new ConflictException(ALREADY_PENDING),
        );
      });
    });

    describe('back from Dropped (T-2547, D-22547)', () => {
      const dropped = (joinedMoves: number) => ({
        ...submission,
        stage: 'DROPPED',
        _count: { stageChanges: joinedMoves },
      });
      const ask = { submissionId: SUBMISSION, stage: 'SCREENING' as const };

      it.each<Role>(['RECRUITER', 'TL'])(
        'takes a %s’s request for someone who had joined, and sends them to move anyone else',
        async (role) => {
          const caller = { ...as(role), id: RECRUITER, reportsToId: ME };
          prisma.submission.findFirst.mockResolvedValueOnce(dropped(1));
          prisma.stageChangeRequest.findFirst.mockResolvedValueOnce({
            id: REQUEST,
          });
          await expect(service.create(caller, ask)).rejects.toThrow(
            new ConflictException(ALREADY_PENDING),
          );
          prisma.submission.findFirst.mockResolvedValueOnce(dropped(0));
          await expect(service.create(caller, ask)).rejects.toThrow(
            new BadRequestException(DECIDE_YOURSELF),
          );
        },
      );

      it('refuses the client’s Manager, who moves them (400)', async () => {
        prisma.submission.findFirst.mockResolvedValueOnce(dropped(1));
        await expect(service.create(DECIDER, ask)).rejects.toThrow(
          new BadRequestException(DECIDE_YOURSELF),
        );
      });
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
              _count: { stageChanges: 0 },
              joining: { id: ME },
            }),
          },
          user: {
            // The people to tell, all active; `createNotifications` reads the rest as none.
            findMany: fn()
              .mockImplementationOnce(
                ({ where }: { where: { id: { in: string[] } } }) =>
                  Promise.resolve(where.id.in.map((id) => ({ id }))),
              )
              .mockResolvedValue([]),
          },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(requestRow('PENDING', 'JOINED', client));
        return tx as typeof tx & {
          user: { findMany: ReturnType<typeof vi.fn> };
          notification: { createMany: ReturnType<typeof vi.fn> };
        };
      };
      const toldTo = (t: ReturnType<typeof raiseTx>) =>
        (
          t.user.findMany.mock.calls[0][0] as {
            where: { id: { in: string[] } };
          }
        ).where.id.in;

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
        t.user.findMany.mockReset().mockResolvedValue([]);
        prisma.submission.findFirst.mockResolvedValueOnce(joinedSubmission());
        await service.create(
          { ...as('RECRUITER'), id: RECRUITER, reportsToId: ME },
          { submissionId: SUBMISSION, stage: 'JOINED' },
        );
        expect(t.notification.createMany).not.toHaveBeenCalled();
      });

      it.each<[Role, Stage, Stage]>([
        ['RECRUITER', 'SCREENING', 'SELECTED'],
        ['TL', 'SCREENING', 'SELECTED'],
        ['TL', 'SCREENING', 'DROPPED'],
        // A Manager of another client.
        ['MANAGER', 'SCREENING', 'DROPPED'],
      ])(
        'lets a %s ask to move from %s to %s, and tells the client’s Manager, not the requester’s line (T-2516)',
        async (role, from, stage) => {
          const t = raiseTx();
          t.submission.findUniqueOrThrow.mockResolvedValue({
            requirement: { client: ONBOARDED },
            _count: { stageChanges: 0 },
            joining: null,
          });
          prisma.stageChangeRequest.findFirst
            .mockReset()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(requestRow('PENDING', stage));
          prisma.submission.findFirst.mockResolvedValueOnce({
            ...submission,
            stage: from,
          });
          const res = await service.create(
            { ...as(role), id: RECRUITER, reportsToId: ME },
            { submissionId: SUBMISSION, stage: stage as 'SELECTED' },
          );
          expect(toldTo(t)).toEqual([MANAGER]);
          expect(res).toMatchObject({
            approver: { id: MANAGER, name: 'Deepa Manager' },
            canDecide: false,
            canCancel: true,
          });
        },
      );

      it.each<Stage>(['SELECTED', 'DROPPED'])(
        'refuses the client’s Manager asking for %s (400): they move it themselves',
        async (stage) => {
          prisma.submission.findFirst.mockResolvedValueOnce(submission);
          await expect(
            service.create(DECIDER, {
              submissionId: SUBMISSION,
              stage: stage as 'SELECTED',
            }),
          ).rejects.toThrow(new BadRequestException(DECIDE_YOURSELF));
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it('refuses the onboarding Team Lead asking for Not joined, but takes their drop after joining (T-2516)', async () => {
        const onboarder = {
          ...as('TL'),
          id: ONBOARDER,
          reportsToId: MANAGER,
        };
        const dropFrom = (stage: Stage) => ({
          ...submission,
          stage,
          _count: { stageChanges: 0 },
          joining: { id: ME },
        });
        const drop = { submissionId: SUBMISSION, stage: 'DROPPED' } as const;
        prisma.submission.findFirst.mockResolvedValueOnce(dropFrom('SELECTED'));
        await expect(service.create(onboarder, drop)).rejects.toThrow(
          new BadRequestException(DECIDE_YOURSELF),
        );
        const t = raiseTx();
        prisma.submission.findFirst.mockResolvedValueOnce(dropFrom('JOINED'));
        await service.create(onboarder, drop);
        expect(toldTo(t)).toEqual([MANAGER]);
      });

      it('takes a Team Lead’s request to move a dropped joiner back to Joined, and refuses the client’s Manager, who moves them (T-2541)', async () => {
        const dropped = {
          ...submission,
          stage: 'DROPPED' as Stage,
          _count: { stageChanges: 1 },
          joining: { id: ME },
        };
        const t = raiseTx();
        t.submission.findUniqueOrThrow.mockResolvedValue({
          requirement: { client: ONBOARDED },
          _count: { stageChanges: 1 },
          joining: { id: ME },
        });
        prisma.submission.findFirst.mockResolvedValueOnce(dropped);
        await service.create(
          { ...as('TL'), reportsToId: MANAGER },
          { submissionId: SUBMISSION, stage: 'JOINED' },
        );
        expect(toldTo(t)).toEqual([ONBOARDER, MANAGER]);
        prisma.$transaction.mockClear();
        prisma.submission.findFirst.mockResolvedValueOnce(dropped);
        await expect(
          service.create(DECIDER, {
            submissionId: SUBMISSION,
            stage: 'JOINED',
          }),
        ).rejects.toThrow(new BadRequestException(DECIDE_YOURSELF));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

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

    it.each<Role>(['TL', 'MANAGER'])(
      'is a 403 for a %s who is not the client’s Manager, the Recruiter’s own line included (T-2516)',
      async (role) => {
        for (const to of ['APPROVED', 'REJECTED'] as const) {
          await expect(
            service.decide(as(role), REQUEST, to, 'No.'),
          ).rejects.toThrow(new ForbiddenException(NOT_CLIENT_DECIDER));
        }
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each<[string, Role, Stage]>([
      ['the client’s Manager', 'MANAGER', 'SELECTED'],
      ['the Owner', 'BOSS', 'JOINED'],
    ])(
      'is a 403 for %s on their own request (T-2516)',
      async (_, role, stage) => {
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          requestRow('PENDING', stage, ONBOARDED, MANAGER),
        );
        await expect(
          service.decide(
            { ...as(role), id: MANAGER },
            REQUEST,
            'APPROVED',
            null,
          ),
        ).rejects.toThrow(new ForbiddenException(OWN_REQUEST));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('refuses the approval again in the transaction when the client changed hands meanwhile (T-2516)', async () => {
      tx.submission.findUnique.mockResolvedValueOnce(
        decidedAt(null, { ...ONBOARDED, managerId: ME }),
      );
      vi.mocked(changeStage).mockClear();
      await expect(
        service.decide(DECIDER, REQUEST, 'APPROVED', null),
      ).rejects.toThrow(notStageDecider('Selected'));
      expect(changeStage).not.toHaveBeenCalled();
    });

    describe('a Joined request (T-2363, D-22363)', () => {
      const approveTx = () =>
        Object.assign(tx, {
          submission: {
            findUniqueOrThrow: fn().mockResolvedValue({
              stage: 'SCREENING',
              interviews: [],
            }),
            // `assertOutcomeDecider` reads who confirms.
            findUnique: fn().mockResolvedValue(decidedAt({ id: ME })),
          },
          joining: { findUnique: fn().mockResolvedValue({ id: ME }) },
          user: { findMany: fn().mockResolvedValue([]) },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });

      it('is a 403 for the Recruiter’s own Team Lead who is not the onboarding owner, and changes nothing', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('PENDING', 'JOINED'),
        );
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_JOINED_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is a 403 for the client’s Manager when a TL owns onboarding', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          requestRow('PENDING', 'JOINED'),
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
          requestRow('PENDING', 'JOINED'),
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
        tx.submission.findUnique.mockResolvedValueOnce(
          decidedAt({ id: ME }, clientOf(person(RECRUITER, 'TL', MANAGER))),
        );
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          requestRow('PENDING', 'JOINED'),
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

    describe('a step back from Selected or Joined (T-2526, D-22523)', () => {
      const stepBack = (to: Stage, over: object = {}) => ({
        ...requestRow('PENDING', to),
        fromStage: 'SELECTED' as Stage,
        ...over,
      });
      const approveFrom = (interviews: { id: string }[] = []) =>
        Object.assign(tx, {
          submission: {
            findUniqueOrThrow: fn().mockResolvedValue({
              stage: 'SELECTED',
              interviews,
            }),
            findUnique: fn().mockResolvedValue(decidedAt(null)),
          },
          user: { findMany: fn().mockResolvedValue([]) },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });
      beforeEach(() => {
        vi.mocked(changeStage).mockClear();
        vi.mocked(closeInterviewOnMove).mockClear();
      });

      it('is a 403 for a Team Lead and changes nothing', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
          stepBack('SCREENING'),
        );
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_CLIENT_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('is made when the client’s Manager approves, telling the round what stage it went to', async () => {
        approveFrom();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          stepBack('SCREENING'),
        );
        await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ from: 'SELECTED', to: 'SCREENING' }),
        );
        expect(closeInterviewOnMove).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ from: 'SELECTED', to: 'SCREENING' }),
        );
        expect(takeClientFormForMove).toHaveBeenCalledWith(tx, {
          submissionId: SUBMISSION,
          from: 'SELECTED',
          to: 'SCREENING',
        });
      });

      it('closes a due round when approved back to Interview completed, unless an interview result asked', async () => {
        approveFrom();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          stepBack('INTERVIEW_COMPLETED'),
        );
        await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(closeInterviewOnMove).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({
            submissionId: SUBMISSION,
            changedById: DECIDER.id,
            note: 'Offer accepted.',
          }),
        );
        vi.mocked(closeInterviewOnMove).mockClear();
        Object.assign(tx.submission, {
          updateMany: fn().mockResolvedValue({ count: 1 }),
        });
        Object.assign(tx, {
          submissionPostInterviewChange: { create: fn() },
        });
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          stepBack('INTERVIEW_COMPLETED', {
            postInterviewStatus: 'SHORTLISTED',
          }),
        );
        await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(closeInterviewOnMove).not.toHaveBeenCalled();
      });

      it('moves nobody while the client form is not filled (T-2535)', async () => {
        approveFrom();
        vi.mocked(changeStage).mockClear();
        vi.mocked(takeClientFormForMove).mockRejectedValueOnce(
          new ConflictException('form'),
        );
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          stepBack('SCREENING'),
        );
        await expect(
          service.decide(DECIDER, REQUEST, 'APPROVED', null),
        ).rejects.toThrow('form');
        expect(changeStage).not.toHaveBeenCalled();
      });

      it('is refused on approval when the round it relied on was cancelled meanwhile', async () => {
        approveFrom();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          stepBack('INTERVIEW_SCHEDULED'),
        );
        await expect(
          service.decide(DECIDER, REQUEST, 'APPROVED', null),
        ).rejects.toMatchObject({
          response: { code: 'INTERVIEW_ROUND_REQUIRED' },
        });
        expect(changeStage).not.toHaveBeenCalled();
      });

      it.each([
        ['Round 1: Result Selected taken back. Wrong row.', true],
        ['Offer accepted.', false],
      ])(
        'tells the round whether a result is taken back, by the note “%s” (T-2560)',
        async (note, resultTakenBack) => {
          approveFrom(resultTakenBack ? [] : [{ id: ME }]);
          const row = stepBack('INTERVIEW_SCHEDULED');
          prisma.stageChangeRequest.findFirst.mockResolvedValue({
            ...row,
            statusChanges: [{ ...row.statusChanges[0], note }],
          });
          await service.decide(DECIDER, REQUEST, 'APPROVED', null);
          expect(changeStage).toHaveBeenCalledTimes(1);
          expect(closeInterviewOnMove).toHaveBeenCalledWith(
            tx,
            expect.objectContaining({ note, resultTakenBack }),
          );
        },
      );
    });

    describe('a drop request (T-2513, D-22513)', () => {
      const approveTx = (joining: { id: string } | null, from: Stage) =>
        Object.assign(tx, {
          submission: {
            findUniqueOrThrow: fn().mockResolvedValue({
              stage: from,
              interviews: [],
            }),
            findUnique: fn().mockResolvedValue(decidedAt(joining)),
          },
          user: { findMany: fn().mockResolvedValue([]) },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });
      const dropRow = (
        over: Partial<ReturnType<typeof requestRow>> = {},
        joining: { id: string } | null = { id: ME },
      ) => {
        const base = requestRow('PENDING', 'DROPPED');
        return {
          ...base,
          ...over,
          submission: { ...base.submission, joining },
        };
      };
      const onboardingJoining = { id: ME };

      it('is a 403 for the Recruiter’s Team Lead when the candidate has a joining date but has not joined', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(dropRow());
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_JOINED_OUTCOME_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it.each<[string, Role, string]>([
        ['the client’s Manager', 'MANAGER', MANAGER],
        ['the onboarding owner', 'TL', ONBOARDER],
        ['the Owner', 'BOSS', ME],
      ])('lets %s approve it, with the day it stored', async (_, role, id) => {
        approveTx(onboardingJoining, 'SCREENING');
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          dropRow({ droppedOn: toDbDate('2026-10-29') }),
        );
        const res = await service.decide(
          { ...as(role), id, reportsToId: MANAGER },
          REQUEST,
          'APPROVED',
          null,
        );
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ to: 'DROPPED', droppedOn: '2026-10-29' }),
        );
        expect(res.droppedOn).toBe('2026-10-29');
      });

      it('passes the day the person left, not the day of approval, for a drop after joining the client’s Manager approves', async () => {
        approveTx(onboardingJoining, 'JOINED');
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          dropRow({ fromStage: 'JOINED', droppedOn: toDbDate('2026-10-29') }),
        );
        await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ from: 'JOINED', droppedOn: '2026-10-29' }),
        );
      });

      it('uses the India day an old request was made when it stored none', async () => {
        approveTx(null, 'SCREENING');
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          dropRow({ createdAt: new Date('2026-10-31T18:30:00Z') }, null),
        );
        const res = await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ droppedOn: '2026-11-01' }),
        );
        expect(res.droppedOn).toBe('2026-11-01');
      });

      it('sends no drop day with a move to another stage', async () => {
        approveTx(null, 'SCREENING');
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
        const res = await service.decide(DECIDER, REQUEST, 'APPROVED', null);
        expect(
          vi.mocked(changeStage).mock.calls[0]?.[1].droppedOn,
        ).toBeUndefined();
        expect(res.droppedOn).toBeNull();
      });

      it('is refused in the transaction as Not joined when a joining date was set and the client changed hands after the request was read', async () => {
        approveTx(onboardingJoining, 'SCREENING');
        tx.submission.findUnique.mockResolvedValue(
          decidedAt(onboardingJoining, { ...ONBOARDED, managerId: ME }),
        );
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(
          dropRow({}, null),
        );
        await expect(
          service.decide(DECIDER, REQUEST, 'APPROVED', null),
        ).rejects.toMatchObject({
          status: 403,
          response: notOutcomeDecider().getResponse(),
        });
        expect(changeStage).not.toHaveBeenCalled();
      });

      it('names the onboarding owner as the approver, and the client’s Manager for any other drop; the Manager decides both', async () => {
        prisma.stageChangeRequest.findMany.mockResolvedValueOnce([
          dropRow(),
          dropRow({}, null),
        ]);
        const { items } = await service.list(DECIDER, {
          page: 1,
          pageSize: 20,
        });
        expect(items.map((i) => [i.approver?.id, i.canDecide])).toEqual([
          [ONBOARDER, true],
          [MANAGER, true],
        ]);
        // Whether a joining exists stays inside the API.
        expect(items[0].submission).not.toHaveProperty('joining');
      });
    });

    describe('a request back to Joined after a drop (T-2541, D-22541)', () => {
      const backRow = (requesterId = RECRUITER) => {
        const base = requestRow('PENDING', 'JOINED', ONBOARDED, requesterId);
        return {
          ...base,
          fromStage: 'DROPPED' as Stage,
          submission: {
            ...base.submission,
            stage: 'DROPPED' as Stage,
            joining: { id: ME },
            _count: { stageChanges: 1 },
          },
        };
      };
      const approveTx = () =>
        Object.assign(tx, {
          joining: { findUnique: fn().mockResolvedValue({ id: ME }) },
          submission: {
            findUniqueOrThrow: fn().mockResolvedValue({
              stage: 'DROPPED',
              interviews: [],
            }),
            findUnique: fn().mockResolvedValue({
              ...decidedAt({ id: ME }),
              _count: { stageChanges: 1 },
            }),
          },
          user: { findMany: fn().mockResolvedValue([]) },
          notification: { createMany: fn().mockResolvedValue({ count: 1 }) },
          platformNotificationEvent: { findMany: fn().mockResolvedValue([]) },
          notificationEventSetting: { findMany: fn().mockResolvedValue([]) },
        });

      it('is a 403 for a Team Lead who does not own the onboarding', async () => {
        prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(backRow());
        await expect(
          service.decide(as('TL'), REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ForbiddenException(NOT_REJOIN_DECIDER));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it.each<[string, Role, string]>([
        ['the client’s Manager', 'MANAGER', MANAGER],
        ['the onboarding owner', 'TL', ONBOARDER],
        ['the Owner', 'BOSS', ME],
      ])('moves the candidate when %s approves', async (_, role, id) => {
        approveTx();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst.mockResolvedValue(backRow());
        await service.decide(
          { ...as(role), id, reportsToId: MANAGER },
          REQUEST,
          'APPROVED',
          null,
        );
        expect(changeStage).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ from: 'DROPPED', to: 'JOINED' }),
        );
      });

      it('names the onboarding owner as the approver, the client’s Manager when that owner asked, and keeps the count inside', async () => {
        prisma.stageChangeRequest.findMany.mockResolvedValueOnce([
          backRow(),
          backRow(ONBOARDER),
        ]);
        const { items } = await service.list(DECIDER, {
          page: 1,
          pageSize: 20,
        });
        expect(items.map((i) => [i.approver?.id, i.canDecide])).toEqual([
          [ONBOARDER, true],
          [MANAGER, true],
        ]);
        expect(items[0].submission).not.toHaveProperty('_count');
      });
    });

    it('is a 409 when it is no longer pending', async () => {
      prisma.stageChangeRequest.findFirst.mockResolvedValueOnce(
        requestRow('APPROVED'),
      );
      await expect(
        service.decide(DECIDER, REQUEST, 'REJECTED', 'No.'),
      ).rejects.toThrow(
        new ConflictException('This request is already approved.'),
      );
    });

    it('is a 409 for the second of two people deciding at once', async () => {
      tx.stageChangeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.decide(DECIDER, REQUEST, 'REJECTED', 'No.'),
      ).rejects.toThrow(ConflictException);
      expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
    });

    it('refuses to approve when the candidate has moved since the request (409)', async () => {
      tx.submission.findUniqueOrThrow.mockResolvedValueOnce({
        stage: 'INTERVIEW_COMPLETED',
        interviews: [],
      });
      await expect(
        service.decide(DECIDER, REQUEST, 'APPROVED', null),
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
        service.decide(DECIDER, REQUEST, 'APPROVED', null),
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
      await service.decide(DECIDER, REQUEST, 'REJECTED', 'No.');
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
        ...requestRow('PENDING', 'JOINED'),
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
        _count: { stageChanges: 0 },
        joining: null,
        interviews: [],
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
        t.submission.findUniqueOrThrow.mockResolvedValue({
          requirement: { client: ONBOARDED },
          _count: { stageChanges: 0 },
          joining: null,
        });
        prisma.submission.findFirst.mockResolvedValueOnce(submission);
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(requestRow());
        return t as typeof t & {
          stageChangeRequest: { create: ReturnType<typeof vi.fn> };
        };
      };

      it('stores the drop day the Recruiter gave (T-2513)', async () => {
        const t = raise();
        await service.create(recruiter, {
          submissionId: SUBMISSION,
          stage: 'DROPPED',
          droppedOn: '2026-10-29',
        });
        expect(
          t.stageChangeRequest.create.mock.calls[0][0].data.droppedOn,
        ).toEqual(toDbDate('2026-10-29'));
      });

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
            droppedOn: null,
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
          service.decide(DECIDER, REQUEST, 'APPROVED', null),
        ).rejects.toThrow(new ConflictException(OUT_OF_DATE));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('approves: guards the update by PENDING, logs the change, moves the stage and tells the requester', async () => {
        const t = quietNotices();
        vi.mocked(changeStage).mockClear();
        prisma.stageChangeRequest.findFirst
          .mockResolvedValueOnce(requestRow())
          .mockResolvedValueOnce(requestRow('APPROVED'));
        await service.decide(DECIDER, REQUEST, 'APPROVED', 'Go ahead.');
        expect(t.stageChangeRequest.updateMany).toHaveBeenCalledWith({
          where: { id: REQUEST, status: 'PENDING' },
          data: { status: 'APPROVED' },
        });
        expect(t.stageRequestStatusChange.create).toHaveBeenCalledWith({
          data: {
            requestId: REQUEST,
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            changedById: MANAGER,
            note: 'Go ahead.',
          },
        });
        expect(changeStage).toHaveBeenCalledWith(
          t,
          expect.objectContaining({
            submissionId: SUBMISSION,
            from: 'SCREENING',
            to: 'SELECTED',
            changedById: MANAGER,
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
        await service.decide(DECIDER, REQUEST, 'REJECTED', 'No fit.');
        expect(changeStage).not.toHaveBeenCalled();
        expect(t.submission.findUniqueOrThrow).not.toHaveBeenCalled();
        expect(t.stageRequestStatusChange.create.mock.calls[0][0].data).toEqual(
          {
            requestId: REQUEST,
            fromStatus: 'PENDING',
            toStatus: 'REJECTED',
            changedById: MANAGER,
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
                    : { stage: 'SCREENING', interviews: [] },
              ),
              findUnique: fn().mockResolvedValue(decidedAt(null)),
              updateMany: fn().mockResolvedValue({ count: 1 }),
            },
            submissionPostInterviewChange: { create: fn() },
            interview: {
              findMany: fn().mockResolvedValue([
                { id: 'round-2', scheduledAt: WHEN, timeSet: true },
              ]),
              updateMany: fn().mockResolvedValue({ count: 1 }),
            },
            interviewChange: { create: fn() },
          });
        };

        it('approving sets it on the submission after the move and logs the approver', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          vi.mocked(changeStage).mockClear();
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('APPROVED'));
          const out = await service.decide(DECIDER, REQUEST, 'APPROVED', null);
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
              changedById: MANAGER,
              note: 'Approved: Offer accepted.',
            },
          });
          expect(out.postInterviewStatus).toBe('SELECTED');
        });

        it('approving Selected cancels the later round already booked (T-2560)', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('APPROVED'));
          await service.decide(DECIDER, REQUEST, 'APPROVED', null);
          expect(t.interview.findMany.mock.calls[0]?.[0].where).toEqual({
            submissionId: SUBMISSION,
            status: 'SCHEDULED',
            scheduledAt: { gt: expect.any(Date) },
          });
          expect(
            t.interviewChange.create.mock.calls[0]?.[0].data,
          ).toMatchObject({
            interviewId: 'round-2',
            toStatus: 'CANCELLED',
            changedById: MANAGER,
            note: `${CANCELLED_BY_SELECTION} Offer accepted.`,
          });
        });

        it('approving a drop leaves the cancelling to changeStage (T-2560)', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          vi.mocked(changeStage).mockClear();
          const drop = (status: StageRequestStatus) => ({
            ...requestRow(status, 'DROPPED'),
            toStatus: 'REJECTED' as const,
            postInterviewStatus: 'REJECTED' as const,
          });
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(drop('PENDING'))
            .mockResolvedValueOnce(drop('APPROVED'));
          await service.decide(DECIDER, REQUEST, 'APPROVED', null);
          expect(vi.mocked(changeStage).mock.calls[0]?.[1]).toMatchObject({
            to: 'DROPPED',
            status: 'REJECTED',
          });
          expect(t.interview.findMany).not.toHaveBeenCalled();
        });

        it('approving a request with no outcome leaves the submission outcome alone', async () => {
          const t = outcomeTx(null);
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(requestRow())
            .mockResolvedValueOnce(requestRow('APPROVED'));
          await service.decide(DECIDER, REQUEST, 'APPROVED', null);
          expect(t.submission.updateMany).not.toHaveBeenCalled();
          expect(t.submissionPostInterviewChange.create).not.toHaveBeenCalled();
        });

        it('rejecting leaves the submission outcome unchanged', async () => {
          const t = outcomeTx('FIRST_ROUND_DONE');
          prisma.stageChangeRequest.findFirst
            .mockResolvedValueOnce(withOutcome())
            .mockResolvedValueOnce(withOutcome('REJECTED'));
          await service.decide(DECIDER, REQUEST, 'REJECTED', 'No fit.');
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
          await service.decide(DECIDER, REQUEST, 'REJECTED', null);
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
          requestRow('PENDING', 'JOINED'),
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

      it('never lets a Recruiter decide', async () => {
        const mine = { ...as('RECRUITER'), id: ME };
        const [item] = (await service.list(mine, { page: 1, pageSize: 20 }))
          .items;
        expect(item.canDecide).toBe(false);
      });
    });
  });
});
