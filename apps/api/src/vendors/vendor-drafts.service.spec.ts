import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  MAX_OPEN_VENDOR_DRAFTS,
  VENDOR_DRAFT_IDLE_DAYS,
  VENDOR_DRAFT_LINK_DAYS,
  type Role,
} from '@fa/shared';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SaveVendorDraftDto } from './dto/vendor-draft.dto.js';
import type { SubmitVendorDraftDto } from './dto/vendor-agreement-terms.dto.js';
import type { VendorResponse } from './dto/vendor.response.js';
import {
  clearExpiredDrafts,
  DAY_MS,
  idleExpiry,
  openWhere,
  toJson,
  VendorDraftsService,
} from './vendor-drafts.service.js';
import type { VendorsService } from './vendors.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const DRAFT = '00000000-0000-4000-8000-0000000000d1';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const NOW = new Date('2026-12-06T05:00:00.000Z');
const STAFF_DRAFT = { registrationLinkId: null, publicPageAgencyId: null };
const OWNER_SCOPE = { ...STAFF_DRAFT, owner: { agencyId: AGENCY } };
const MANAGER_SCOPE = { ownerId: ME, ...STAFF_DRAFT };

type Row = {
  id: string;
  step: number;
  data: Record<string, unknown>;
  linkTokenHash: string | null;
  linkExpiresAt: Date | null;
  expiresAt: Date;
  submittedAt: Date | null;
  vendorId: string | null;
  discardedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  owner: { id: string; name: string; role: Role };
};
const row = (over: Partial<Row> = {}): Row => ({
  id: DRAFT,
  step: 1,
  data: { name: 'Deepa Staffing' },
  linkTokenHash: null,
  linkExpiresAt: null,
  expiresAt: new Date(NOW.getTime() + 5 * DAY_MS),
  submittedAt: null,
  vendorId: null,
  discardedAt: null,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  owner: { id: ME, name: 'Deepa', role: 'MANAGER' },
  ...over,
});

