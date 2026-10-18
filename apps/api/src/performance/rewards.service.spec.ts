import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RewardsService, rewardGivenMessage } from './rewards.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const ANN = '00000000-0000-4000-8000-000000000002';
const REWARD = '00000000-0000-4000-8000-000000000003';

describe('rewardGivenMessage', () => {
  it('names the giver, the month in words and the title', () => {
    expect(rewardGivenMessage('Deepa', 'Top recruiter', '2026-09')).toBe(
      'Deepa gave you a reward for September 2026: Top recruiter',
    );
  });
});

describe('RewardsService.grant', () => {
  const NOW = new Date('2026-10-09T04:30:00Z');
  const manager = {
    id: ME,
    name: 'Deepa',
    role: 'MANAGER' as const,
    reportsToId: null,
  };
  const body = { recipientId: ANN, month: '2026-10', title: 'Top recruiter' };

  let tx: {
    performanceReward: { create: ReturnType<typeof vi.fn> };
    notification: { create: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: RewardsService;

  beforeEach(() => {
    tx = {
      performanceReward: {
        create: vi.fn().mockResolvedValue({
          id: REWARD,
          month: new Date('2026-10-01T00:00:00Z'),
          title: 'Top recruiter',
          note: null,
          recipient: { id: ANN, name: 'Deepa', role: 'RECRUITER' },
          grantedBy: { id: ME, name: 'Deepa' },
          createdAt: NOW,
        }),
      },
      notification: { create: vi.fn() },
    };
    prisma = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: ANN }) },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    service = new RewardsService(prisma as unknown as PrismaService);
  });

  it('notifies the recipient in the same transaction as the reward (T-430)', async () => {
    const res = await service.grant(manager, body, NOW);
    expect(res).toMatchObject({ id: REWARD, month: '2026-10' });
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: {
        userId: ANN,
        kind: 'REWARD_GIVEN',
        month: '2026-10',
        message: 'Deepa gave you a reward for October 2026: Top recruiter',
      },
    });
  });

  it('writes nothing when the recipient is not in scope', async () => {
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.grant(manager, body, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
