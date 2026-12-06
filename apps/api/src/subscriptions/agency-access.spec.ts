import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { InternalServerErrorException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import {
  AGENCY_RESTRICTED,
  AGENCY_SUSPENDED,
  PLATFORM_AGENCY_ID,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AgencyAccess } from './access-rules.js';
import {
  ALLOW_WHEN_LAPSED,
  AgencyAccessGuard,
  AgencyAccessService,
  AgencyRestrictedException,
  AgencySuspendedException,
} from './agency-access.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import type { SubscriptionsService } from './subscriptions.service.js';
import { addDays } from './subscription-rules.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const AGENCY = '00000000-0000-4000-8000-0000000000aa';

function subRow(over: Record<string, unknown> = {}) {
  return {
    status: 'ACTIVE',
    currentPeriodEnd: addDays(NOW, 10),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    agency: { status: 'ACTIVE' },
    ...over,
  };
}

function makeService() {
  const prisma = {
    agencySubscription: { findUnique: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const subscriptions = { startTrial: vi.fn().mockResolvedValue(undefined) };
  const settings = {
    lengths: vi.fn().mockResolvedValue({ graceDays: 7, restrictedDays: 23 }),
  };
  const service = new AgencyAccessService(
    prisma as unknown as PrismaService,
    subscriptions as unknown as SubscriptionsService,
    settings as unknown as PlatformAccessSettingsService,
  );
  return { service, prisma, subscriptions, settings };
}

describe('AgencyAccessService.of', () => {
  it('lets the platform agency through with no read at all', async () => {
    const { service, prisma, subscriptions, settings } = makeService();
    const out = await service.of(PLATFORM_AGENCY_ID, NOW);
    expect(out).toEqual({
      state: 'FULL',
      notice: null,
      periodEnd: null,
      nextStateAt: null,
      nextState: null,
    });
    expect(prisma.agencySubscription.findUnique).not.toHaveBeenCalled();
    expect(subscriptions.startTrial).not.toHaveBeenCalled();
    expect(settings.lengths).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('reads the subscription of the given agency and answers FULL for a running period', async () => {
    const { service, prisma, subscriptions } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(subRow());
    const out = await service.of(AGENCY, NOW);
    expect(prisma.agencySubscription.findUnique).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: {
        status: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        graceUntil: true,
        agency: { select: { status: true } },
      },
    });
    expect(out.state).toBe('FULL');
    expect(subscriptions.startTrial).not.toHaveBeenCalled();
  });

  it('answers SUSPENDED by the platform when the agency status says so', async () => {
    const { service, prisma } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(
      subRow({ agency: { status: 'SUSPENDED' } }),
    );
    const out = await service.of(AGENCY, NOW);
    expect(out.state).toBe('SUSPENDED');
    expect(out.notice).toBe('SUSPENDED_BY_PLATFORM');
  });

  it('puts a lapsed period in GRACE, then RESTRICTED by the platform lengths', async () => {
    const { service, prisma, settings } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(
      subRow({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -3) }),
    );
    expect((await service.of(AGENCY, NOW)).state).toBe('GRACE');
    settings.lengths.mockResolvedValue({ graceDays: 1, restrictedDays: 10 });
    expect((await service.of(AGENCY, NOW)).state).toBe('RESTRICTED');
  });

  it('counts an overdue invoice of this agency as a lapse', async () => {
    const { service, prisma } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(subRow());
    prisma.$queryRaw.mockResolvedValue([
      { agencyId: AGENCY, dueDate: new Date('2026-11-20T00:00:00.000Z') },
    ]);
    const out = await service.of(AGENCY, NOW);
    expect(out.state).toBe('RESTRICTED');
  });

  it('has no overdue date when the agency is not in the overdue map', async () => {
    const { service, prisma } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(subRow());
    prisma.$queryRaw.mockResolvedValue([
      { agencyId: 'someone-else', dueDate: new Date('2026-11-01') },
    ]);
    expect((await service.of(AGENCY, NOW)).state).toBe('FULL');
  });

  it('starts the trial when no row exists, then reads again', async () => {
    const { service, prisma, subscriptions } = makeService();
    prisma.agencySubscription.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(subRow({ status: 'TRIALING' }));
    const out = await service.of(AGENCY, NOW, 'u1');
    expect(subscriptions.startTrial).toHaveBeenCalledWith(AGENCY, NOW, 'u1');
    expect(prisma.agencySubscription.findUnique).toHaveBeenCalledTimes(2);
    expect(out.state).toBe('FULL');
  });

  it('starts the trial with no person when none is given', async () => {
    const { service, prisma, subscriptions } = makeService();
    prisma.agencySubscription.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(subRow());
    await service.of(AGENCY, NOW);
    expect(subscriptions.startTrial).toHaveBeenCalledWith(AGENCY, NOW, null);
  });

  it('answers 500 when the row is still missing after the trial', async () => {
    const { service, prisma, settings } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(null);
    const failure = await service.of(AGENCY, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(InternalServerErrorException);
    expect(failure.message).toBe('The subscription could not be read.');
    expect(settings.lengths).not.toHaveBeenCalled();
  });

  it('passes a failed trial start on instead of letting the agency through', async () => {
    const { service, prisma, subscriptions } = makeService();
    prisma.agencySubscription.findUnique.mockResolvedValue(null);
    subscriptions.startTrial.mockRejectedValue(new Error('plans missing'));
    await expect(service.of(AGENCY, NOW)).rejects.toThrow('plans missing');
  });
});

describe('access exceptions', () => {
  it('carries 403 and the restricted code', () => {
    const e = new AgencyRestrictedException();
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      code: AGENCY_RESTRICTED,
      message:
        "Your agency's plan has ended, so the workspace is read only. The Owner can renew it on the Subscription page.",
    });
  });

  it('carries 403 and the suspended code, with the platform wording', () => {
    const e = new AgencySuspendedException(true);
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      code: AGENCY_SUSPENDED,
      message:
        'Your agency is suspended. Contact support to have it reactivated.',
    });
  });

  it('uses the lapse wording when the platform did not suspend', () => {
    const e = new AgencySuspendedException(false);
    expect(e.getResponse()).toMatchObject({
      code: AGENCY_SUSPENDED,
      message:
        "Your agency's plan ended and the grace period is over, so the workspace is suspended. The Owner can reactivate it on the Subscription page.",
    });
  });
});

