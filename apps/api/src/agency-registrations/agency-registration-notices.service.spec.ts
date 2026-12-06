import {
  AGENCY_UNCONFIRMED_KEEP_DAYS,
  PLATFORM_AGENCY_ID,
  agencyRegistrationCode,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  AgencyRegistrationNoticesService,
  agencyRequestNoticeKey,
} from './agency-registration-notices.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const REG = { id: 'reg-1', code: 7, agencyName: 'Deepa Staffing' };

function setup() {
  const prisma = {
    user: { findMany: vi.fn().mockResolvedValue([]) },
    agencyRegistration: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const service = new AgencyRegistrationNoticesService(
    prisma as unknown as PrismaService,
  );
  const warn = vi
    .spyOn(
      (service as unknown as { logger: { warn: () => void } }).logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return { prisma, service, warn };
}

const ids = (n: number, prefix = 'r') =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));

beforeEach(() => {
  vi.mocked(createNotifications).mockReset();
  vi.mocked(createNotifications).mockResolvedValue(0);
});

describe('agencyRequestNoticeKey', () => {
  it('builds one key per registration, the same on every call', () => {
    expect(agencyRequestNoticeKey('r-1')).toBe('agency-request:r-1');
    expect(agencyRequestNoticeKey('r-1')).toBe(agencyRequestNoticeKey('r-1'));
    expect(agencyRequestNoticeKey('r-2')).not.toBe(
      agencyRequestNoticeKey('r-1'),
    );
  });
});

describe('AgencyRegistrationNoticesService.confirmed', () => {
  it('notifies every active platform admin once, keyed by the registration', async () => {
    const { prisma, service } = setup();
    prisma.user.findMany.mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]);
    await service.confirmed(REG);

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: PLATFORM_AGENCY_ID,
        role: 'BOSS',
        platformAdmin: true,
        archivedAt: null,
      },
      select: { id: true },
    });
    const message = `New agency request ${agencyRegistrationCode(7)}: Deepa Staffing confirmed its email and waits for approval.`;
    expect(createNotifications).toHaveBeenCalledWith(
      prisma,
      [
        {
          userId: 'a1',
          kind: 'AGENCY_REQUEST_PENDING',
          documentKey: 'agency-request:reg-1',
          message,
        },
        {
          userId: 'a2',
          kind: 'AGENCY_REQUEST_PENDING',
          documentKey: 'agency-request:reg-1',
          message,
        },
      ],
      { skipDuplicates: true },
    );
  });

  it('asks only for active platform admins of the platform agency', async () => {
    const { prisma, service } = setup();
    await service.confirmed(REG);
    const where = prisma.user.findMany.mock.calls[0]?.[0].where;
    expect(where).toMatchObject({
      archivedAt: null,
      platformAdmin: true,
      agencyId: PLATFORM_AGENCY_ID,
    });
  });

  it('writes no rows and logs nothing when there is no platform admin', async () => {
    const { service, warn } = setup();
    await expect(service.confirmed(REG)).resolves.toBeUndefined();
    expect(createNotifications).toHaveBeenCalledWith(expect.anything(), [], {
      skipDuplicates: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('swallows a database failure and logs only the error class', async () => {
    const { prisma, service, warn } = setup();
    prisma.user.findMany.mockRejectedValue(new TypeError('db down secret'));
    await expect(service.confirmed(REG)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'Agency request notice for registration 7 failed: TypeError.',
    );
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('says "unknown error" when something that is not an Error is thrown', async () => {
    const { prisma, service, warn } = setup();
    prisma.user.findMany.mockRejectedValue('boom');
    await expect(service.confirmed(REG)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'Agency request notice for registration 7 failed: unknown error.',
    );
  });

  it('swallows a failure of the notification write', async () => {
    const { prisma, service, warn } = setup();
    prisma.user.findMany.mockResolvedValue([{ id: 'a1' }]);
    vi.mocked(createNotifications).mockRejectedValue(new Error('write'));
    await expect(service.confirmed(REG)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'Agency request notice for registration 7 failed: Error.',
    );
  });
});

describe('AgencyRegistrationNoticesService.purgeUnconfirmed', () => {
  const NOW = new Date('2026-12-06T00:00:00.000Z');
  const cutoff = new Date(
    NOW.getTime() - AGENCY_UNCONFIRMED_KEEP_DAYS * 24 * 60 * 60 * 1000,
  );

  it('returns zero and never deletes when nothing is stale', async () => {
    const { prisma, service } = setup();
    await expect(service.purgeUnconfirmed(NOW)).resolves.toBe(0);
    expect(prisma.agencyRegistration.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.agencyRegistration.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes one short batch and stops after one fetch', async () => {
    const { prisma, service } = setup();
    prisma.agencyRegistration.findMany.mockResolvedValue(ids(3));
    prisma.agencyRegistration.deleteMany.mockResolvedValue({ count: 3 });
    await expect(service.purgeUnconfirmed(NOW)).resolves.toBe(3);
    expect(prisma.agencyRegistration.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.agencyRegistration.deleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['r0', 'r1', 'r2'] },
        status: 'PENDING_VERIFICATION',
        verifyExpiresAt: { lt: cutoff },
      },
    });
  });

  it('cuts exactly the keep window (30 days) before now, strictly', async () => {
    const { prisma, service } = setup();
    await service.purgeUnconfirmed(NOW);
    expect(AGENCY_UNCONFIRMED_KEEP_DAYS).toBe(30);
    expect(prisma.agencyRegistration.findMany).toHaveBeenCalledWith({
      where: {
        status: 'PENDING_VERIFICATION',
        verifyExpiresAt: { lt: new Date('2026-11-06T00:00:00.000Z') },
      },
      select: { id: true },
      take: 500,
    });
  });

  it('defaults the clock to the current time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { prisma, service } = setup();
      await service.purgeUnconfirmed();
      const where = prisma.agencyRegistration.findMany.mock.calls[0]?.[0].where;
      expect(where.verifyExpiresAt.lt).toEqual(cutoff);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps going while a full batch comes back', async () => {
    const { prisma, service } = setup();
    prisma.agencyRegistration.findMany
      .mockResolvedValueOnce(ids(500, 'a'))
      .mockResolvedValueOnce(ids(2, 'b'));
    prisma.agencyRegistration.deleteMany
      .mockResolvedValueOnce({ count: 500 })
      .mockResolvedValueOnce({ count: 2 });
    await expect(service.purgeUnconfirmed(NOW)).resolves.toBe(502);
    expect(prisma.agencyRegistration.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.agencyRegistration.deleteMany).toHaveBeenCalledTimes(2);
  });

  it('stops on an empty fetch right after a full batch', async () => {
    const { prisma, service } = setup();
    prisma.agencyRegistration.findMany
      .mockResolvedValueOnce(ids(500))
      .mockResolvedValueOnce([]);
    prisma.agencyRegistration.deleteMany.mockResolvedValue({ count: 500 });
    await expect(service.purgeUnconfirmed(NOW)).resolves.toBe(500);
    expect(prisma.agencyRegistration.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.agencyRegistration.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('counts only what deleteMany removed and re-applies the status and expiry guard', async () => {
    const { prisma, service } = setup();
    prisma.agencyRegistration.findMany.mockResolvedValue(ids(2));
    prisma.agencyRegistration.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.purgeUnconfirmed(NOW)).resolves.toBe(1);
    const del = prisma.agencyRegistration.deleteMany.mock.calls[0]?.[0].where;
    expect(del.status).toBe('PENDING_VERIFICATION');
    expect(del.verifyExpiresAt).toEqual({ lt: cutoff });
  });
});
