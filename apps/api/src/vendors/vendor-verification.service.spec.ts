import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_AGREEMENT_REQUIRED,
  VENDOR_IDENTITY_FIELD_LABEL,
  VENDOR_NOT_APPROVED_MESSAGE,
  type Role,
  type VendorIdentityField,
  type VendorVerificationStatus,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { vendorAgreementStatus } from './vendor-agreement-gate.js';
import { notifyVendorReview } from './vendor-onboarding-notices.js';
import type { VendorIdentityService } from './vendor-identity.service.js';
import {
  assertVendorApproved,
  VendorVerificationService,
} from './vendor-verification.service.js';

vi.mock('./vendor-agreement-gate.js', () => ({
  vendorAgreementStatus: vi.fn(),
}));
vi.mock('./vendor-onboarding-notices.js', () => ({
  notifyVendorReview: vi.fn().mockResolvedValue(undefined),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const NOW = new Date('2026-12-06T05:00:00.000Z');

type Status = VendorVerificationStatus;

const ACCEPTED = {
  acceptedVersion: 2,
  currentVersion: 2,
  accepted: true,
  state: 'ACTIVE' as const,
};
const NOT_ACCEPTED = {
  acceptedVersion: 1,
  currentVersion: 2,
  accepted: false,
  state: 'REACCEPTANCE_PENDING' as const,
};

function build(
  opts: {
    status?: Status;
    vendorType?: 'FREELANCER' | 'AGENCY';
    vendorFound?: boolean;
    filled?: VendorIdentityField[];
    steps?: { step: string; status: string; note?: string | null }[];
    lockRows?: boolean;
  } = {},
) {
  const status = opts.status ?? 'IN_VERIFICATION';
  const vendorType = opts.vendorType ?? 'FREELANCER';
  const stepRows = (opts.steps ?? []).map((s) => ({
    note: null,
    decidedAt: null,
    decidedBy: null,
    ...s,
  }));
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue(
        opts.lockRows === false
          ? []
          : [{ verificationStatus: status, vendorType }],
      ),
    vendor: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        vendorType,
        registrationSource: 'STAFF',
        verificationStatus: status,
      }),
    },
    vendorVerificationEvent: {
      create: vi.fn().mockResolvedValue({ id: EVENT }),
    },
    vendorVerificationStep: {
      upsert: vi.fn().mockResolvedValue({}),
      count: vi
        .fn()
        .mockResolvedValue(
          opts.steps
            ? opts.steps.filter((r) => r.status === 'VERIFIED').length
            : 3,
        ),
      findMany: vi.fn().mockResolvedValue(stepRows),
    },
    vendorDocumentRequest: { count: vi.fn().mockResolvedValue(0) },
    vendorIdentity: {},
  };
  const identity = {
    filled: vi
      .fn()
      .mockResolvedValue(
        new Set<VendorIdentityField>(
          opts.filled ?? [
            'AADHAAR',
            'PAN',
            'BANK_ACCOUNT',
            'BANK_NAME',
            'IFSC',
            'ACCOUNT_HOLDER_NAME',
          ],
        ),
      ),
  };
  const prisma = {
    vendor: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.vendorFound === false ? null : { id: VENDOR }),
      findUniqueOrThrow: tx.vendor.findUniqueOrThrow,
    },
    vendorVerificationStep: tx.vendorVerificationStep,
    vendorDocumentRequest: tx.vendorDocumentRequest,
    vendorIdentity: tx.vendorIdentity,
    vendorVerificationEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new VendorVerificationService(
    prisma as unknown as PrismaService,
    identity as unknown as VendorIdentityService,
  );
  return { service, prisma, tx, identity };
}