function build(found: Row | null = row()) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    vendorOnboardingDraft: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(row()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    vendorOnboardingDraft: {
      findFirst: vi.fn().mockResolvedValue(found),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const vendors = {
    create: vi.fn(
      async (
        _caller: unknown,
        _body: unknown,
        inTx?: (t: typeof tx, id: string) => Promise<void>,
      ) => {
        await inTx?.(tx, VENDOR);
        return { id: VENDOR } as VendorResponse;
      },
    ),
  };
  const service = new VendorDraftsService(
    prisma as unknown as PrismaService,
    vendors as unknown as VendorsService,
  );
  return { service, prisma, tx, vendors };
}

const save = (data: Record<string, unknown> = { name: 'Deepa' }) =>
  ({ step: 2, data }) as unknown as SaveVendorDraftDto;

describe('helpers', () => {
  it('openWhere keeps only drafts not submitted, not discarded and not idle past expiry', () => {
    expect(openWhere(NOW)).toEqual({
      submittedAt: null,
      discardedAt: null,
      expiresAt: { gt: NOW },
    });
  });

  it('idleExpiry adds the idle days', () => {
    expect(idleExpiry(NOW).getTime() - NOW.getTime()).toBe(
      VENDOR_DRAFT_IDLE_DAYS * DAY_MS,
    );
  });

  it('toJson drops undefined keys and keeps null and empty strings', () => {
    expect(toJson({ a: 'x', b: undefined, c: null, d: '' } as never)).toEqual({
      a: 'x',
      c: null,
      d: '',
    });
  });

  it('clearExpiredDrafts runs one raw update with the cut-off', async () => {
    const { prisma } = build();
    await clearExpiredDrafts(prisma as unknown as PrismaService, NOW);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const call = prisma.$executeRaw.mock.calls[0] as unknown as [
      string[],
      ...unknown[],
    ];
    expect(call[0].join('?')).toContain('"expiresAt" <= ?');
    expect(call[1]).toBe(NOW);
  });
});

describe('VendorDraftsService.create', () => {
  it('clears expired drafts before it counts, so an expired draft does not count toward the cap', async () => {
    const { service, prisma, tx } = build();
    await service.create(as('MANAGER'), save(), NOW);
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorOnboardingDraft.count.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('takes a per-person advisory lock before it counts', async () => {
    const { service, tx } = build();
    await service.create(as('MANAGER'), save(), NOW);
    const call = tx.$executeRaw.mock.calls[0] as unknown as [
      string[],
      ...unknown[],
    ];
    expect(call[0].join('?')).toContain('pg_advisory_xact_lock(hashtext(?))');
    expect(call[1]).toBe(`vendor-draft:${ME}`);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorOnboardingDraft.count.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('counts only the caller’s own open staff drafts', async () => {
    const { service, tx } = build();
    await service.create(as('MANAGER'), save(), NOW);
    expect(tx.vendorOnboardingDraft.count).toHaveBeenCalledWith({
      where: { ownerId: ME, ...STAFF_DRAFT, ...openWhere(NOW) },
    });
  });

  it('409s at the cap and writes nothing', async () => {
    const { service, tx } = build();
    tx.vendorOnboardingDraft.count.mockResolvedValue(MAX_OPEN_VENDOR_DRAFTS);
    await expect(service.create(as('MANAGER'), save(), NOW)).rejects.toThrow(
      `You already have ${MAX_OPEN_VENDOR_DRAFTS} open drafts. Submit or discard one first.`,
    );
    expect(tx.vendorOnboardingDraft.create).not.toHaveBeenCalled();
  });

  it('allows the draft just below the cap, owned by the caller, with data and idle expiry', async () => {
    const { service, tx } = build();
    tx.vendorOnboardingDraft.count.mockResolvedValue(
      MAX_OPEN_VENDOR_DRAFTS - 1,
    );
    const res = await service.create(
      as('MANAGER'),
      save({ name: 'Deepa', phone: undefined }),
      NOW,
    );
    expect(tx.vendorOnboardingDraft.create).toHaveBeenCalledWith({
      data: {
        ownerId: ME,
        step: 2,
        data: { name: 'Deepa' },
        expiresAt: new Date(NOW.getTime() + VENDOR_DRAFT_IDLE_DAYS * DAY_MS),
      },
      select: expect.any(Object) as unknown,
    });
    expect(res.state).toBe('OPEN');
  });
});

describe('VendorDraftsService.list (scope and state)', () => {
  const query = { page: 1, pageSize: 20 };

  it('clears expired drafts, scopes the Owner to the agency’s staff drafts and defaults to OPEN', async () => {
    const { service, prisma } = build();
    await service.list(as('BOSS'), query as never, NOW);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.vendorOnboardingDraft.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [OWNER_SCOPE, openWhere(NOW)] },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(prisma.vendorOnboardingDraft.count).toHaveBeenCalledWith({
      where: { AND: [OWNER_SCOPE, openWhere(NOW)] },
    });
  });

  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'gives %s only their own staff drafts',
    async (role) => {
      const { service, prisma } = build();
      await service.list(as(role), query as never, NOW);
      expect(prisma.vendorOnboardingDraft.count).toHaveBeenCalledWith({
        where: { AND: [MANAGER_SCOPE, openWhere(NOW)] },
      });
    },
  );

  it.each([
    [
      'EXPIRED',
      { submittedAt: null, discardedAt: null, expiresAt: { lte: NOW } },
    ],
    ['SUBMITTED', { submittedAt: { not: null } }],
    ['DISCARDED', { discardedAt: { not: null } }],
    ['OPEN', openWhere(NOW)],
  ])('maps the %s state to its where', async (state, expected) => {
    const { service, prisma } = build();
    await service.list(as('MANAGER'), { ...query, state } as never, NOW);
    expect(prisma.vendorOnboardingDraft.count).toHaveBeenCalledWith({
      where: { AND: [MANAGER_SCOPE, expected] },
    });
  });

  it('pages and returns the echo, empty past the end', async () => {
    const { service, prisma } = build();
    prisma.vendorOnboardingDraft.count.mockResolvedValue(3);
    const page = await service.list(
      as('MANAGER'),
      { page: 4, pageSize: 5 } as never,
      NOW,
    );
    expect(page).toEqual({ items: [], total: 3, page: 4, pageSize: 5 });
    expect(prisma.vendorOnboardingDraft.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 15, take: 5 }),
    );
  });
});

describe('response mapping', () => {
  it('an expired draft shows empty data and no link', async () => {
    const { service } = build(
      row({
        expiresAt: NOW,
        linkTokenHash: 'h',
        linkExpiresAt: new Date(NOW.getTime() + DAY_MS),
      }),
    );
    const res = await service.findOne(as('MANAGER'), DRAFT, NOW);
    expect(res).toMatchObject({
      state: 'EXPIRED',
      data: {},
      hasLink: false,
      linkExpiresAt: null,
    });
  });

  it('a draft that expires one ms after now is still open and keeps its data', async () => {
    const { service } = build(row({ expiresAt: new Date(NOW.getTime() + 1) }));
    const res = await service.findOne(as('MANAGER'), DRAFT, NOW);
    expect(res.state).toBe('OPEN');
    expect(res.data).toEqual({ name: 'Deepa Staffing' });
  });

  it('hasLink is true for an open draft with a future link, false at the link’s expiry instant', async () => {
    const future = new Date(NOW.getTime() + DAY_MS);
    const a = build(row({ linkTokenHash: 'h', linkExpiresAt: future }));
    expect(await a.service.findOne(as('MANAGER'), DRAFT, NOW)).toMatchObject({
      hasLink: true,
      linkExpiresAt: future.toISOString(),
    });
    const b = build(row({ linkTokenHash: 'h', linkExpiresAt: NOW }));
    expect((await b.service.findOne(as('MANAGER'), DRAFT, NOW)).hasLink).toBe(
      false,
    );
    const c = build(row({ linkTokenHash: null, linkExpiresAt: future }));
    expect((await c.service.findOne(as('MANAGER'), DRAFT, NOW)).hasLink).toBe(
      false,
    );
  });

  it('a submitted draft with a link shows no link; submitted wins over discarded and expiry', async () => {
    const { service } = build(
      row({
        submittedAt: NOW,
        discardedAt: NOW,
        expiresAt: new Date(NOW.getTime() - DAY_MS),
        linkTokenHash: 'h',
        linkExpiresAt: new Date(NOW.getTime() + DAY_MS),
      }),
    );
    expect(await service.findOne(as('MANAGER'), DRAFT, NOW)).toMatchObject({
      state: 'SUBMITTED',
      hasLink: false,
    });
    const d = build(
      row({ discardedAt: NOW, expiresAt: new Date(NOW.getTime() - DAY_MS) }),
    );
    expect((await d.service.findOne(as('MANAGER'), DRAFT, NOW)).state).toBe(
      'DISCARDED',
    );
  });

  it('404s another person’s draft with the caller’s scope in the where', async () => {
    const { service, prisma } = build(null);
    await expect(service.findOne(as('MANAGER'), DRAFT, NOW)).rejects.toThrow(
      'This draft was not found.',
    );
    expect(prisma.vendorOnboardingDraft.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: DRAFT }, MANAGER_SCOPE] },
      select: expect.any(Object) as unknown,
    });
  });
});

