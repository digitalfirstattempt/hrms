import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateRewardDto } from './dto/create-reward.dto.js';
import type {
  LeaderboardQuery,
  ListRewardsQuery,
  MyPerformanceQuery,
} from './dto/performance.query.js';
import type { SetTargetDto } from './dto/set-target.dto.js';
import { PerformanceController } from './performance.controller.js';
import type { PerformanceService } from './performance.service.js';
import type { RewardsService } from './rewards.service.js';

const manager: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: null,
};

const recruiterId = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';
const rewardId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('PerformanceController', () => {
  let performance: Record<string, ReturnType<typeof vi.fn>>;
  let rewards: Record<string, ReturnType<typeof vi.fn>>;
  let controller: PerformanceController;

  beforeEach(() => {
    performance = {
      leaderboard: vi.fn().mockResolvedValue({ items: [] }),
      mine: vi.fn().mockResolvedValue({ month: '2026-10' }),
      setTarget: vi.fn().mockResolvedValue({ id: 'target-1' }),
    };
    rewards = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      recipients: vi.fn().mockResolvedValue({ items: [] }),
      grant: vi.fn().mockResolvedValue({ id: rewardId }),
      withdraw: vi.fn().mockResolvedValue({ id: rewardId, withdrawnAt: 'now' }),
    };
    controller = new PerformanceController(
      performance as unknown as PerformanceService,
      rewards as unknown as RewardsService,
    );
  });

  it('leaderboard passes the session user and query to the performance service and returns its page', async () => {
    const query = { month: '2026-10' } as LeaderboardQuery;
    const page = await controller.leaderboard(manager, query);
    expect(performance.leaderboard).toHaveBeenCalledWith(manager, query);
    expect(page).toEqual({ items: [] });
  });

  it('leaderboard propagates a service error', async () => {
    performance.leaderboard.mockRejectedValue(new Error('forbidden'));
    await expect(
      controller.leaderboard(manager, {} as LeaderboardQuery),
    ).rejects.toThrow('forbidden');
  });

  it('mine passes the session user and month query to the service', async () => {
    const query = { month: '2026-10' } as MyPerformanceQuery;
    const result = await controller.mine(manager, query);
    expect(performance.mine).toHaveBeenCalledWith(manager, query);
    expect(result).toEqual({ month: '2026-10' });
  });

  it('setTarget passes the session user and body unchanged to the service', async () => {
    const body = {
      recruiterId,
      month: '2026-10',
      target: 5,
    } as unknown as SetTargetDto;
    const result = await controller.setTarget(manager, body);
    expect(performance.setTarget).toHaveBeenCalledWith(manager, body);
    expect(result).toEqual({ id: 'target-1' });
  });

  it('setTarget propagates a not-found error for a recruiter out of scope', async () => {
    performance.setTarget.mockRejectedValue(new Error('not found'));
    await expect(
      controller.setTarget(manager, {} as unknown as SetTargetDto),
    ).rejects.toThrow('not found');
  });

  it('listRewards uses the rewards service, not the performance service', async () => {
    const query = { month: '2026-10' } as ListRewardsQuery;
    const result = await controller.listRewards(manager, query);
    expect(rewards.list).toHaveBeenCalledWith(manager, query);
    expect(performance.leaderboard).not.toHaveBeenCalled();
    expect(result).toEqual({ items: [] });
  });

  it('recipients passes the session user and pagination query to the rewards service', async () => {
    const query = { page: 2, pageSize: 10 } as PaginationQuery;
    const result = await controller.recipients(manager, query);
    expect(rewards.recipients).toHaveBeenCalledWith(manager, query);
    expect(result).toEqual({ items: [] });
  });

  it('grant passes the session user and body to the rewards service', async () => {
    const body = {
      recipientId: recruiterId,
      month: '2026-10',
      amount: 500,
    } as unknown as CreateRewardDto;
    const result = await controller.grant(manager, body);
    expect(rewards.grant).toHaveBeenCalledWith(manager, body);
    expect(result).toEqual({ id: rewardId });
  });

  it('withdraw passes the session user and the parsed id to the rewards service', async () => {
    const result = await controller.withdraw(manager, rewardId);
    expect(rewards.withdraw).toHaveBeenCalledWith(manager, rewardId);
    expect(result).toEqual({ id: rewardId, withdrawnAt: 'now' });
  });

  it('withdraw propagates a conflict when already withdrawn', async () => {
    rewards.withdraw.mockRejectedValue(new Error('already withdrawn'));
    await expect(controller.withdraw(manager, rewardId)).rejects.toThrow(
      'already withdrawn',
    );
  });
});