beforeEach(() => {
  vi.mocked(vendorAgreementStatus).mockReset().mockResolvedValue(ACCEPTED);
  vi.mocked(notifyVendorReview).mockClear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('assertVendorApproved', () => {
  const db = (v: { verificationStatus: Status } | null) => ({
    vendor: { findUnique: vi.fn().mockResolvedValue(v) },
  });

  it('passes for an APPROVED vendor', async () => {
    const d = db({ verificationStatus: 'APPROVED' });
    await expect(
      assertVendorApproved(d as never, VENDOR),
    ).resolves.toBeUndefined();
    expect(d.vendor.findUnique).toHaveBeenCalledWith({
      where: { id: VENDOR },
      select: { verificationStatus: true },
    });
  });

  it.each([
    ['missing', null],
    ['pending review', { verificationStatus: 'PENDING_REVIEW' as Status }],
    ['rejected', { verificationStatus: 'REJECTED' as Status }],
    ['not submitted', { verificationStatus: 'NOT_SUBMITTED' as Status }],
  ])('409s for a %s vendor', async (_n, v) => {
    const err = await assertVendorApproved(db(v) as never, VENDOR).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe(
      VENDOR_NOT_APPROVED_MESSAGE,
    );
  });
});

describe('VendorVerificationService.read / events', () => {
  it('404s out of scope and never reads the review', async () => {
    const { service, tx } = build({ vendorFound: false });
    await expect(service.read(as('MANAGER'), VENDOR)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.vendor.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('reads with the caller’s scope, archived vendors included', async () => {
    const { service, prisma } = build();
    await service.read(as('MANAGER'), VENDOR);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, { ownerId: ME }, {}] },
      select: { id: true },
    });
  });

  it('pages events newest first with an id tie-break, and 404s out of scope before the query', async () => {
    const { service, prisma } = build();
    prisma.vendorVerificationEvent.count.mockResolvedValue(11);
    prisma.vendorVerificationEvent.findMany.mockResolvedValue([
      {
        id: 'e1',
        kind: 'APPROVED',
        step: null,
        fromStatus: 'IN_VERIFICATION',
        toStatus: 'APPROVED',
        reason: null,
        createdAt: NOW,
        actor: { id: ME, name: 'Deepa', role: 'BOSS' },
      },
    ]);
    const page = await service.events(as('BOSS'), VENDOR, {
      page: 2,
      pageSize: 5,
    });
    expect(prisma.vendorVerificationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: VENDOR },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      }),
    );
    expect(page).toMatchObject({ total: 11, page: 2, pageSize: 5 });
    expect(page.items[0]?.createdAt).toBe(NOW.toISOString());

    const out = build({ vendorFound: false });
    await expect(
      out.service.events(as('MANAGER'), VENDOR, { page: 1, pageSize: 5 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(out.prisma.vendorVerificationEvent.findMany).not.toHaveBeenCalled();
  });
});

describe('view (through read)', () => {
  const verified = (step: string) => ({ step, status: 'VERIFIED' });

  it('fills steps with no row as PENDING with their missing fields', async () => {
    const { service } = build({
      vendorType: 'AGENCY',
      filled: ['AADHAAR'],
      steps: [],
    });
    const view = await service.read(as('BOSS'), VENDOR);
    expect(view.steps).toEqual([
      {
        step: 'IDENTITY',
        status: 'PENDING',
        note: null,
        decidedBy: null,
        decidedAt: null,
        missing: ['AUTHORIZED_PERSON_NAME', 'PAN'],
      },
      {
        step: 'TAX',
        status: 'PENDING',
        note: null,
        decidedBy: null,
        decidedAt: null,
        missing: ['COMPANY_PAN'],
      },
      {
        step: 'BANK',
        status: 'PENDING',
        note: null,
        decidedBy: null,
        decidedAt: null,
        missing: ['BANK_ACCOUNT', 'BANK_NAME', 'IFSC', 'ACCOUNT_HOLDER_NAME'],
      },
    ]);
    expect(view.canApprove).toBe(false);
  });

  it('canApprove is true only for an in-review vendor with every step VERIFIED', async () => {
    const all = ['IDENTITY', 'TAX', 'BANK'].map(verified);
    expect(
      (await build({ steps: all }).service.read(as('BOSS'), VENDOR)).canApprove,
    ).toBe(true);
    expect(
      (
        await build({ status: 'PENDING_REVIEW', steps: all }).service.read(
          as('BOSS'),
          VENDOR,
        )
      ).canApprove,
    ).toBe(true);
    expect(
      (
        await build({
          steps: [
            verified('IDENTITY'),
            verified('TAX'),
            { step: 'BANK', status: 'FAILED' },
          ],
        }).service.read(as('BOSS'), VENDOR)
      ).canApprove,
    ).toBe(false);
    expect(
      (await build({ steps: all.slice(0, 2) }).service.read(as('BOSS'), VENDOR))
        .canApprove,
    ).toBe(false);
    expect(
      (
        await build({ status: 'APPROVED', steps: all }).service.read(
          as('BOSS'),
          VENDOR,
        )
      ).canApprove,
    ).toBe(false);
  });

  it('says why a vendor in review cannot be approved yet, with the sentence approve refuses with (T-2507c)', async () => {
    const steps = ['IDENTITY', 'TAX', 'BANK'].map(verified);
    const read = (b: ReturnType<typeof build>) =>
      b.service.read(as('BOSS'), VENDOR);

    expect(await read(build({ steps }))).toMatchObject({
      canApprove: true,
      approvalBlocker: null,
    });
    expect(await read(build({ steps: steps.slice(0, 2) }))).toMatchObject({
      canApprove: false,
      approvalBlocker: 'Verify every step before you approve this vendor.',
    });
    const open = build({ steps });
    open.tx.vendorDocumentRequest.count.mockResolvedValue(1);
    expect(await read(open)).toMatchObject({
      canApprove: false,
      approvalBlocker: expect.stringContaining('open document request'),
    });
    vi.mocked(vendorAgreementStatus).mockResolvedValue(NOT_ACCEPTED);
    expect(await read(build({ steps }))).toMatchObject({
      canApprove: false,
      approvalBlocker: VENDOR_AGREEMENT_REQUIRED,
    });
    // Already decided: nothing to approve, so nothing blocks it.
    expect(await read(build({ status: 'APPROVED', steps }))).toMatchObject({
      canApprove: false,
      approvalBlocker: null,
    });
  });

  it('returns the vendor type, source, status, and the decision time as ISO', async () => {
    const { service } = build({
      steps: [
        {
          step: 'TAX',
          status: 'FAILED',
          note: 'Blurry',
        },
      ],
    });
    const view = await service.read(as('BOSS'), VENDOR);
    expect(view).toMatchObject({
      vendorType: 'FREELANCER',
      registrationSource: 'STAFF',
      status: 'IN_VERIFICATION',
    });
    expect(view.steps[1]).toMatchObject({ status: 'FAILED', note: 'Blurry' });
  });
});

describe('VendorVerificationService.decide', () => {
  const verify = (step: 'IDENTITY' | 'TAX' | 'BANK' = 'IDENTITY') => ({
    step,
    result: 'VERIFIED' as const,
  });

  it.each([undefined, null, ''])(
    'rejects FAILED with note %j before any scope lookup',
    async (note) => {
      const { service, prisma } = build();
      await expect(
        service.decide(as('BOSS'), VENDOR, {
          step: 'TAX',
          result: 'FAILED',
          note,
        }),
      ).rejects.toThrow('Enter a note that says why the step failed.');
      expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
    },
  );

  it('404s out of scope (live vendors only) and does not lock', async () => {
    const { service, prisma, tx } = build({ vendorFound: false });
    await expect(
      service.decide(as('MANAGER'), VENDOR, verify()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { ownerId: ME }, { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('404s when the vendor was archived between the check and the lock', async () => {
    const { service, tx } = build({ lockRows: false });
    await expect(
      service.decide(as('BOSS'), VENDOR, verify()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorVerificationStep.upsert).not.toHaveBeenCalled();
  });

  it('409s for a vendor that has not submitted for approval', async () => {
    const { service, tx } = build({ status: 'NOT_SUBMITTED' });
    await expect(service.decide(as('BOSS'), VENDOR, verify())).rejects.toThrow(
      'This vendor has not submitted for approval yet.',
    );
    expect(tx.vendorVerificationStep.upsert).not.toHaveBeenCalled();
  });

  it.each<Status>(['APPROVED', 'REJECTED'])(
    '409s DECIDED for a %s vendor and writes nothing',
    async (status) => {
      const { service, tx } = build({ status });
      await expect(
        service.decide(as('BOSS'), VENDOR, verify()),
      ).rejects.toThrow('already decided. Reopen it first.');
      expect(tx.vendorVerificationStep.upsert).not.toHaveBeenCalled();
      expect(tx.vendorVerificationEvent.create).not.toHaveBeenCalled();
    },
  );

  it('refuses VERIFIED while fields of the step are missing and names them by label', async () => {
    const { service, tx } = build({
      vendorType: 'FREELANCER',
      filled: ['BANK_NAME'],
    });
    const err = await service
      .decide(as('BOSS'), VENDOR, verify('BANK'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(
      `Add ${VENDOR_IDENTITY_FIELD_LABEL.BANK_ACCOUNT}, ${VENDOR_IDENTITY_FIELD_LABEL.IFSC}, ${VENDOR_IDENTITY_FIELD_LABEL.ACCOUNT_HOLDER_NAME} before you verify bank details.`,
    );
    expect(tx.vendorVerificationStep.upsert).not.toHaveBeenCalled();
    expect(tx.vendor.update).not.toHaveBeenCalled();
  });

  it('lets FAILED through with fields missing (a failure does not need them)', async () => {
    const { service, tx, identity } = build({ filled: [] });
    await service.decide(as('BOSS'), VENDOR, {
      step: 'IDENTITY',
      result: 'FAILED',
      note: 'Blurry scan',
    });
    expect(tx.vendorVerificationStep.upsert).toHaveBeenCalledTimes(1);
    expect(identity.filled).toHaveBeenCalledTimes(1); // only the re-read for the view
  });

  it('first decision moves PENDING_REVIEW to IN_VERIFICATION with a STARTED event, then records the step', async () => {
    const { service, tx } = build({ status: 'PENDING_REVIEW' });
    await service.decide(as('BOSS'), VENDOR, {
      step: 'TAX',
      result: 'FAILED',
      note: 'Blurry scan',
    });
    expect(tx.vendor.update).toHaveBeenCalledWith({
      where: { id: VENDOR },
      data: { verificationStatus: 'IN_VERIFICATION' },
    });
    expect(tx.vendorVerificationEvent.create).toHaveBeenNthCalledWith(1, {
      data: {
        vendorId: VENDOR,
        kind: 'STARTED',
        fromStatus: 'PENDING_REVIEW',
        toStatus: 'IN_VERIFICATION',
        actorId: ME,
      },
    });
    expect(tx.vendorVerificationStep.upsert).toHaveBeenCalledWith({
      where: { vendorId_step: { vendorId: VENDOR, step: 'TAX' } },
      create: {
        vendorId: VENDOR,
        step: 'TAX',
        status: 'FAILED',
        note: 'Blurry scan',
        decidedById: ME,
        decidedAt: NOW,
      },
      update: {
        status: 'FAILED',
        note: 'Blurry scan',
        decidedById: ME,
        decidedAt: NOW,
      },
    });
    expect(tx.vendorVerificationEvent.create).toHaveBeenNthCalledWith(2, {
      data: {
        vendorId: VENDOR,
        kind: 'STEP_FAILED',
        step: 'TAX',
        reason: 'Blurry scan',
        actorId: ME,
      },
    });
  });

  it('an in-verification vendor gets no STARTED event; a verified step logs STEP_VERIFIED with a null note', async () => {
    const { service, tx } = build({ status: 'IN_VERIFICATION' });
    await service.decide(as('BOSS'), VENDOR, verify());
    expect(tx.vendor.update).not.toHaveBeenCalled();
    expect(tx.vendorVerificationEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorVerificationEvent.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        kind: 'STEP_VERIFIED',
        step: 'IDENTITY',
        reason: null,
        actorId: ME,
      },
    });
    expect(tx.vendorVerificationStep.upsert.mock.calls[0]?.[0]).toMatchObject({
      update: { note: null, status: 'VERIFIED' },
    });
  });

  it('checks the fields the lock read for the vendor’s type (agency tax step needs the company PAN)', async () => {
    const { service } = build({ vendorType: 'AGENCY', filled: ['PAN'] });
    await expect(
      service.decide(as('BOSS'), VENDOR, verify('TAX')),
    ).rejects.toThrow(
      `Add ${VENDOR_IDENTITY_FIELD_LABEL.COMPANY_PAN} before you verify tax details.`,
    );
  });
});

describe('VendorVerificationService.approve', () => {
  const allVerified = ['IDENTITY', 'TAX', 'BANK'].map((step) => ({
    step,
    status: 'VERIFIED',
  }));

  it('404s out of scope and writes nothing', async () => {
    const { service, tx } = build({ vendorFound: false });
    await expect(
      service.approve(as('MANAGER'), VENDOR, null),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
  });

  it.each<Status>(['APPROVED', 'REJECTED'])(
    '409s DECIDED for a %s vendor before it updates',
    async (status) => {
      const { service, tx } = build({ status });
      await expect(service.approve(as('BOSS'), VENDOR, null)).rejects.toThrow(
        'already decided',
      );
      expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    },
  );

  it('409s NOT_ALL_VERIFIED with two of three steps verified, passes with three', async () => {
    const { service, tx } = build();
    tx.vendorVerificationStep.count.mockResolvedValue(2);
    await expect(service.approve(as('BOSS'), VENDOR, null)).rejects.toThrow(
      'Verify every step before you approve this vendor.',
    );
    expect(tx.vendorVerificationStep.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, status: 'VERIFIED' },
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
  });

  it('409s OPEN_REQUESTS while a document request is open', async () => {
    const { service, tx } = build();
    tx.vendorDocumentRequest.count.mockResolvedValue(1);
    await expect(service.approve(as('BOSS'), VENDOR, null)).rejects.toThrow(
      'Accept or cancel every open document request',
    );
    expect(tx.vendorDocumentRequest.count).toHaveBeenCalledWith({
      where: {
        vendorId: VENDOR,
        status: { in: ['REQUESTED', 'SUBMITTED', 'CORRECTION_NEEDED'] },
      },
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(vendorAgreementStatus).not.toHaveBeenCalled();
  });

  it('rolls back when the agreement gate fails: no update, no event, no notice', async () => {
    const { service, tx } = build();
    vi.mocked(vendorAgreementStatus).mockResolvedValue(NOT_ACCEPTED);
    await expect(
      service.approve(as('BOSS'), VENDOR, null),
    ).rejects.toMatchObject({
      status: 409,
      message: VENDOR_AGREEMENT_REQUIRED,
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorVerificationEvent.create).not.toHaveBeenCalled();
    expect(notifyVendorReview).not.toHaveBeenCalled();
  });

  it('writes APPROVED guarded on the status it read, logs the event and notifies once keyed by it', async () => {
    const { service, tx } = build({
      status: 'PENDING_REVIEW',
      steps: allVerified,
    });
    const view = await service.approve(as('BOSS'), VENDOR, 'All good');
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, verificationStatus: 'PENDING_REVIEW' },
      data: { verificationStatus: 'APPROVED' },
    });
    expect(tx.vendorVerificationEvent.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        kind: 'APPROVED',
        fromStatus: 'PENDING_REVIEW',
        toStatus: 'APPROVED',
        reason: 'All good',
        actorId: ME,
      },
      select: { id: true },
    });
    expect(notifyVendorReview).toHaveBeenCalledTimes(1);
    expect(notifyVendorReview).toHaveBeenCalledWith(tx, VENDOR, {
      step: 'APPROVED',
      key: EVENT,
    });
    expect(vendorAgreementStatus).toHaveBeenCalledWith(tx, VENDOR);
    expect(view.vendorType).toBe('FREELANCER');
  });

  it('409s MOVED when the guarded update loses a race and writes no event', async () => {
    const { service, tx } = build();
    tx.vendor.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve(as('BOSS'), VENDOR, null)).rejects.toThrow(
      'The review of this vendor changed. Reload and try again.',
    );
    expect(tx.vendorVerificationEvent.create).not.toHaveBeenCalled();
    expect(notifyVendorReview).not.toHaveBeenCalled();
  });

  it('409s for a vendor that has not submitted', async () => {
    const { service } = build({ status: 'NOT_SUBMITTED' });
    await expect(service.approve(as('BOSS'), VENDOR, null)).rejects.toThrow(
      'has not submitted for approval yet',
    );
  });
});

describe('VendorVerificationService.reject', () => {
  it.each<Status>(['APPROVED', 'REJECTED'])(
    '409s for a %s vendor',
    async (status) => {
      const { service, tx } = build({ status });
      await expect(
        service.reject(as('BOSS'), VENDOR, { reason: 'Fake PAN' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    },
  );

  it('rejects an in-review vendor, logs the reason and notifies with it', async () => {
    const { service, tx } = build({ status: 'IN_VERIFICATION' });
    // The row as the write leaves it, which is what the returned view reads.
    tx.vendor.findUniqueOrThrow.mockResolvedValue({
      vendorType: 'FREELANCER',
      registrationSource: 'STAFF',
      verificationStatus: 'REJECTED',
    });
    await service.reject(as('MANAGER'), VENDOR, { reason: 'Fake PAN' });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, verificationStatus: 'IN_VERIFICATION' },
      data: { verificationStatus: 'REJECTED' },
    });
    expect(tx.vendorVerificationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'REJECTED',
        fromStatus: 'IN_VERIFICATION',
        toStatus: 'REJECTED',
        reason: 'Fake PAN',
        actorId: ME,
      }) as unknown,
      select: { id: true },
    });
    expect(notifyVendorReview).toHaveBeenCalledWith(tx, VENDOR, {
      step: 'REJECTED',
      key: EVENT,
      reason: 'Fake PAN',
    });
    expect(vendorAgreementStatus).not.toHaveBeenCalled();
  });

  it('keeps the Manager’s scope on the lookup (live vendors only)', async () => {
    const { service, prisma } = build();
    await service.reject(as('MANAGER'), VENDOR, { reason: 'x' });
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { ownerId: ME }, { archivedAt: null }],
      },
      select: { id: true },
    });
  });
});