describe('VendorDraftsService.save', () => {
  it('409s a submitted draft with its own sentence and writes nothing', async () => {
    const { service, prisma } = build(row({ submittedAt: NOW }));
    await expect(
      service.save(as('MANAGER'), DRAFT, save(), NOW),
    ).rejects.toThrow('This draft was already submitted.');
    expect(prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });

  it('409s a discarded and an expired draft', async () => {
    const d = build(row({ discardedAt: NOW }));
    await expect(
      d.service.save(as('MANAGER'), DRAFT, save(), NOW),
    ).rejects.toThrow('This draft was discarded.');
    const e = build(row({ expiresAt: NOW }));
    await expect(
      e.service.save(as('MANAGER'), DRAFT, save(), NOW),
    ).rejects.toThrow('This draft has expired. Start a new one.');
  });

  it('writes step, data and a fresh idle expiry, guarded on scope and open state', async () => {
    const { service, prisma } = build();
    await service.save(
      as('MANAGER'),
      DRAFT,
      save({ a: 'x', b: undefined }),
      NOW,
    );
    expect(prisma.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: DRAFT }, MANAGER_SCOPE, openWhere(NOW)] },
      data: {
        step: 2,
        data: { a: 'x' },
        expiresAt: new Date(NOW.getTime() + VENDOR_DRAFT_IDLE_DAYS * DAY_MS),
      },
    });
  });

  it('409s when the draft stopped being open between the check and the write', async () => {
    const { service, prisma } = build();
    prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.save(as('MANAGER'), DRAFT, save(), NOW),
    ).rejects.toThrow('This draft is no longer open.');
  });

  it('404s outside scope before writing', async () => {
    const { service, prisma } = build(null);
    await expect(
      service.save(as('MANAGER'), DRAFT, save(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorDraftsService.issueLink', () => {
  it('returns the token once and stores only its hash, expiring after the link days', async () => {
    const { service, prisma } = build(
      row({ expiresAt: new Date(NOW.getTime() + 30 * DAY_MS) }),
    );
    const res = await service.issueLink(as('MANAGER'), DRAFT, NOW);
    const call = prisma.vendorOnboardingDraft.updateMany.mock.calls[0]?.[0] as {
      data: { linkTokenHash: string; linkExpiresAt: Date };
    };
    expect(call.data.linkTokenHash).toBe(hashOnboardingToken(res.token));
    expect(call.data.linkTokenHash).not.toBe(res.token);
    expect(call.data.linkExpiresAt).toEqual(
      new Date(NOW.getTime() + VENDOR_DRAFT_LINK_DAYS * DAY_MS),
    );
  });

  it('clamps the link expiry to the draft expiry', async () => {
    const draftEnd = new Date(NOW.getTime() + 2 * DAY_MS);
    const { service, prisma } = build(row({ expiresAt: draftEnd }));
    await service.issueLink(as('MANAGER'), DRAFT, NOW);
    expect(
      prisma.vendorOnboardingDraft.updateMany.mock.calls[0]?.[0],
    ).toMatchObject({ data: { linkExpiresAt: draftEnd } });
  });

  it('a second link replaces the first', async () => {
    const { service, prisma } = build();
    const a = await service.issueLink(as('MANAGER'), DRAFT, NOW);
    const b = await service.issueLink(as('MANAGER'), DRAFT, NOW);
    expect(a.token).not.toBe(b.token);
    const hashes = prisma.vendorOnboardingDraft.updateMany.mock.calls.map(
      (c) => (c[0] as { data: { linkTokenHash: string } }).data.linkTokenHash,
    );
    expect(hashes).toEqual([
      hashOnboardingToken(a.token),
      hashOnboardingToken(b.token),
    ]);
  });

  it.each([
    ['submitted', { submittedAt: NOW }, 'This draft was already submitted.'],
    ['discarded', { discardedAt: NOW }, 'This draft was discarded.'],
    ['expired', { expiresAt: NOW }, 'This draft has expired. Start a new one.'],
  ])('409s a %s draft and writes no link', async (_n, over, msg) => {
    const { service, prisma } = build(row(over));
    await expect(service.issueLink(as('MANAGER'), DRAFT, NOW)).rejects.toThrow(
      msg,
    );
    expect(prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorDraftsService.revokeLink', () => {
  it('clears the hash and the expiry with the scope in the where', async () => {
    const { service, prisma } = build();
    await service.revokeLink(as('BOSS'), DRAFT, NOW);
    expect(prisma.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: DRAFT }, OWNER_SCOPE] },
      data: { linkTokenHash: null, linkExpiresAt: null },
    });
  });

  it('404s outside scope before it writes', async () => {
    const { service, prisma } = build(null);
    await expect(service.revokeLink(as('MANAGER'), DRAFT, NOW)).rejects.toThrow(
      'This draft was not found.',
    );
    expect(prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorDraftsService.discard', () => {
  it('ends the draft and drops its data and link', async () => {
    const { service, prisma } = build();
    await service.discard(as('MANAGER'), DRAFT, NOW);
    expect(prisma.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: DRAFT }, MANAGER_SCOPE, openWhere(NOW)] },
      data: {
        discardedAt: NOW,
        data: {},
        linkTokenHash: null,
        linkExpiresAt: null,
      },
    });
  });

  it('a second discard is a 409', async () => {
    const { service } = build(row({ discardedAt: NOW }));
    await expect(service.discard(as('MANAGER'), DRAFT, NOW)).rejects.toThrow(
      'This draft was discarded.',
    );
  });
});

describe('VendorDraftsService.resume', () => {
  const token = newOnboardingToken();

  it('404s a malformed token without querying', async () => {
    const { service, prisma } = build();
    const err = await service
      .resume(as('MANAGER'), 'short', NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(LINK_NOT_AVAILABLE);
    expect(prisma.vendorOnboardingDraft.findFirst).not.toHaveBeenCalled();
  });

  it('matches the hash, a link not yet expired, the caller’s scope and an open draft', async () => {
    const { service, prisma } = build();
    const res = await service.resume(as('MANAGER'), token, NOW);
    expect(prisma.vendorOnboardingDraft.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { linkTokenHash: hashOnboardingToken(token) },
          { linkExpiresAt: { gt: NOW } },
          MANAGER_SCOPE,
          openWhere(NOW),
        ],
      },
      select: expect.any(Object) as unknown,
    });
    expect(res.id).toBe(DRAFT);
  });

  it('gives the same 404 for an unknown, expired, ended or someone else’s draft', async () => {
    const { service } = build(null);
    const err = await service
      .resume(as('MANAGER'), token, NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(LINK_NOT_AVAILABLE);
  });
});

