import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role, Stage, StageRequestStatus } from '@fa/shared';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_PENDING,
  approvedMoveNote,
  canDecideStageRequest,
  stageRequestAskedMessage,
  stageRequestDecidedMessage,
  StageRequestsService,
} from './stage-requests.service.js';

// Only the database read is stubbed; the real rules run in pipeline-config/pipeline-rules.spec.ts and the e2e specs (T-836).
// These specs check that the service calls it with the right move and stops when it refuses.
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../pipeline-config/pipeline-rules.js')
  >()),
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const RECRUITER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const REQUEST = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const WHEN = new Date('2026-11-01T08:30:00Z');
const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  name: 'Deepa',
  role,
  reportsToId: null,
});

describe('canDecideStageRequest', () => {
  it('lets the Owner decide for anyone', () => {
    expect(canDecideStageRequest(as('BOSS'), { reportsToId: RECRUITER })).toBe(
      true,
    );
  });

  it.each<Role>(['MANAGER', 'TL'])(
    'lets a %s decide only for their direct report',
    (role) => {
      expect(canDecideStageRequest(as(role), { reportsToId: ME })).toBe(true);
      expect(canDecideStageRequest(as(role), { reportsToId: RECRUITER })).toBe(
        false,
      );
      expect(canDecideStageRequest(as(role), { reportsToId: null })).toBe(
        false,
      );
    },
  );
});

describe('stage request sentences', () => {
  it('says who asked and for what', () => {
    expect(stageRequestAskedMessage('Deepa', 'Ravi', 'SELECTED')).toBe(
      'Deepa asked to move Ravi to Selected.',
    );
  });

  it('says the decision and adds the reason when there is one', () => {
    expect(
      stageRequestDecidedMessage('Deepa', 'Ravi', 'DROPPED', 'APPROVED', null),
    ).toBe('Deepa approved moving Ravi to Dropped.');
    expect(
      stageRequestDecidedMessage(
        'Deepa',
        'Ravi',
        'JOINED',
        'REJECTED',
        'No joining date yet.',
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
  ) => ({
    id: REQUEST,
    fromStage: 'SCREENING' as Stage,
    toStage: 'SELECTED' as Stage,
    status,
    createdAt: WHEN,
    requestedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: RECRUITER,
      name: 'Deepa',
      role: 'RECRUITER' as Role,
      reportsToId,
    },
    submission: {
      id: SUBMISSION,
      stage: 'SCREENING' as Stage,
      candidate: { id: ME, code: 1, name: 'Ravi', currentCompany: null },
      requirement: {
        id: ME,
        code: 1,
        title: 'Telecaller',
        client: { id: ME, name: 'Deepa Textiles' },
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
    stageChangeRequest: { updateMany: ReturnType<typeof vi.fn> };
    stageRequestStatusChange: { create: ReturnType<typeof vi.fn> };
    submission: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  };
  let prisma: {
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
      stageChangeRequest: { updateMany: fn().mockResolvedValue({ count: 1 }) },
      stageRequestStatusChange: { create: fn() },
      submission: {
        findUniqueOrThrow: fn().mockResolvedValue({ stage: 'SCREENING' }),
      },
    };
    prisma = {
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
    it('limits "to decide" to pending requests of the caller’s direct reports', async () => {
      await service.list(as('TL'), { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ status: 'PENDING' });
      expect(where.AND).toContainEqual({ requestedBy: { reportsToId: ME } });
    });

    it('does not narrow "to decide" by person for the Owner', async () => {
      await service.list(as('BOSS'), { page: 1, pageSize: 20, toDecide: true });
      const where = prisma.stageChangeRequest.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ status: 'PENDING' });
      expect(where.AND).not.toContainEqual({
        requestedBy: { reportsToId: ME },
      });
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
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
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
  });
});
