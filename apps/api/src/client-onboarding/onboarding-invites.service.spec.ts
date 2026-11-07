import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  OnboardingInvitesService,
  inviteState,
} from './onboarding-invites.service.js';
import { hashOnboardingToken } from './onboarding-token.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(2),
  role: 'MANAGER' as const,
};
const NOW = new Date('2026-11-05T10:00:00Z');
const DAY = 86_400_000;

const row = {
  id: id(5),
  companyHint: 'Deepa Textiles',
  expiresAt: new Date(NOW.getTime() + 14 * DAY),
  revokedAt: null,
  createdAt: NOW,
  createdBy: { id: MANAGER.id, name: 'Deepa' },
  submission: null,
};

describe('inviteState', () => {
  it('is revoked first, then used, then expired, else open', () => {
    expect(
      inviteState({ ...row, revokedAt: NOW, submission: { id: 'x' } }, NOW),
    ).toBe('REVOKED');
    expect(inviteState({ ...row, submission: { id: 'x' } }, NOW)).toBe('USED');
    expect(inviteState({ ...row, expiresAt: NOW }, NOW)).toBe('EXPIRED');
    expect(inviteState(row, NOW)).toBe('OPEN');
  });
});

describe('OnboardingInvitesService', () => {
  let inviteCreate: ReturnType<typeof vi.fn>;
  let inviteFindFirst: ReturnType<typeof vi.fn>;
  let inviteFindMany: ReturnType<typeof vi.fn>;
  let inviteUpdateMany: ReturnType<typeof vi.fn>;
  let eventCreate: ReturnType<typeof vi.fn>;
  let service: OnboardingInvitesService;

  beforeEach(() => {
    inviteCreate = vi.fn().mockResolvedValue(row);
    inviteFindFirst = vi.fn().mockResolvedValue({ id: row.id });
    inviteFindMany = vi.fn().mockResolvedValue([row]);
    inviteUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    eventCreate = vi.fn().mockResolvedValue({});
    const tx = {
      clientOnboardingInvite: {
        create: inviteCreate,
        findFirst: inviteFindFirst,
        updateMany: inviteUpdateMany,
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ ...row, revokedAt: NOW }),
      },
      clientOnboardingEvent: { create: eventCreate },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const prisma = {
      clientOnboardingInvite: {
        findMany: inviteFindMany,
        count: vi.fn().mockResolvedValue(1),
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: unknown) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    } as unknown as PrismaService;
    service = new OnboardingInvitesService(prisma);
  });

  it('creates a link with only the hash stored, the default 14 days and an INVITED event', async () => {
    const res = await service.create(
      MANAGER,
      { companyHint: 'Deepa Textiles' },
      NOW,
    );
    const data = inviteCreate.mock.calls[0]![0].data;
    expect(data.tokenHash).toBe(hashOnboardingToken(res.token));
    expect(JSON.stringify(data)).not.toContain(res.token);
    expect(data.expiresAt).toEqual(new Date(NOW.getTime() + 14 * DAY));
    expect(data.createdById).toBe(MANAGER.id);
    expect(eventCreate.mock.calls[0]![0].data).toMatchObject({
      kind: 'INVITED',
      changedById: MANAGER.id,
    });
    expect(res).toMatchObject({ state: 'OPEN', submissionId: null });
  });

  it('honours the requested days and an empty hint', async () => {
    await service.create(MANAGER, { days: 3 }, NOW);
    const data = inviteCreate.mock.calls[0]![0].data;
    expect(data.expiresAt).toEqual(new Date(NOW.getTime() + 3 * DAY));
    expect(data.companyHint).toBeNull();
  });

  it('lists under the scope, with the state and search filters', async () => {
    const page = await service.list(
      MANAGER,
      { page: 1, pageSize: 20, state: 'EXPIRED', q: 'deepa' } as never,
      NOW,
    );
    expect(page.items[0]!.state).toBe('OPEN');
    const where = inviteFindMany.mock.calls[0]![0].where;
    expect(where.AND[0]).toEqual({ createdById: MANAGER.id });
    expect(where.AND[1]).toEqual({
      revokedAt: null,
      submission: null,
      expiresAt: { lte: NOW },
    });
    expect(where.AND[2]).toEqual({
      companyHint: { contains: 'deepa', mode: 'insensitive' },
    });
  });

  it.each([
    ['REVOKED', { revokedAt: { not: null } }],
    ['USED', { revokedAt: null, submission: { isNot: null } }],
    ['OPEN', { revokedAt: null, submission: null, expiresAt: { gt: NOW } }],
  ] as const)('filters state %s', async (state, expected) => {
    await service.list(MANAGER, { page: 1, pageSize: 20, state } as never, NOW);
    expect(inviteFindMany.mock.calls[0]![0].where.AND[1]).toEqual(expected);
  });

  it('revokes with a guarded update and a REVOKED event', async () => {
    const res = await service.revoke(MANAGER, row.id, NOW);
    expect(inviteUpdateMany.mock.calls[0]![0].where).toEqual({
      id: row.id,
      revokedAt: null,
      submission: null,
    });
    expect(eventCreate.mock.calls[0]![0].data.kind).toBe('REVOKED');
    expect(res.state).toBe('REVOKED');
  });

  it('answers 404 outside the scope and 409 for a link that cannot be revoked', async () => {
    inviteFindFirst.mockResolvedValueOnce(null);
    await expect(service.revoke(MANAGER, row.id, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    inviteUpdateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.revoke(MANAGER, row.id, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(eventCreate).not.toHaveBeenCalled();
  });
});