describe('VendorDraftsService.submit', () => {
  const body = { name: 'Deepa Staffing' } as unknown as SubmitVendorDraftDto;

  it('checks the draft is open first and creates no vendor for an ended draft', async () => {
    const { service, vendors } = build(row({ submittedAt: NOW }));
    await expect(
      service.submit(as('MANAGER'), DRAFT, body, NOW),
    ).rejects.toThrow('This draft was already submitted.');
    expect(vendors.create).not.toHaveBeenCalled();
  });

  it('404s outside scope and creates no vendor', async () => {
    const { service, vendors } = build(null);
    await expect(
      service.submit(as('MANAGER'), DRAFT, body, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(vendors.create).not.toHaveBeenCalled();
  });

  it('ends the draft inside the vendor transaction with the vendor id and cleared data and link', async () => {
    const { service, tx, vendors } = build();
    const res = await service.submit(as('BOSS'), DRAFT, body, NOW);
    expect(vendors.create).toHaveBeenCalledWith(
      as('BOSS'),
      body,
      expect.any(Function),
    );
    expect(tx.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: DRAFT }, OWNER_SCOPE, openWhere(NOW)] },
      data: {
        submittedAt: NOW,
        vendorId: VENDOR,
        data: {},
        linkTokenHash: null,
        linkExpiresAt: null,
      },
    });
    expect(res.id).toBe(VENDOR);
  });

  it('409s inside the transaction when the draft lost a race, so the vendor rolls back', async () => {
    const { service, tx } = build();
    tx.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 0 });
    const err = await service
      .submit(as('MANAGER'), DRAFT, body, NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe(
      'This draft is no longer open.',
    );
  });
});
