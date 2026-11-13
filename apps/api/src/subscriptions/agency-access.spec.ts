import type { ExecutionContext } from '@nestjs/common';
import { InternalServerErrorException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_ACCESS_LENGTHS, type AgencyAccess } from './access-rules.js';
import {
  AgencyAccessGuard,
  AgencyAccessService,
  AgencyRestrictedException,
  AgencySuspendedException,
} from './agency-access.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import type { SubscriptionsService } from './subscriptions.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');

function service(
  rows: (Record<string, unknown> | null)[],
  overdue: unknown[] = [],
) {
  const findUnique = vi.fn();
  for (const r of rows) findUnique.mockResolvedValueOnce(r);
  const prisma = {
    agencySubscription: { findUnique },
    $queryRaw: vi.fn().mockResolvedValue(overdue),
  };
  const subs = { startTrial: vi.fn().mockResolvedValue(undefined) };
  const settings = {
    lengths: vi.fn().mockResolvedValue(DEFAULT_ACCESS_LENGTHS),
  };
  return {
    findUnique,
    subs,
    svc: new AgencyAccessService(
      prisma as unknown as PrismaService,
      subs as unknown as SubscriptionsService,
      settings as unknown as PlatformAccessSettingsService,
    ),
  };
}

const running = {
  status: 'ACTIVE',
  currentPeriodEnd: new Date('2026-12-30T00:00:00Z'),
  cancelAtPeriodEnd: false,
  graceUntil: null,
  agency: { status: 'ACTIVE' },
};

describe('AgencyAccessService.of', () => {
  it('never restricts the platform agency and reads nothing', async () => {
    const { svc, findUnique } = service([]);
    await expect(svc.of(PLATFORM_AGENCY_ID, NOW)).resolves.toMatchObject({
      state: 'FULL',
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('is FULL for a running plan', async () => {
    const { svc } = service([running]);
    await expect(svc.of(AGENCY, NOW)).resolves.toMatchObject({ state: 'FULL' });
  });

  it('starts the trial for an agency with no subscription row, then reads it', async () => {
    const { svc, subs } = service([null, running]);
    await expect(svc.of(AGENCY, NOW, 'u-1')).resolves.toMatchObject({
      state: 'FULL',
    });
    expect(subs.startTrial).toHaveBeenCalledWith(AGENCY, NOW, 'u-1');
  });

  it('fails closed when the row is still missing after the trial start', async () => {
    const { svc } = service([null, null]);
    await expect(svc.of(AGENCY, NOW)).rejects.toThrow(
      InternalServerErrorException,
    );
  });

  it('is SUSPENDED by the platform, and GRACE when an invoice is overdue', async () => {
    const s = service([{ ...running, agency: { status: 'SUSPENDED' } }]);
    await expect(s.svc.of(AGENCY, NOW)).resolves.toMatchObject({
      state: 'SUSPENDED',
      notice: 'SUSPENDED_BY_PLATFORM',
    });
    const o = service(
      [running],
      [{ agencyId: AGENCY, dueDate: new Date('2026-11-10T00:00:00Z') }],
    );
    await expect(o.svc.of(AGENCY, NOW)).resolves.toMatchObject({
      state: 'GRACE',
    });
  });
});

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  } as unknown as ExecutionContext;
}

function guard(
  access: Partial<AgencyAccess> & { state: AgencyAccess['state'] },
  allowed?: boolean,
) {
  const of = vi.fn().mockResolvedValue({ notice: null, ...access });
  const reflector = { getAllAndOverride: vi.fn().mockReturnValue(allowed) };
  return {
    of,
    guard: new AgencyAccessGuard(
      reflector as unknown as Reflector,
      { of } as unknown as AgencyAccessService,
    ),
  };
}

describe('AgencyAccessGuard', () => {
  it('lets a public route through without a lookup', async () => {
    const { guard: g, of } = guard({ state: 'SUSPENDED' });
    await expect(g.canActivate(context({}))).resolves.toBe(true);
    expect(of).not.toHaveBeenCalled();
  });

  it.each(['FULL', 'GRACE'] as const)(
    'lets a %s agency through',
    async (state) => {
      const { guard: g } = guard({ state });
      await expect(
        g.canActivate(
          context({ user: { agencyId: AGENCY, id: 'u1' }, method: 'POST' }),
        ),
      ).resolves.toBe(true);
    },
  );

  it('lets a read through when read only but refuses a write with the restricted code', async () => {
    const { guard: g } = guard({ state: 'RESTRICTED' });
    const user = { agencyId: AGENCY, id: 'u1' };
    await expect(g.canActivate(context({ user, method: 'GET' }))).resolves.toBe(
      true,
    );
    await expect(
      g.canActivate(context({ user, method: 'HEAD' })),
    ).resolves.toBe(true);
    await expect(
      g.canActivate(context({ user, method: 'POST' })),
    ).rejects.toThrow(AgencyRestrictedException);
  });

  it('lets a marked route through while read only or suspended', async () => {
    const r = guard({ state: 'RESTRICTED' }, true);
    await expect(
      r.guard.canActivate(
        context({ user: { agencyId: AGENCY, id: 'u' }, method: 'POST' }),
      ),
    ).resolves.toBe(true);
    const s = guard({ state: 'SUSPENDED' }, true);
    await expect(
      s.guard.canActivate(
        context({ user: { agencyId: AGENCY, id: 'u' }, method: 'GET' }),
      ),
    ).resolves.toBe(true);
  });

  it('refuses everything else while suspended, saying who suspended it', async () => {
    const plat = guard({ state: 'SUSPENDED', notice: 'SUSPENDED_BY_PLATFORM' });
    const err = await plat.guard
      .canActivate(
        context({ user: { agencyId: AGENCY, id: 'u' }, method: 'GET' }),
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgencySuspendedException);
    expect(
      JSON.stringify((err as AgencySuspendedException).getResponse()),
    ).toContain('Contact support');
    const lapsed = guard({ state: 'SUSPENDED', notice: 'LAPSED' });
    const err2 = await lapsed.guard
      .canActivate(
        context({ user: { agencyId: AGENCY, id: 'u' }, method: 'GET' }),
      )
      .catch((e: unknown) => e);
    expect(
      JSON.stringify((err2 as AgencySuspendedException).getResponse()),
    ).toContain('grace period is over');
  });

  it('holds a vendor session to its own agency, without starting a trial for anyone', async () => {
    const { guard: g, of } = guard({ state: 'SUSPENDED', notice: 'LAPSED' });
    await expect(
      g.canActivate(context({ vendor: { agencyId: AGENCY }, method: 'GET' })),
    ).rejects.toThrow(AgencySuspendedException);
    expect(of).toHaveBeenCalledWith(AGENCY);
  });
});
