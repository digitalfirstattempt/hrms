import type { Stage } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';
import { changeStage } from './change-stage.js';

vi.mock('./stage-move.js', () => ({ moveStage: vi.fn() }));
vi.mock('../vendor-payouts/payout-sync.js', () => ({
  syncVendorPayout: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', () => ({
  lapseIncentives: vi.fn(),
}));
vi.mock('../invoices/rate-snapshot.js', () => ({ snapshotRate: vi.fn() }));
vi.mock('./joined-notice.js', () => ({ notifyJoined: vi.fn() }));
vi.mock('../requirements/filled-rule.js', () => ({
  applyFilledRule: vi.fn(),
}));
vi.mock('../replacement-cases/drop-after-joining.js', () => ({
  onDropAfterJoining: vi.fn().mockResolvedValue(null),
}));

const tx = {
  submission: {
    findUniqueOrThrow: vi.fn().mockResolvedValue({ requirementId: 'r1' }),
  },
} as unknown as Prisma.TransactionClient;

const move = (from: Stage, to: Stage) =>
  changeStage(tx, { submissionId: 's1', from, to, changedById: 'mover' });

beforeEach(() => vi.mocked(onDropAfterJoining).mockClear());

describe('changeStage: drop after joining (T-2365)', () => {
  it('calls the drop hook on Joined to Dropped, in the move transaction, by the mover', async () => {
    await move('JOINED', 'DROPPED');
    expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
    expect(onDropAfterJoining).toHaveBeenCalledWith(tx, {
      submissionId: 's1',
      changedById: 'mover',
      trigger: 'MOVE',
      now: expect.any(Date),
    });
  });

  it.each([
    ['SELECTED', 'DROPPED'],
    ['INTERVIEW_SCHEDULED', 'DROPPED'],
    ['DROPPED', 'JOINED'],
    ['JOINED', 'SELECTED'],
    ['DROPPED', 'DROPPED'],
  ] as const)('does not call it on %s to %s', async (from, to) => {
    await move(from, to);
    expect(onDropAfterJoining).not.toHaveBeenCalled();
  });
});
