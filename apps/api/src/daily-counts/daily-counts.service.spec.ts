import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DailyCountsService } from './daily-counts.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const ANN = '00000000-0000-4000-8000-000000000002';
const ROW = '00000000-0000-4000-8000-000000000003';

describe('DailyCountsService', () => {
  // 5 Nov 2026, 10:00 India.
  const NOW = new Date('2026-11-05T04:30:00Z');
  const recruiter = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'RECRUITER' as const,
    reportsToId: null,
  };
  const owner = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ANN,
    role: 'BOSS' as const,
    reportsToId: null,
  };
  const counts = { calls: 40, lineups: 5, interviews: 2, selections: 1 };

  let tx: {
    dailyCount: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    dailyCountChange: { create: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: DailyCountsService;

  beforeEach(() => {
    tx = {
      dailyCount: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({
          id: ROW,
          day: new Date('2026-11-04T00:00:00Z'),
          ...counts,
        }),
      },
      dailyCountChange: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: ME, name: 'Deepa' }) },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    service = new DailyCountsService(prisma as unknown as PrismaService);
  });

  it("saves the caller's own day and audits the first save", async () => {
    const res = await service.saveMine(
      recruiter,
      { day: '2026-11-04', ...counts },
      NOW,
    );
    expect(res).toEqual({ day: '2026-11-04', ...counts });
    expect(tx.dailyCount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: ME, enteredById: ME }),
      }),
    );
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dailyCountId: ROW,
        fromValue: undefined,
        toValue: counts,
        reason: null,
        changedById: ME,
      }),
    });
  });

  it('writes no audit row when a save changes nothing', async () => {
    tx.dailyCount.findUnique.mockResolvedValue(counts);
    await service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW);
    expect(tx.dailyCountChange.create).not.toHaveBeenCalled();
  });

  it('records the old values when a save changes a day', async () => {
    const before = { ...counts, calls: 10 };
    tx.dailyCount.findUnique.mockResolvedValue(before);
    await service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW);
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromValue: before, toValue: counts }),
    });
  });

  it('allows the last grace day and refuses a locked month with 409', async () => {
    const lastGraceDay = new Date('2026-11-03T12:00:00Z'); // 3 Nov, 17:30 India
    await expect(
      service.saveMine(
        recruiter,
        { day: '2026-10-31', ...counts },
        lastGraceDay,
      ),
    ).resolves.toBeDefined();
    await expect(
      service.saveMine(recruiter, { day: '2026-10-31', ...counts }, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.dailyCount.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a future day and a day that does not exist', async () => {
    await expect(
      service.saveMine(recruiter, { day: '2026-11-06', ...counts }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.saveMine(recruiter, { day: '2026-02-31', ...counts }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets the Owner correct a locked month, keeping the reason', async () => {
    await service.correct(
      owner,
      { userId: ME, day: '2026-09-10', ...counts, reason: 'Forgot to log' },
      NOW,
    );
    expect(tx.dailyCount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: ME, enteredById: ANN }),
      }),
    );
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reason: 'Forgot to log',
        changedById: ANN,
      }),
    });
  });

  it("answers 404 for a person outside the caller's scope", async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.ofPerson(owner, ME, {}, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.correct(
        owner,
        { userId: ME, day: '2026-11-01', ...counts, reason: 'x' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
