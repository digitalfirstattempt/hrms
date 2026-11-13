import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  stageRequestScope,
  stageRequestWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_PENDING,
  approvedMoveNote,
  canDecideStageRequest,
  NO_REQUEST,
  OUT_OF_DATE,
  stageRequestAskedMessage,
  stageRequestDecidedMessage,
  StageRequestsService,
} from './stage-requests.service.js';

vi.mock('../submissions/change-stage.js', () => ({
  assertJoiningSet: vi.fn().mockResolvedValue(undefined),
  assertRejectionReason: vi.fn().mockResolvedValue(undefined),
  changeStage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../pipeline-config/pipeline-rules.js', () => ({
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));
import { assertJoiningSet, assertRejectionReason, changeStage } from '../submissions/change-stage.js';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', name: 'Boss', role: 'BOSS' as const, reportsToId: null };
const tl = { agencyId: AGENCY, id: 'tl1', name: 'Asha', role: 'TL' as const, reportsToId: 'mgr1' };
const recruiter = { agencyId: AGENCY, id: 'rec1', name: 'Deepa', role: 'RECRUITER' as const, reportsToId: 'tl1' };

function requestRow(over: Record<string, unknown> = {}) {
  return {
    id: 'rq1',
    fromStage: 'INTERVIEW_COMPLETED',
    toStage: 'SELECTED',
    rejectionReason: null as { id: string; label: string } | null,
    status: 'PENDING',
    createdAt: new Date('2026-11-01T05:00:00Z'),
    requestedBy: { id: 'rec1', name: 'Deepa', role: 'RECRUITER', reportsToId: 'tl1' },
    submission: { id: 's1', candidate: { name: 'Meera' } },
    statusChanges: [
      { note: 'Client liked her', createdAt: new Date('2026-11-01T05:00:00Z'), changedBy: { id: 'rec1', name: 'Deepa' } },
    ] as { note: string | null; createdAt: Date; changedBy: { id: string; name: string } }[],
    ...over,
  };
}

function build() {
  const tx = {
    stageChangeRequest: {
      create: vi.fn().mockResolvedValue({ id: 'rq1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    stageRequestStatusChange: { create: vi.fn().mockResolvedValue({}) },
    submission: { findUniqueOrThrow: vi.fn().mockResolvedValue({ stage: 'INTERVIEW_COMPLETED' }) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'rec1', mutedNotificationKinds: [] }, { id: 'tl1', mutedNotificationKinds: [] }]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    stageChangeRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
    },
    submission: {
      findFirst: vi.fn().mockResolvedValue({ id: 's1', stage: 'INTERVIEW_COMPLETED', candidate: { name: 'Meera' } }),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'tl1', archivedAt: null }) },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return { svc: new StageRequestsService(prisma as unknown as PrismaService), tx, prisma };
}

const q = { page: 1, pageSize: 20 };
const dto = { submissionId: 's1', stage: 'SELECTED' as const, note: 'Client liked her' };

beforeEach(() => vi.clearAllMocks());

describe('message helpers', () => {
  it('words the ask and the decision, adding the note only when there is one', () => {
    expect(stageRequestAskedMessage('Deepa', 'Meera', 'SELECTED')).toBe('Deepa asked to move Meera to Selected.');
    expect(stageRequestDecidedMessage('Asha', 'Meera', 'SELECTED', 'APPROVED', null)).toBe('Asha approved moving Meera to Selected.');
    expect(stageRequestDecidedMessage('Asha', 'Meera', 'DROPPED', 'REJECTED', 'No')).toBe('Asha rejected moving Meera to Dropped. No');
    expect(approvedMoveNote('Deepa', null)).toBe('Approved request from Deepa');
    expect(approvedMoveNote('Deepa', 'ok')).toBe('Approved request from Deepa: ok');
  });

  it('lets the direct line or the Owner decide, nobody else', () => {
    expect(canDecideStageRequest(owner, { reportsToId: 'x' })).toBe(true);
    expect(canDecideStageRequest(tl, { reportsToId: 'tl1' })).toBe(true);
    expect(canDecideStageRequest(tl, { reportsToId: 'other' })).toBe(false);
  });
});

describe('StageRequestsService.list', () => {
  it('reads live submissions under the request scope with no filter by default', async () => {
    const { svc, prisma } = build();
    await svc.list(tl, q as never);
    const where = (prisma.stageChangeRequest.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[0]).toEqual(stageRequestScope(tl));
  });

  it('narrows by status, to-decide for a non-Owner by their direct reports, and by search', async () => {
    const { svc, prisma } = build();
    await svc.list(tl, { ...q, status: 'PENDING', toDecide: true, q: 'meera' } as never);
    const and = (prisma.stageChangeRequest.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where.AND;
    expect(and).toContainEqual({ status: 'PENDING' });
    expect(and).toContainEqual({ requestedBy: { reportsToId: 'tl1' } });
    expect(and.some((f) => 'submission' in (f as object) && Object.keys((f as { submission: object }).submission).length > 0)).toBe(true);
  });

  it('shows the Owner every pending request without a line filter', async () => {
    const { svc, prisma } = build();
    await svc.list(owner, { ...q, toDecide: true } as never);
    const and = (prisma.stageChangeRequest.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where.AND;
    expect(and).toContainEqual({ status: 'PENDING' });
    expect(JSON.stringify(and)).not.toContain('reportsToId');
  });

  it('flags what the caller may do: a pending request can be decided by the line and cancelled by its author', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findMany.mockResolvedValue([
      requestRow(),
      requestRow({
        id: 'rq2',
        status: 'APPROVED',
        statusChanges: [
          { note: null, createdAt: new Date('2026-11-01T05:00:00Z'), changedBy: { id: 'rec1', name: 'Deepa' } },
          { note: 'Fine', createdAt: new Date('2026-11-02T05:00:00Z'), changedBy: { id: 'tl1', name: 'Asha' } },
        ],
      }),
    ]);
    const asTl = await svc.list(tl, q as never);
    expect(asTl.items[0]).toMatchObject({ canDecide: true, canCancel: false, decidedBy: null, decidedAt: null, note: 'Client liked her' });
    expect(asTl.items[1]).toMatchObject({
      canDecide: false,
      decidedBy: { id: 'tl1', name: 'Asha' },
      decidedAt: '2026-11-02T05:00:00.000Z',
      decisionNote: 'Fine',
      note: null,
    });
    const asRec = await svc.list(recruiter, q as never);
    expect(asRec.items[0]).toMatchObject({ canDecide: false, canCancel: true });
  });

  it('shows a request with no audit rows with no note', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findMany.mockResolvedValue([requestRow({ statusChanges: [], status: 'CANCELLED' })]);
    const page = await svc.list(owner, q as never);
    expect(page.items[0]).toMatchObject({ note: null, decidedBy: null, decisionNote: null });
  });
});

describe('StageRequestsService.create', () => {
  function created(prisma: ReturnType<typeof build>['prisma']) {
    prisma.stageChangeRequest.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(requestRow());
  }

  it('answers 404 for a submission that is not the caller own, reading it in the write scope', async () => {
    const { svc, prisma } = build();
    prisma.submission.findFirst.mockResolvedValue(null);
    await expect(svc.create(recruiter, dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.submission.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 's1' }, submissionWriteScope(recruiter), expect.anything()] },
      }),
    );
  });

  it('refuses a move to the stage the candidate is already at', async () => {
    const { svc, prisma } = build();
    prisma.submission.findFirst.mockResolvedValue({ id: 's1', stage: 'SELECTED', candidate: { name: 'Meera' } });
    await expect(svc.create(recruiter, dto)).rejects.toThrow('already at Selected');
  });

  it('runs the joining, pipeline-rule and rejection-reason checks before asking', async () => {
    const { svc, prisma } = build();
    created(prisma);
    await svc.create(recruiter, { ...dto, rejectionReasonId: 'rr1' });
    expect(assertJoiningSet).toHaveBeenCalledWith(prisma, 's1', 'SELECTED');
    expect(assertMoveAllowed).toHaveBeenCalledWith(prisma, { submissionId: 's1', from: 'INTERVIEW_COMPLETED', to: 'SELECTED', note: 'Client liked her' });
    expect(assertRejectionReason).toHaveBeenCalledWith(prisma, AGENCY, 'SELECTED', 'rr1');
  });

  it('refuses a second request while one is pending', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue({ id: 'old' });
    await expect(svc.create(recruiter, dto)).rejects.toThrow(ALREADY_PENDING);
  });

  it('writes the request with its first audit row and tells an active line manager', async () => {
    const { svc, prisma, tx } = build();
    created(prisma);
    await svc.create(recruiter, dto);
    expect(tx.stageChangeRequest.create).toHaveBeenCalledWith({
      data: {
        submissionId: 's1',
        requestedById: 'rec1',
        fromStage: 'INTERVIEW_COMPLETED',
        toStage: 'SELECTED',
        rejectionReasonId: null,
        statusChanges: { create: { fromStatus: null, toStatus: 'PENDING', changedById: 'rec1', note: 'Client liked her' } },
      },
      select: { id: true },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ userId: 'tl1', kind: 'STAGE_CHANGE_ASKED', message: 'Deepa asked to move Meera to Selected.' }],
      }),
    );
  });

  it('tells nobody when the caller has no line manager or the manager is archived, and stores a null note', async () => {
    const none = build();
    created(none.prisma);
    await none.svc.create({ ...recruiter, reportsToId: null }, { submissionId: 's1', stage: 'SELECTED' });
    expect(none.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(none.tx.notification.createMany).not.toHaveBeenCalled();
    expect(none.tx.stageChangeRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ statusChanges: { create: expect.objectContaining({ note: null }) } }) }),
    );
    const gone = build();
    created(gone.prisma);
    gone.prisma.user.findUnique.mockResolvedValue({ id: 'tl1', archivedAt: new Date() });
    await gone.svc.create(recruiter, dto);
    expect(gone.tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('turns a lost race on the one-pending-request index into the same 409 and rethrows other errors', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(null);
    tx.stageChangeRequest.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    await expect(svc.create(recruiter, dto)).rejects.toThrow(ALREADY_PENDING);
    tx.stageChangeRequest.create.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.create(recruiter, dto)).rejects.toThrow('boom');
  });
});

