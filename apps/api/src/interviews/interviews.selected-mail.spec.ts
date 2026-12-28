import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { InterviewsService } from './interviews.service.js';
import type { UpdateInterviewDto } from './dto/update-interview.dto.js';

vi.mock('../submissions/activity-notices.js', () => ({
  notifyInterviewScheduled: vi.fn(),
  notifyInterviewResult: vi.fn(),
}));

// The pipeline checks and the move itself have their own specs; here only whether the Selected email follows.
vi.mock('../pipeline-config/pipeline-rules.js', () => ({
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../submissions/change-stage.js', () => ({
  assertOutcomeDecider: vi.fn().mockResolvedValue(undefined),
  changeStage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../stage-requests/raise-stage-request.js', () => ({
  raiseStageRequest: vi.fn().mockResolvedValue(undefined),
}));

const ME = '11111111-1111-4111-8111-111111111111';
const INTERVIEW = '22222222-2222-4222-8222-222222222222';
const SUBMISSION = '33333333-3333-4333-8333-333333333333';
const T0 = new Date('2026-10-20T05:00:00.000Z');

const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: role === 'MANAGER' ? ME : 'staff',
  role,
  name: 'Deepa',
  reportsToId: null,
});

/** The job's client, run by ME: a Manager decides Selected there (T-2516). */
const requirement = {
  id: 'r',
  code: 1,
  title: 'Cook',
  client: {
    id: 'c',
    name: 'Deepa Foods',
    managerId: ME,
    manager: { id: ME, name: 'Deepa', archivedAt: null },
    onboardingOwner: null,
    agency: { onboardingOwner: null },
  },
};

function setup(
  submission: { stage: string; status: string | null },
  sendError?: Error,
) {
  const row = {
    id: INTERVIEW,
    round: 1,
    scheduledAt: T0,
    timeSet: true,
    status: 'SCHEDULED',
    location: null,
    mode: null,
    interviewerName: null,
    notes: null,
    result: null,
    changes: [],
    submission: {
      id: SUBMISSION,
      requirement,
      joining: null,
      _count: { stageChanges: 0 },
    },
    createdBy: { id: ME, name: 'Deepa' },
    createdAt: T0,
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    submission: {
      // The stage read, and the post-interview outcome the result sets (T-2469): none yet.
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        stage: submission.stage,
        postInterviewStatus: null,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    submissionPostInterviewChange: { create: vi.fn().mockResolvedValue({}) },
    interview: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      // The rounds still to come a Selected result cancels (T-2560): none.
      findMany: vi.fn().mockResolvedValue([]),
    },
    interviewChange: { create: vi.fn().mockResolvedValue({}) },
    stageChangeRequest: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    interview: { findFirst: vi.fn().mockResolvedValue(row) },
    interviewChange: { findMany: vi.fn().mockResolvedValue([]), fields: {} },
    submissionPostInterviewChange: { findMany: vi.fn().mockResolvedValue([]) },
    submission: {
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...submission,
        candidate: { name: 'Deepa' },
        stageRequests: [],
        _count: { stageChanges: 0 },
        joining: null,
        requirement,
      }),
    },
    $transaction: vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
  };
  const send = vi
    .fn()
    .mockImplementation(() =>
      sendError ? Promise.reject(sendError) : Promise.resolve(),
    );
  const svc = new InterviewsService(
    prisma as unknown as PrismaService,
    { get: vi.fn().mockResolvedValue(true) } as unknown as AppSettingsService,
    { send } as unknown as SelectedConfirmationService,
  );
  return { svc, send };
}

const dto = (result: UpdateInterviewDto['result'], note?: string) =>
  ({ result, note }) as UpdateInterviewDto;

describe('InterviewsService.update: Selected email (T-2364)', () => {
  it("emails once when a Manager's Selected result moves the candidate to Selected", async () => {
    const { svc, send } = setup({ stage: 'INTERVIEW_COMPLETED', status: null });
    await svc.update(caller('MANAGER'), INTERVIEW, dto('SELECTED'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(SUBMISSION);
  });

  it.each<Role>(['RECRUITER', 'TL'])(
    "does not email on a %s's Selected result: it raises a request, mailed on approval",
    async (role) => {
      const { svc, send } = setup({
        stage: 'INTERVIEW_COMPLETED',
        status: null,
      });
      await svc.update(caller(role), INTERVIEW, dto('SELECTED'));
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('does not email when the candidate is already at Selected (no move)', async () => {
    const { svc, send } = setup({ stage: 'SELECTED', status: null });
    await svc.update(caller('MANAGER'), INTERVIEW, dto('SELECTED'));
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['REJECTED', 'NOT_INTERESTED', 'HOLD'] as const)(
    'does not email on a %s result',
    async (result) => {
      const { svc, send } = setup({
        stage: 'INTERVIEW_COMPLETED',
        status: null,
      });
      await svc.update(caller('MANAGER'), INTERVIEW, dto(result, 'Deepa'));
      expect(send).not.toHaveBeenCalled();
    },
  );
});
