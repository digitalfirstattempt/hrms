import { limitNoticeMessage, type Role } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  limitNoticeKey,
  PlanLimitNoticesService,
} from './plan-limit-notices.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-12-06T08:00:00.000Z');
const as = (role: Role, id = OWNER) => ({ id, role, agencyId: AGENCY });

type Limits = {
  seats: number | null;
  branches: number | null;
  storageBytes: number | null;
  aiCalls: number | null;
  apiCalls: number | null;
};
type Usage = {
  seats: number;
  branches: number;
  storageBytes: number;
  aiCalls: number;
  apiCalls: number;
};

const NO_CAP: Limits = {
  seats: null,
  branches: null,
  storageBytes: null,
  aiCalls: null,
  apiCalls: null,
};
const NO_USE: Usage = {
  seats: 0,
  branches: 0,
  storageBytes: 0,
  aiCalls: 0,
  apiCalls: 0,
};

function setup(limits: Partial<Limits> = {}, usage: Partial<Usage> = {}) {
  const limitsService = {
    snapshot: vi.fn().mockResolvedValue({
      planCode: 'GROWTH',
      limits: { ...NO_CAP, ...limits },
      usage: { ...NO_USE, ...usage },
    }),
  };
  const prisma = {} as unknown as PrismaService;
  const service = new PlanLimitNoticesService(
    limitsService as unknown as LimitsService,
    prisma,
  );
  return { service, limitsService, prisma };
}

const rowsOf = () => vi.mocked(createNotifications).mock.calls.at(-1)?.[1];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('limitNoticeKey', () => {
  it('is limit:<kind>:<level>:<month>', () => {
    expect(limitNoticeKey('SEATS', 80, '2026-12')).toBe(
      'limit:SEATS:80:2026-12',
    );
  });
});