describe('StageRequestsService.decide', () => {
  it('answers 404 outside the write scope', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(null);
    await expect(svc.decide(tl, 'rq1', 'APPROVED', null)).rejects.toThrow(NO_REQUEST);
    expect(prisma.stageChangeRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'rq1' }, stageRequestWriteScope(tl), expect.anything()] } }),
    );
  });

  it('refuses someone who is not the direct line with 403', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow({ requestedBy: { id: 'rec1', name: 'Deepa', role: 'RECRUITER', reportsToId: 'other' } }));
    await expect(svc.decide(tl, 'rq1', 'APPROVED', null)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['OUT_OF_DATE', OUT_OF_DATE],
    ['APPROVED', 'This request is already approved.'],
    ['CANCELLED', 'This request is already cancelled.'],
  ])('refuses a %s request with 409', async (status, message) => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow({ status }));
    await expect(svc.decide(tl, 'rq1', 'APPROVED', null)).rejects.toThrow(message);
  });

  it('answers 409 when someone decided at the same moment, writing nothing', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
    tx.stageChangeRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.decide(tl, 'rq1', 'REJECTED', 'No')).rejects.toThrow('Someone else just decided');
    expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
  });

  it('approves: moves the stage through the shared code with the requester in the note, and tells the requester', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow({ rejectionReason: { id: 'rr1', label: 'Salary' } }));
    await svc.decide(tl, 'rq1', 'APPROVED', 'Go ahead');
    expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'rq1', status: 'PENDING' }, data: { status: 'APPROVED' } });
    expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
      data: { requestId: 'rq1', fromStatus: 'PENDING', toStatus: 'APPROVED', changedById: 'tl1', note: 'Go ahead' },
    });
    expect(changeStage).toHaveBeenCalledWith(tx, {
      submissionId: 's1',
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
      changedById: 'tl1',
      rejectionReasonId: 'rr1',
      note: 'Approved request from Deepa: Client liked her',
    });
    expect(assertMoveAllowed).toHaveBeenCalledWith(tx, expect.objectContaining({ from: 'INTERVIEW_COMPLETED', to: 'SELECTED', note: 'Client liked her' }));
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ userId: 'rec1', kind: 'STAGE_CHANGE_DECIDED', message: 'Asha approved moving Meera to Selected. Go ahead' }],
      }),
    );
  });

  it('refuses an approval when the candidate is no longer at the stage the request asked from', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
    tx.submission.findUniqueOrThrow.mockResolvedValue({ stage: 'SCREENING' });
    await expect(svc.decide(tl, 'rq1', 'APPROVED', null)).rejects.toThrow('no longer at Interview completed');
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('approves a request with no first note and no rejection reason using empty fallbacks', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow({ statusChanges: [] }));
    await svc.decide(owner, 'rq1', 'APPROVED', null);
    expect(changeStage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ rejectionReasonId: null, note: 'Approved request from Deepa' }));
    expect(assertMoveAllowed).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ note: null }));
  });

  it('rejects: moves nothing and tells the requester why', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
    await svc.decide(tl, 'rq1', 'REJECTED', 'Not yet');
    expect(changeStage).not.toHaveBeenCalled();
    expect(tx.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ message: 'Asha rejected moving Meera to Selected. Not yet' })] }),
    );
  });
});

describe('StageRequestsService.cancel', () => {
  it("refuses cancelling someone else's request with 403, even for the Owner", async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
    await expect(svc.cancel(owner, 'rq1', null)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('cancels the own pending request with the note and writes no stage move or notice', async () => {
    const { svc, prisma, tx } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow());
    await svc.cancel(recruiter, 'rq1', 'Changed my mind');
    expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'rq1', status: 'PENDING' }, data: { status: 'CANCELLED' } });
    expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
      data: { requestId: 'rq1', fromStatus: 'PENDING', toStatus: 'CANCELLED', changedById: 'rec1', note: 'Changed my mind' },
    });
    expect(changeStage).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('refuses cancelling a request that is already decided', async () => {
    const { svc, prisma } = build();
    prisma.stageChangeRequest.findFirst.mockResolvedValue(requestRow({ status: 'REJECTED' }));
    await expect(svc.cancel(recruiter, 'rq1', null)).rejects.toBeInstanceOf(ConflictException);
  });
});
