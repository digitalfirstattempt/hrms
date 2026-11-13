import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { VendorIdentityField } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assertVendorApproved,
  VendorVerificationService,
} from './vendor-verification.service.js';
import type { VendorIdentityService } from './vendor-identity.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = { id: id(1), role: 'BOSS' as const, agencyId: id(900) };
const MANAGER = { id: id(2), role: 'MANAGER' as const, agencyId: id(900) };
const VENDOR = id(10);
const PAGE = { page: 1, pageSize: 10 } as never;

const ALL_FREELANCER: VendorIdentityField[] = [
  'AADHAAR',
  'PAN',
  'BANK_ACCOUNT',
  'BANK_NAME',
  'IFSC',
  'ACCOUNT_HOLDER_NAME',
];

describe('assertVendorApproved', () => {
  it('passes for an approved vendor only', async () => {
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({ verificationStatus: 'APPROVED' })
      .mockResolvedValueOnce({ verificationStatus: 'IN_VERIFICATION' })
      .mockResolvedValueOnce(null);
    const db = { vendor: { findUnique } } as never;
    await expect(assertVendorApproved(db, VENDOR)).resolves.toBeUndefined();
    await expect(assertVendorApproved(db, VENDOR)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(assertVendorApproved(db, VENDOR)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('VendorVerificationService', () => {
  let vendor: Record<string, ReturnType<typeof vi.fn>>;
  let step: Record<string, ReturnType<typeof vi.fn>>;
  let event: Record<string, ReturnType<typeof vi.fn>>;
  let docRequest: { count: ReturnType<typeof vi.fn> };
  let queryRaw: ReturnType<typeof vi.fn>;
  let filled: ReturnType<typeof vi.fn>;
  let service: VendorVerificationService;

  const locked = (
    status: string,
    type: 'FREELANCER' | 'AGENCY' = 'FREELANCER',
  ) =>
    queryRaw.mockResolvedValue([
      { verificationStatus: status, vendorType: type },
    ]);

  beforeEach(() => {
    vendor = {
      findFirst: vi.fn().mockResolvedValue({ id: VENDOR }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        vendorType: 'FREELANCER',
        registrationSource: 'STAFF',
        verificationStatus: 'IN_VERIFICATION',
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    step = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(3),
      upsert: vi.fn().mockResolvedValue({}),
    };
    event = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    };
    docRequest = { count: vi.fn().mockResolvedValue(0) };
    queryRaw = vi.fn();
    locked('IN_VERIFICATION');
    filled = vi.fn().mockResolvedValue(new Set(ALL_FREELANCER));
    const tx = {
      vendor,
      vendorVerificationStep: step,
      vendorVerificationEvent: event,
      vendorDocumentRequest: docRequest,
      vendorIdentity: {},
      $queryRaw: queryRaw,
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new VendorVerificationService(
      prisma as unknown as PrismaService,
      { filled } as unknown as VendorIdentityService,
    );
  });

  describe('read', () => {
    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.read(MANAGER, VENDOR)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('shows pending steps with what is missing, and no approval yet', async () => {
      filled.mockResolvedValue(new Set<VendorIdentityField>());
      const out = await service.read(OWNER, VENDOR);
      expect(out.steps.map((s) => s.status)).toEqual([
        'PENDING',
        'PENDING',
        'PENDING',
      ]);
      expect(out.steps[0]?.missing.length).toBeGreaterThan(0);
      expect(out.canApprove).toBe(false);
    });

    it('allows approval when every step is verified and the review is open', async () => {
      step.findMany.mockResolvedValue(
        ['IDENTITY', 'TAX', 'BANK'].map((s) => ({
          step: s,
          status: 'VERIFIED',
          note: null,
          decidedAt: new Date('2026-11-01T00:00:00Z'),
          decidedBy: { id: id(1), name: 'Deepa' },
        })),
      );
      const out = await service.read(OWNER, VENDOR);
      expect(out.canApprove).toBe(true);
      expect(out.steps[0]?.decidedAt).toBe('2026-11-01T00:00:00.000Z');
    });

    it('does not allow approval of an already approved vendor', async () => {
      vendor.findUniqueOrThrow.mockResolvedValue({
        vendorType: 'FREELANCER',
        registrationSource: 'STAFF',
        verificationStatus: 'APPROVED',
      });
      step.findMany.mockResolvedValue(
        ['IDENTITY', 'TAX', 'BANK'].map((s) => ({
          step: s,
          status: 'VERIFIED',
          note: null,
          decidedAt: null,
          decidedBy: null,
        })),
      );
      expect((await service.read(OWNER, VENDOR)).canApprove).toBe(false);
    });
  });

  describe('events', () => {
    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.events(MANAGER, VENDOR, PAGE),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lists events with ISO times', async () => {
      event.findMany.mockResolvedValue([
        { id: id(70), createdAt: new Date('2026-11-01T00:00:00Z') },
      ]);
      event.count.mockResolvedValue(1);
      const page = await service.events(OWNER, VENDOR, PAGE);
      expect(page.items[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
      expect(page.total).toBe(1);
    });
  });

  describe('decide', () => {
    it('needs a note to fail a step', async () => {
      await expect(
        service.decide(OWNER, VENDOR, { step: 'TAX', result: 'FAILED' }),
      ).rejects.toThrow(/note that says why/);
    });

    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.decide(MANAGER, VENDOR, { step: 'TAX', result: 'VERIFIED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 when the vendor is archived under the lock', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(
        service.decide(OWNER, VENDOR, { step: 'TAX', result: 'VERIFIED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses once the review is decided', async () => {
      locked('APPROVED');
      await expect(
        service.decide(OWNER, VENDOR, { step: 'TAX', result: 'VERIFIED' }),
      ).rejects.toThrow(/already decided/);
    });

    it('names what is missing before a step can be verified', async () => {
      filled.mockResolvedValue(new Set<VendorIdentityField>());
      await expect(
        service.decide(OWNER, VENDOR, { step: 'TAX', result: 'VERIFIED' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('starts the review on the first decision of a pending vendor', async () => {
      locked('PENDING_REVIEW');
      await service.decide(OWNER, VENDOR, { step: 'TAX', result: 'VERIFIED' });
      expect(vendor.update).toHaveBeenCalledWith({
        where: { id: VENDOR },
        data: { verificationStatus: 'IN_VERIFICATION' },
      });
      const kinds = event.create.mock.calls.map(
        (c) => (c[0] as { data: { kind: string } }).data.kind,
      );
      expect(kinds).toEqual(['STARTED', 'STEP_VERIFIED']);
    });

    it('records a failed step without checking the fields on file', async () => {
      await service.decide(OWNER, VENDOR, {
        step: 'BANK',
        result: 'FAILED',
        note: 'Name mismatch',
      });
      expect(filled).toHaveBeenCalledTimes(1); // only the view reads it
      expect(vendor.update).not.toHaveBeenCalled();
      const arg = event.create.mock.calls[0]?.[0] as {
        data: { kind: string; reason: string };
      };
      expect(arg.data).toMatchObject({
        kind: 'STEP_FAILED',
        reason: 'Name mismatch',
      });
    });

    it('stores a verified step with no note as null', async () => {
      await service.decide(OWNER, VENDOR, { step: 'TAX', result: 'VERIFIED' });
      const arg = step.upsert.mock.calls[0]?.[0] as {
        create: { note: null };
      };
      expect(arg.create.note).toBeNull();
    });
  });

  describe('approve', () => {
    it('refuses a decided review', async () => {
      locked('REJECTED');
      await expect(service.approve(OWNER, VENDOR, null)).rejects.toThrow(
        /already decided/,
      );
    });

    it('needs every step verified', async () => {
      step.count.mockResolvedValue(2);
      await expect(service.approve(OWNER, VENDOR, null)).rejects.toThrow(
        /Verify every step/,
      );
    });

    it('needs the open document requests closed', async () => {
      docRequest.count.mockResolvedValue(1);
      await expect(service.approve(OWNER, VENDOR, null)).rejects.toThrow(
        /open document request/,
      );
    });

    it('approves and logs from the status it read', async () => {
      await service.approve(OWNER, VENDOR, 'All good');
      const arg = event.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).toMatchObject({
        kind: 'APPROVED',
        fromStatus: 'IN_VERIFICATION',
        toStatus: 'APPROVED',
        reason: 'All good',
      });
    });

    it('is a conflict when the status moved under us', async () => {
      vendor.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.approve(OWNER, VENDOR, null)).rejects.toThrow(
        /changed. Reload/,
      );
    });
  });

  describe('reject', () => {
    it('refuses a decided review', async () => {
      locked('APPROVED');
      await expect(
        service.reject(OWNER, VENDOR, { reason: 'No' }),
      ).rejects.toThrow(/already decided/);
    });

    it('rejects with the reason', async () => {
      await service.reject(OWNER, VENDOR, { reason: 'Fake documents' });
      const arg = event.create.mock.calls[0]?.[0] as {
        data: { kind: string; reason: string };
      };
      expect(arg.data).toMatchObject({
        kind: 'REJECTED',
        reason: 'Fake documents',
      });
    });
  });

  describe('reopen', () => {
    it('refuses a review that is still open', async () => {
      await expect(
        service.reopen(OWNER, VENDOR, { reason: 'x' }),
      ).rejects.toThrow(/approved or rejected/);
    });

    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.reopen(MANAGER, VENDOR, { reason: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('puts an approved vendor back to pending review', async () => {
      locked('APPROVED');
      await service.reopen(OWNER, VENDOR, { reason: 'New documents' });
      const arg = event.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).toMatchObject({
        kind: 'REOPENED',
        fromStatus: 'APPROVED',
        toStatus: 'PENDING_REVIEW',
      });
    });
  });
});
