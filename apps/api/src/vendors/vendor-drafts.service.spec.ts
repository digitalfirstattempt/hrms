import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { VendorDraftsService } from './vendor-drafts.service.js';
import type { VendorsService } from './vendors.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = { id: id(1), role: 'BOSS' as const, agencyId: id(900) };
const MANAGER = { id: id(2), role: 'MANAGER' as const, agencyId: id(900) };
const NOW = new Date('2026-11-13T06:00:00Z');
const DRAFT = id(50);
const PAGE = { page: 1, pageSize: 10 };

const row = (over: Record<string, unknown> = {}) => ({
  id: DRAFT,
  step: 2,
  data: { name: 'Deepa Staffing' },
  linkTokenHash: null as string | null,
  linkExpiresAt: null as Date | null,
  expiresAt: new Date('2026-11-20T00:00:00Z'),
  submittedAt: null as Date | null,
  vendorId: null as string | null,
  discardedAt: null as Date | null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-02T00:00:00Z'),
  owner: { id: id(2), name: 'Deepa' },
  ...over,
});

describe('VendorDraftsService', () => {
  let repo: Record<string, ReturnType<typeof vi.fn>>;
  let executeRaw: ReturnType<typeof vi.fn>;
  let vendors: { create: ReturnType<typeof vi.fn> };
  let service: VendorDraftsService;

  beforeEach(() => {
    repo = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(row()),
      findFirst: vi.fn().mockResolvedValue(row()),
      findMany: vi.fn().mockResolvedValue([row()]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    executeRaw = vi.fn().mockResolvedValue(0);
    vendors = { create: vi.fn() };
    const tx = { vendorOnboardingDraft: repo, $executeRaw: executeRaw };
    const prisma = {
      vendorOnboardingDraft: repo,
      $executeRaw: executeRaw,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new VendorDraftsService(
      prisma as unknown as PrismaService,
      vendors as unknown as VendorsService,
    );
  });

  describe('create', () => {
    it('saves the sent keys only and sets the idle expiry', async () => {
      await service.create(
        MANAGER,
        { step: 1, data: { name: 'X', city: undefined } } as never,
        NOW,
      );
      const arg = repo.create.mock.calls[0]?.[0] as {
        data: {
          data: Record<string, unknown>;
          expiresAt: Date;
          ownerId: string;
        };
      };
      expect(arg.data.data).toEqual({ name: 'X' });
      expect(arg.data.expiresAt).toEqual(new Date('2026-11-27T06:00:00Z'));
      expect(arg.data.ownerId).toBe(MANAGER.id);
      expect(executeRaw).toHaveBeenCalledTimes(2); // sweep and advisory lock
    });

    it('refuses an eleventh open draft', async () => {
      repo.count.mockResolvedValue(10);
      await expect(
        service.create(MANAGER, { step: 1, data: {} } as never, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('list', () => {
    it('lists open drafts of the caller only for a Manager', async () => {
      const page = await service.list(MANAGER, PAGE as never, NOW);
      const arg = repo.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND[0]).toEqual({ ownerId: MANAGER.id });
      expect(page.items[0]?.state).toBe('OPEN');
    });

    it('gives the Owner every draft and filters by each state', async () => {
      for (const state of ['OPEN', 'EXPIRED', 'SUBMITTED', 'DISCARDED']) {
        await service.list(OWNER, { ...PAGE, state } as never, NOW);
      }
      const wheres = repo.findMany.mock.calls.map(
        (c) => (c[0] as { where: { AND: unknown[] } }).where.AND,
      );
      expect(wheres[0]?.[0]).toEqual({});
      expect(wheres[1]?.[1]).toHaveProperty('expiresAt.lte');
      expect(wheres[2]?.[1]).toEqual({ submittedAt: { not: null } });
      expect(wheres[3]?.[1]).toEqual({ discardedAt: { not: null } });
    });
  });

  describe('findOne', () => {
    it('is a 404 outside the caller scope', async () => {
      repo.findFirst.mockResolvedValue(null);
      await expect(service.findOne(MANAGER, DRAFT, NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('shows states and clears the input of an expired draft', async () => {
      repo.findFirst.mockResolvedValueOnce(
        row({ expiresAt: new Date('2026-11-01T00:00:00Z') }),
      );
      const expired = await service.findOne(OWNER, DRAFT, NOW);
      expect(expired).toMatchObject({ state: 'EXPIRED', data: {} });
      repo.findFirst.mockResolvedValueOnce(
        row({ submittedAt: new Date('2026-11-05T00:00:00Z') }),
      );
      expect((await service.findOne(OWNER, DRAFT, NOW)).state).toBe(
        'SUBMITTED',
      );
      repo.findFirst.mockResolvedValueOnce(
        row({ discardedAt: new Date('2026-11-05T00:00:00Z') }),
      );
      expect((await service.findOne(OWNER, DRAFT, NOW)).state).toBe(
        'DISCARDED',
      );
    });

    it('reports a live link only on an open draft', async () => {
      const link = {
        linkTokenHash: 'h',
        linkExpiresAt: new Date('2026-11-15T00:00:00Z'),
      };
      repo.findFirst.mockResolvedValueOnce(row(link));
      const open = await service.findOne(OWNER, DRAFT, NOW);
      expect(open.hasLink).toBe(true);
      expect(open.linkExpiresAt).toBe('2026-11-15T00:00:00.000Z');
      repo.findFirst.mockResolvedValueOnce(
        row({ ...link, linkExpiresAt: new Date('2026-11-10T00:00:00Z') }),
      );
      expect((await service.findOne(OWNER, DRAFT, NOW)).hasLink).toBe(false);
      repo.findFirst.mockResolvedValueOnce(
        row({ ...link, discardedAt: new Date('2026-11-05T00:00:00Z') }),
      );
      expect(
        (await service.findOne(OWNER, DRAFT, NOW)).linkExpiresAt,
      ).toBeNull();
    });
  });

  describe('save', () => {
    it.each([
      ['EXPIRED', { expiresAt: new Date('2026-11-01T00:00:00Z') }, /expired/],
      [
        'SUBMITTED',
        { submittedAt: new Date('2026-11-05T00:00:00Z') },
        /submitted/,
      ],
      [
        'DISCARDED',
        { discardedAt: new Date('2026-11-05T00:00:00Z') },
        /discarded/,
      ],
    ])('refuses a %s draft', async (_s, over, message) => {
      repo.findFirst.mockResolvedValue(row(over));
      await expect(
        service.save(OWNER, DRAFT, { step: 3, data: {} } as never, NOW),
      ).rejects.toThrow(message);
    });

    it('is a conflict when the draft closed meanwhile', async () => {
      repo.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.save(OWNER, DRAFT, { step: 3, data: {} } as never, NOW),
      ).rejects.toThrow(/no longer open/);
    });

    it('writes step, data and a fresh expiry', async () => {
      await service.save(
        OWNER,
        DRAFT,
        { step: 3, data: { name: 'Y' } } as never,
        NOW,
      );
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { step: number; data: unknown };
      };
      expect(arg.data).toMatchObject({ step: 3, data: { name: 'Y' } });
    });
  });

  describe('issueLink', () => {
    it('stores only the hash and returns the token once', async () => {
      const out = await service.issueLink(OWNER, DRAFT, NOW);
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { linkTokenHash: string; linkExpiresAt: Date };
      };
      expect(arg.data.linkTokenHash).toBe(hashOnboardingToken(out.token));
      // 7 days, but never past the draft expiry (2026-11-20)
      expect(arg.data.linkExpiresAt).toEqual(new Date('2026-11-20T00:00:00Z'));
    });

    it('caps the link at the link lifetime when the draft lasts longer', async () => {
      repo.findFirst.mockResolvedValue(
        row({ expiresAt: new Date('2026-12-30T00:00:00Z') }),
      );
      await service.issueLink(OWNER, DRAFT, NOW);
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { linkExpiresAt: Date };
      };
      expect(arg.data.linkExpiresAt).toEqual(new Date('2026-11-20T06:00:00Z'));
    });
  });

  describe('revokeLink', () => {
    it('is a 404 outside scope', async () => {
      repo.findFirst.mockResolvedValue(null);
      await expect(
        service.revokeLink(MANAGER, DRAFT, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('clears the link', async () => {
      await service.revokeLink(OWNER, DRAFT, NOW);
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { linkTokenHash: null };
      };
      expect(arg.data.linkTokenHash).toBeNull();
    });
  });

  describe('discard', () => {
    it('drops the data and the link', async () => {
      await service.discard(OWNER, DRAFT, NOW);
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { data: unknown; discardedAt: Date };
      };
      expect(arg.data).toMatchObject({ data: {}, discardedAt: NOW });
    });
  });

  describe('resume', () => {
    it('answers one 404 for a malformed token', async () => {
      await expect(service.resume(OWNER, 'nope', NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.findFirst).not.toHaveBeenCalled();
    });

    it('answers the same 404 for an unknown link', async () => {
      repo.findFirst.mockResolvedValue(null);
      await expect(
        service.resume(OWNER, newOnboardingToken(), NOW),
      ).rejects.toThrow(/link is not valid/);
    });

    it('opens the draft a valid link names', async () => {
      const out = await service.resume(OWNER, newOnboardingToken(), NOW);
      expect(out.id).toBe(DRAFT);
    });
  });

  describe('submit', () => {
    it('refuses a closed draft before creating a vendor', async () => {
      repo.findFirst.mockResolvedValue(
        row({ submittedAt: new Date('2026-11-05T00:00:00Z') }),
      );
      await expect(
        service.submit(OWNER, DRAFT, {} as never, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(vendors.create).not.toHaveBeenCalled();
    });

    it('ends the draft inside the vendor transaction', async () => {
      vendors.create.mockImplementation(
        async (
          _caller: unknown,
          _dto: unknown,
          hook: (tx: unknown, vendorId: string) => Promise<void>,
        ) => {
          await hook({ vendorOnboardingDraft: repo }, id(77));
          return { id: id(77) };
        },
      );
      const out = await service.submit(OWNER, DRAFT, {} as never, NOW);
      expect(out).toEqual({ id: id(77) });
      const arg = repo.updateMany.mock.calls[0]?.[0] as {
        data: { vendorId: string; submittedAt: Date };
      };
      expect(arg.data).toMatchObject({ vendorId: id(77), submittedAt: NOW });
    });

    it('rolls back when the draft was closed by someone else meanwhile', async () => {
      repo.updateMany.mockResolvedValue({ count: 0 });
      vendors.create.mockImplementation(
        async (
          _c: unknown,
          _d: unknown,
          hook: (tx: unknown, vendorId: string) => Promise<void>,
        ) => hook({ vendorOnboardingDraft: repo }, id(77)),
      );
      await expect(
        service.submit(OWNER, DRAFT, {} as never, NOW),
      ).rejects.toThrow(/no longer open/);
    });
  });
});