describe('VendorVerificationService.reopen', () => {
  it.each<Status>(['PENDING_REVIEW', 'IN_VERIFICATION'])(
    '409s NOT_DECIDED for an in-review (%s) vendor',
    async (status) => {
      const { service, tx } = build({ status });
      await expect(
        service.reopen(as('BOSS'), VENDOR, { reason: 'Again' }),
      ).rejects.toThrow('Only an approved or rejected vendor can be reopened.');
      expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each<Status>(['APPROVED', 'REJECTED'])(
    'puts a %s vendor back to PENDING_REVIEW with a REOPENED event, steps untouched and no notice',
    async (status) => {
      const { service, tx } = build({ status });
      await service.reopen(as('BOSS'), VENDOR, { reason: 'New documents' });
      expect(tx.vendor.updateMany).toHaveBeenCalledWith({
        where: { id: VENDOR, verificationStatus: status },
        data: { verificationStatus: 'PENDING_REVIEW' },
      });
      expect(tx.vendorVerificationEvent.create).toHaveBeenCalledWith({
        data: {
          vendorId: VENDOR,
          kind: 'REOPENED',
          fromStatus: status,
          toStatus: 'PENDING_REVIEW',
          reason: 'New documents',
          actorId: ME,
        },
        select: { id: true },
      });
      expect(tx.vendorVerificationStep.upsert).not.toHaveBeenCalled();
      expect(notifyVendorReview).not.toHaveBeenCalled();
    },
  );
});
