import { describe, expect, it, vi } from 'vitest';
import { createNotifications } from '../common/create-notifications.js';
import { raiseStageRequest } from './raise-stage-request.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(1),
}));

const SUBMISSION = '00000000-0000-4000-8000-0000000000a1';
const REQUEST = '00000000-0000-4000-8000-0000000000a2';
const MANAGER = '00000000-0000-4000-8000-0000000000b1';
const RECRUITER = '00000000-0000-4000-8000-0000000000b2';

describe('raiseStageRequest tells someone who can decide (T-2516, D-22516a)', () => {
  const OWNER_ID = '00000000-0000-4000-8000-0000000000b0';
  const AGENCY_ID = '00000000-0000-4000-8000-000000000001';
  const raise = async (named: { id: string }[]) => {
    const findUsers = vi
      .fn()
      .mockImplementation(({ where }: { where: { role?: string } }) =>
        Promise.resolve(where.role === 'BOSS' ? [{ id: OWNER_ID }] : named),
      );
    vi.mocked(createNotifications).mockClear();
    await raiseStageRequest(
      {
        stageChangeRequest: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: REQUEST }),
        },
        pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findMany: findUsers },
        submission: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            requirement: {
              client: {
                managerId: MANAGER,
                onboardingOwner: null,
                agency: { onboardingOwner: null },
              },
            },
            _count: { stageChanges: 0 },
            joining: null,
          }),
        },
      } as never,
      {
        submissionId: SUBMISSION,
        candidateName: 'Deepa',
        requester: { id: RECRUITER, name: 'Deepa', agencyId: AGENCY_ID },
        from: 'INTERVIEW_COMPLETED',
        to: 'SELECTED',
      },
    );
    const told = vi
      .mocked(createNotifications)
      .mock.calls.flatMap(([, rows]) => rows.map((row) => row.userId));
    return { findUsers, told };
  };

  it('tells the active client’s Manager only', async () => {
    const { findUsers, told } = await raise([{ id: MANAGER }]);
    expect(told).toEqual([MANAGER]);
    expect(findUsers).toHaveBeenCalledTimes(1);
  });

  it('tells the agency’s active Owner when the client’s Manager is archived', async () => {
    const { findUsers, told } = await raise([]);
    expect(told).toEqual([OWNER_ID]);
    expect(findUsers).toHaveBeenLastCalledWith({
      where: {
        agencyId: AGENCY_ID,
        archivedAt: null,
        role: 'BOSS',
        id: { not: RECRUITER },
      },
      select: { id: true },
    });
  });
});