describe('AgencyAccessGuard', () => {
  const access = (state: AgencyAccess['state'], notice = null as never) =>
    ({
      state,
      notice,
      periodEnd: null,
      nextStateAt: null,
      nextState: null,
    }) satisfies AgencyAccess;

  function makeGuard(
    result: AgencyAccess,
    allowed: boolean | undefined = undefined,
  ) {
    const of = vi.fn().mockResolvedValue(result);
    const getAllAndOverride = vi.fn().mockReturnValue(allowed);
    const guard = new AgencyAccessGuard(
      { getAllAndOverride } as unknown as Reflector,
      { of } as unknown as AgencyAccessService,
    );
    const handler = () => undefined;
    class Controller {}
    const context = (request: object) =>
      ({
        switchToHttp: () => ({ getRequest: () => request }),
        getHandler: () => handler,
        getClass: () => Controller,
      }) as unknown as ExecutionContext;
    return { guard, of, getAllAndOverride, context, handler, Controller };
  }

  const staff = { id: 'u1', agencyId: AGENCY };

  it('lets a public route through with no lookup', async () => {
    const { guard, of, context } = makeGuard(access('SUSPENDED'));
    await expect(guard.canActivate(context({ method: 'POST' }))).resolves.toBe(
      true,
    );
    expect(of).not.toHaveBeenCalled();
  });

  it.each(['FULL', 'GRACE'] as const)(
    'lets %s through a write',
    async (state) => {
      const { guard, context } = makeGuard(access(state));
      await expect(
        guard.canActivate(context({ user: staff, method: 'POST' })),
      ).resolves.toBe(true);
    },
  );

  it('looks the staff agency up with the person who started it', async () => {
    const { guard, of, context } = makeGuard(access('FULL'));
    await guard.canActivate(context({ user: staff, method: 'GET' }));
    expect(of).toHaveBeenCalledWith(AGENCY, expect.any(Date), 'u1');
  });

  it('refuses a write while RESTRICTED', async () => {
    const { guard, context } = makeGuard(access('RESTRICTED'));
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const failure = await guard
        .canActivate(context({ user: staff, method }))
        .catch((e) => e);
      expect(failure).toBeInstanceOf(AgencyRestrictedException);
      expect(failure.getStatus()).toBe(403);
    }
  });

  it.each(['GET', 'HEAD'])(
    'lets %s through while RESTRICTED',
    async (method) => {
      const { guard, context } = makeGuard(access('RESTRICTED'));
      await expect(
        guard.canActivate(context({ user: staff, method })),
      ).resolves.toBe(true);
    },
  );

  it('lets a marked route through while RESTRICTED or SUSPENDED', async () => {
    const restricted = makeGuard(access('RESTRICTED'), true);
    await expect(
      restricted.guard.canActivate(
        restricted.context({ user: staff, method: 'POST' }),
      ),
    ).resolves.toBe(true);
    const suspended = makeGuard(access('SUSPENDED'), true);
    await expect(
      suspended.guard.canActivate(
        suspended.context({ user: staff, method: 'GET' }),
      ),
    ).resolves.toBe(true);
  });

  it('reads the mark from the handler first, then the class', async () => {
    const { guard, context, getAllAndOverride, handler, Controller } =
      makeGuard(access('RESTRICTED'), true);
    await guard.canActivate(context({ user: staff, method: 'POST' }));
    expect(getAllAndOverride).toHaveBeenCalledWith(ALLOW_WHEN_LAPSED, [
      handler,
      Controller,
    ]);
  });

  it.each([false, undefined])(
    'treats a mark of %s as not allowed',
    async (mark) => {
      const { guard, context } = makeGuard(access('RESTRICTED'), mark);
      await expect(
        guard.canActivate(context({ user: staff, method: 'POST' })),
      ).rejects.toBeInstanceOf(AgencyRestrictedException);
    },
  );

  it('refuses every call while SUSPENDED, reads included', async () => {
    const { guard, context } = makeGuard(access('SUSPENDED'));
    const failure = await guard
      .canActivate(context({ user: staff, method: 'GET' }))
      .catch((e) => e);
    expect(failure).toBeInstanceOf(AgencySuspendedException);
    expect(failure.getResponse().message).toContain('grace period is over');
  });

  it('names the platform when it suspended the agency', async () => {
    const { guard, context } = makeGuard(
      access('SUSPENDED', 'SUSPENDED_BY_PLATFORM' as never),
    );
    const failure = await guard
      .canActivate(context({ user: staff, method: 'GET' }))
      .catch((e) => e);
    expect(failure.getResponse().message).toBe(
      'Your agency is suspended. Contact support to have it reactivated.',
    );
  });

  it('holds a vendor session to its own agency', async () => {
    const { guard, of, context } = makeGuard(access('RESTRICTED'));
    const vendor = { agencyId: 'vendor-agency' };
    await expect(
      guard.canActivate(context({ vendor, method: 'POST' })),
    ).rejects.toBeInstanceOf(AgencyRestrictedException);
    expect(of).toHaveBeenCalledWith('vendor-agency');
    await expect(
      guard.canActivate(context({ vendor, method: 'GET' })),
    ).resolves.toBe(true);
  });

  it('prefers the staff session when both are set', async () => {
    const { guard, of, context } = makeGuard(access('FULL'));
    await guard.canActivate(
      context({
        user: staff,
        vendor: { agencyId: 'vendor-agency' },
        method: 'GET',
      }),
    );
    expect(of).toHaveBeenCalledTimes(1);
    expect(of).toHaveBeenCalledWith(AGENCY, expect.any(Date), 'u1');
  });
});