describe('PlanLimitNoticesService.raiseFor', () => {
  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'does nothing for a %s: only the Owner is told',
    async (role) => {
      const { service, limitsService } = setup({ seats: 1 }, { seats: 1 });
      await service.raiseFor(as(role), NOW);
      expect(limitsService.snapshot).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it('reads the limits of the caller own agency at the given time', async () => {
    const { service, limitsService } = setup();
    await service.raiseFor(as('BOSS'), NOW);
    expect(limitsService.snapshot).toHaveBeenCalledWith(AGENCY, NOW);
  });

  it('writes nothing for a plan with no caps and for use under four fifths', async () => {
    const none = setup();
    await none.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toEqual([]);
    vi.clearAllMocks();
    const low = setup({ seats: 10 }, { seats: 7 });
    await low.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toEqual([]);
  });

  it('tells level 80 from exactly four fifths of the cap', async () => {
    const { service } = setup({ seats: 10 }, { seats: 8 });
    await service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toEqual([
      {
        userId: OWNER,
        kind: 'PLAN_LIMIT_NOTICE',
        documentKey: 'limit:SEATS:80:2026-12',
        message: limitNoticeMessage('SEATS', 80, 8, 10),
      },
    ]);
  });

  it('tells level 100 at the cap and past it, not level 80 as well', async () => {
    const at = setup({ branches: 3 }, { branches: 3 });
    await at.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toEqual([
      expect.objectContaining({
        documentKey: 'limit:BRANCHES:100:2026-12',
        message: limitNoticeMessage('BRANCHES', 100, 3, 3),
      }),
    ]);
    vi.clearAllMocks();
    const past = setup({ branches: 3 }, { branches: 5 });
    await past.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toHaveLength(1);
    expect(rowsOf()?.[0].documentKey).toBe('limit:BRANCHES:100:2026-12');
  });

  it('handles a zero cap as reached', async () => {
    const { service } = setup({ aiCalls: 0 }, { aiCalls: 0 });
    await service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()?.[0].documentKey).toBe('limit:AI_CALLS:100:2026-12');
  });

  it('maps every kind to its own cap and its own use', async () => {
    const { service } = setup(
      {
        seats: 10,
        branches: 10,
        storageBytes: 100 * 1024 * 1024,
        aiCalls: 10,
        apiCalls: 10,
      },
      {
        seats: 10,
        branches: 9,
        storageBytes: 90 * 1024 * 1024,
        aiCalls: 8,
        apiCalls: 1,
      },
    );
    await service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()?.map((r) => r.documentKey)).toEqual([
      'limit:SEATS:100:2026-12',
      'limit:BRANCHES:80:2026-12',
      'limit:STORAGE_BYTES:80:2026-12',
      'limit:AI_CALLS:80:2026-12',
    ]);
    expect(rowsOf()?.[2].message).toBe(
      limitNoticeMessage(
        'STORAGE_BYTES',
        80,
        90 * 1024 * 1024,
        100 * 1024 * 1024,
      ),
    );
  });

  it('keys the notice by the UTC month of the check, like the usage period', async () => {
    const { service } = setup({ seats: 1 }, { seats: 1 });
    await service.raiseFor(as('BOSS'), new Date('2026-12-31T20:00:00.000Z'));
    expect(rowsOf()?.[0].documentKey).toBe('limit:SEATS:100:2026-12');
    vi.clearAllMocks();
    await new PlanLimitNoticesService(
      {
        snapshot: vi.fn().mockResolvedValue({
          limits: { ...NO_CAP, seats: 1 },
          usage: { ...NO_USE, seats: 1 },
        }),
      } as unknown as LimitsService,
      {} as PrismaService,
    ).raiseFor(as('BOSS'), new Date('2027-01-01T00:00:00.000Z'));
    expect(rowsOf()?.[0].documentKey).toBe('limit:SEATS:100:2027-01');
  });

  it('writes with skipDuplicates so a repeat check adds nothing', async () => {
    const { service, prisma } = setup({ seats: 1 }, { seats: 1 });
    await service.raiseFor(as('BOSS'), NOW);
    expect(createNotifications).toHaveBeenCalledWith(
      prisma,
      expect.any(Array),
      { skipDuplicates: true },
    );
  });

  it('skips a kind with no cap while the other kinds are told', async () => {
    const { service } = setup(
      { seats: null, branches: 3 },
      { seats: 500, branches: 3 },
    );
    await service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()?.map((r) => r.documentKey)).toEqual([
      'limit:BRANCHES:100:2026-12',
    ]);
  });

  it('tells nothing at 79 of 100 and level 80 at exactly 80 of 100', async () => {
    const under = setup({ seats: 100 }, { seats: 79 });
    await under.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()).toEqual([]);
    vi.clearAllMocks();
    const at = setup({ seats: 100 }, { seats: 80 });
    await at.service.raiseFor(as('BOSS'), NOW);
    expect(rowsOf()?.map((r) => r.documentKey)).toEqual([
      'limit:SEATS:80:2026-12',
    ]);
  });

  it('lets a failed snapshot reach the caller and checks again on the next call', async () => {
    const { service, limitsService } = setup({ seats: 1 }, { seats: 1 });
    limitsService.snapshot.mockRejectedValueOnce(new Error('db down'));
    await expect(service.raiseFor(as('BOSS'), NOW)).rejects.toThrow('db down');
    expect(createNotifications).not.toHaveBeenCalled();
    // One second later: the failed check must not hold the Owner off for the whole minute.
    await service.raiseFor(as('BOSS'), new Date(NOW.getTime() + 1000));
    expect(limitsService.snapshot).toHaveBeenCalledTimes(2);
    expect(rowsOf()?.[0].documentKey).toBe('limit:SEATS:100:2026-12');
  });

  it('lets a failed notice write reach the caller and checks again on the next call', async () => {
    const { service, limitsService } = setup({ seats: 1 }, { seats: 1 });
    vi.mocked(createNotifications).mockRejectedValueOnce(new Error('db down'));
    await expect(service.raiseFor(as('BOSS'), NOW)).rejects.toThrow('db down');
    await service.raiseFor(as('BOSS'), new Date(NOW.getTime() + 1000));
    expect(limitsService.snapshot).toHaveBeenCalledTimes(2);
  });

  describe('throttle', () => {
    it('checks a person at most once a minute', async () => {
      const { service, limitsService } = setup();
      await service.raiseFor(as('BOSS'), NOW);
      await service.raiseFor(as('BOSS'), new Date(NOW.getTime() + 59_999));
      expect(limitsService.snapshot).toHaveBeenCalledTimes(1);
      await service.raiseFor(as('BOSS'), new Date(NOW.getTime() + 60_000));
      expect(limitsService.snapshot).toHaveBeenCalledTimes(2);
    });

    it('throttles each person on their own', async () => {
      const { service, limitsService } = setup();
      await service.raiseFor(as('BOSS', OWNER), NOW);
      await service.raiseFor(as('BOSS', 'another-owner'), NOW);
      expect(limitsService.snapshot).toHaveBeenCalledTimes(2);
    });

    it('does not start the throttle for a role that is not told', async () => {
      const { service, limitsService } = setup();
      await service.raiseFor(as('MANAGER'), NOW);
      await service.raiseFor(as('BOSS'), NOW);
      expect(limitsService.snapshot).toHaveBeenCalledTimes(1);
    });
  });
});
