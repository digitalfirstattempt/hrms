import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { clientScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { agreementPricingFor } from './agreement-pricing.js';
import { applyTerms } from './client-commercial.js';
import type { CreateFeeRevisionDto } from './dto/create-fee-revision.dto.js';
import { FeeRevisionsService } from './fee-revisions.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));
vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));
vi.mock('./agreement-pricing.js', () => ({ agreementPricingFor: vi.fn() }));
vi.mock('./client-commercial.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client-commercial.js')>()),
  applyTerms: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const REV = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const MANAGER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};
const OWNER = {
  id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
  name: 'Deepa',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};

const flat = (feePaise: number): CommercialTerms => ({
  model: 'FLAT',
  feePaise,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
});
const T1 = flat(400000);
const T2 = flat(500000);

const liveRow = (terms: CommercialTerms) => ({
  commercialModel: terms.model,
  feePaise: terms.feePaise,
  feeBasisPoints: terms.feeBasisPoints,
  minFeePaise: terms.minFeePaise,
  feeBase: terms.feeBase,
  feeRules: null,
  name: 'Acme',
  serviceType: 'RECRUITMENT' as const,
  managerId: MANAGER.id,
});

const revRow = (over: Record<string, unknown> = {}) => ({
  id: REV,
  clientId: CLIENT,
  effectiveFrom: new Date('2026-12-06T00:00:00Z'),
  model: 'FLAT' as const,
  feePaise: 500000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  status: 'PENDING' as const,
  reason: 'Renewal',
  decisionNote: null,
  decidedAt: null,
  createdAt: new Date('2026-12-01T05:00:00Z'),
  requestedBy: { id: MANAGER.id, name: 'Deepa' },
  decidedBy: null,
  ...over,
});

const dto = (over: Partial<CreateFeeRevisionDto> = {}): CreateFeeRevisionDto =>
  ({
    model: 'FLAT',
    feePaise: 500000,
    effectiveFrom: '2027-01-10',
    reason: 'Renewal',
    ...over,
  }) as CreateFeeRevisionDto;

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    client: {
      findFirst: vi.fn().mockResolvedValue({ id: CLIENT }),
      findUnique: vi.fn().mockResolvedValue(liveRow(T1)),
      findUniqueOrThrow: vi.fn().mockResolvedValue(liveRow(T1)),
    },
    clientFeeRevision: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(revRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientFeeRevisionChange: { create: vi.fn() },
    clientAgreement: { findFirst: vi.fn() },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ role: 'MANAGER', archivedAt: null }),
    },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const service = new FeeRevisionsService(db as unknown as PrismaService);
  return { db, service };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(agreementPricingFor).mockResolvedValue(null);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FeeRevisionsService.list', () => {
  const q = (over: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as never;

  it('is a 404 for a client outside the scope and runs no query', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.list(MANAGER, CLIENT, q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('adds status to the where only when asked and reads the same where twice', async () => {
    const { db, service } = setup();
    await service.list(OWNER, CLIENT, q({ status: 'PENDING', page: 2 }));
    const where = { clientId: CLIENT, status: 'PENDING' };
    expect(db.clientFeeRevision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(db.clientFeeRevision.count).toHaveBeenCalledWith({ where });
    await service.list(OWNER, CLIENT, q());
    expect(db.clientFeeRevision.count).toHaveBeenLastCalledWith({
      where: { clientId: CLIENT },
    });
  });

  it('answers an open ending for a row missing from the endings map', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      revRow({ status: 'APPROVED', decidedAt: new Date() }),
    ]);
    db.clientFeeRevision.count.mockResolvedValue(1);
    db.$queryRaw.mockResolvedValue([]);
    const page = await service.list(OWNER, CLIENT, q());
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(page.items[0]).toMatchObject({
      effectiveTo: null,
      superseded: false,
    });
  });

  it('gives an approved row the day before the next revision, or nothing when superseded', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      revRow({ id: 'a', status: 'APPROVED', decidedAt: new Date() }),
      revRow({ id: 'b', status: 'APPROVED', decidedAt: new Date() }),
      revRow({ id: 'c', status: 'PENDING' }),
    ]);
    db.$queryRaw.mockResolvedValue([
      { id: 'a', nextFrom: '2027-03-01', superseded: false },
      { id: 'b', nextFrom: '2027-03-01', superseded: true },
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items[0]).toMatchObject({ effectiveTo: '2027-02-28' });
    expect(items[1]).toMatchObject({ effectiveTo: null, superseded: true });
    expect(items[2]).toMatchObject({ effectiveTo: null, superseded: false });
  });

  it('skips the endings query when no row is approved', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([revRow()]);
    await service.list(OWNER, CLIENT, q());
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('maps decidedAt and createdAt to ISO text, null when never decided', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      revRow(),
      revRow({
        id: 'x',
        status: 'REJECTED',
        decidedAt: new Date('2026-12-02T01:00:00Z'),
      }),
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items[0]).toMatchObject({
      decidedAt: null,
      createdAt: '2026-12-01T05:00:00.000Z',
      effectiveFrom: '2026-12-06',
    });
    expect(items[1].decidedAt).toBe('2026-12-02T01:00:00.000Z');
  });
});

describe('FeeRevisionsService.request', () => {
  it('rejects invalid terms before any database read', async () => {
    const { db, service } = setup();
    await expect(
      service.request(MANAGER, CLIENT, dto({ feePaise: 0 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.client.findFirst).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a day before today in India and accepts today', async () => {
    const { db, service } = setup();
    await expect(
      service.request(MANAGER, CLIENT, dto({ effectiveFrom: '2026-12-05' })),
    ).rejects.toThrow(
      'The effective date cannot be in the past. Past months keep the rate they were priced at.',
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    await expect(
      service.request(MANAGER, CLIENT, dto({ effectiveFrom: '2026-12-06' })),
    ).resolves.toMatchObject({ id: REV });
  });

  it('refuses a model of the other service type and writes nothing (T-2344a, T-2507)', async () => {
    const { db, service } = setup();
    await expect(
      service.request(MANAGER, CLIENT, dto({ model: 'PER_HEAD' })),
    ).rejects.toThrow(/is a payroll staffing fee/);
    expect(db.clientFeeRevision.create).not.toHaveBeenCalled();
  });

  it('uses the India day: 20:00 UTC on the 6th is already the 7th', async () => {
    vi.setSystemTime(new Date('2026-12-06T20:00:00Z'));
    const { service } = setup();
    await expect(
      service.request(MANAGER, CLIENT, dto({ effectiveFrom: '2026-12-06' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is a 404 for an archived or out-of-scope client, with the archive filter', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.request(MANAGER, CLIENT, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CLIENT }, { archivedAt: null }, clientScope(MANAGER)],
      },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('re-checks scope under the client lock and writes nothing when the client moved', async () => {
    const { db, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(
      service.request(MANAGER, CLIENT, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientFeeRevision.create).not.toHaveBeenCalled();
  });

  it('maps a unique violation to the waiting-for-decision 409', async () => {
    const { db, service } = setup();
    db.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(service.request(MANAGER, CLIENT, dto())).rejects.toThrow(
      new ConflictException(
        'This client already has a fee revision waiting for a decision.',
      ),
    );
  });

  it('rethrows any other error as the same object', async () => {
    const { db, service } = setup();
    const boom = new Error('boom');
    db.$transaction.mockRejectedValue(boom);
    await expect(service.request(MANAGER, CLIENT, dto())).rejects.toBe(boom);
  });
});

describe('FeeRevisionsService.createPending', () => {
  it('refuses terms already in force on that day', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    vi.spyOn(service, 'inForce').mockResolvedValue({
      revisionId: 'r',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      terms: T2,
      decidedById: 'u',
    });
    await expect(
      service.createPending(
        db as never,
        MANAGER,
        CLIENT,
        T2,
        '2027-01-10',
        'why',
      ),
    ).rejects.toThrow('These terms are already in force on that day.');
    expect(db.clientFeeRevision.create).not.toHaveBeenCalled();
  });

  it('refuses a second open revision', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    vi.spyOn(service, 'inForce').mockResolvedValue(null);
    db.clientFeeRevision.findFirst.mockResolvedValue({ id: 'open' });
    await expect(
      service.createPending(
        db as never,
        MANAGER,
        CLIENT,
        T2,
        '2027-01-10',
        'why',
      ),
    ).rejects.toThrow(
      'This client already has a fee revision waiting for a decision.',
    );
    expect(db.clientFeeRevision.findFirst).toHaveBeenCalledWith({
      where: { clientId: CLIENT, status: 'PENDING' },
      select: { id: true },
    });
    expect(db.clientFeeRevision.create).not.toHaveBeenCalled();
  });

  it('writes the revision with its first change row after ensuring the baseline', async () => {
    const { db, service } = setup();
    const baseline = vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    const inForce = vi.spyOn(service, 'inForce').mockResolvedValue(null);
    await service.createPending(
      db as never,
      MANAGER,
      CLIENT,
      T2,
      '2027-01-10',
      'Renewal',
    );
    expect(baseline.mock.invocationCallOrder[0]).toBeLessThan(
      inForce.mock.invocationCallOrder[0],
    );
    expect(db.clientFeeRevision.create).toHaveBeenCalledWith({
      data: {
        model: 'FLAT',
        feePaise: 500000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: Prisma.DbNull,
        clientId: CLIENT,
        effectiveFrom: new Date('2027-01-10T00:00:00Z'),
        reason: 'Renewal',
        requestedById: MANAGER.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'PENDING',
            note: 'Renewal',
            changedById: MANAGER.id,
          },
        },
      },
      select: expect.any(Object),
    });
  });

  it('stores slab terms as JSON in feeRules', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    vi.spyOn(service, 'inForce').mockResolvedValue(null);
    const slab: CommercialTerms = {
      ...T2,
      model: 'SLAB',
      feePaise: null,
      slabs: [{ fromPaise: 0, toPaise: null, feePaise: 1000 }] as never,
    };
    await service.createPending(
      db as never,
      MANAGER,
      CLIENT,
      slab,
      '2027-01-10',
      'r',
    );
    const data = db.clientFeeRevision.create.mock.calls[0][0].data;
    expect(data.feeRules).toEqual([
      { fromPaise: 0, toPaise: null, feePaise: 1000 },
    ]);
  });

  it('notifies the Owners and the Manager, never the caller or archived people, inside the agency', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    vi.spyOn(service, 'inForce').mockResolvedValue(null);
    db.user.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'm1' }]);
    db.client.findUniqueOrThrow.mockResolvedValue({
      ...liveRow(T1),
      managerId: 'mgr-1',
    });
    await service.createPending(
      db as never,
      MANAGER,
      CLIENT,
      T2,
      '2027-01-10',
      'r',
    );
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        archivedAt: null,
        id: { not: MANAGER.id },
        OR: [{ role: 'BOSS' }, { id: 'mgr-1' }],
      },
      select: { id: true },
    });
    const message =
      'Deepa asked to change the fee terms of Acme from 10 Jan 2027.';
    expect(createNotifications).toHaveBeenCalledWith(db, [
      {
        userId: 'o1',
        kind: 'FEE_REVISION_ASKED',
        clientId: CLIENT,
        message,
      },
      {
        userId: 'm1',
        kind: 'FEE_REVISION_ASKED',
        clientId: CLIENT,
        message,
      },
    ]);
    expect(message).not.toMatch(/500000|5,000/);
  });
});

describe('FeeRevisionsService.cancelPending', () => {
  it('cancels each still-PENDING row and logs only the ones it won', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    db.clientFeeRevision.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await service.cancelPending(db as never, MANAGER, CLIENT, 'fee changed');
    expect(db.clientFeeRevision.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', status: 'PENDING' },
      data: { status: 'CANCELLED', decisionNote: 'fee changed' },
    });
    expect(db.clientFeeRevisionChange.create).toHaveBeenCalledTimes(1);
    expect(db.clientFeeRevisionChange.create).toHaveBeenCalledWith({
      data: {
        revisionId: 'a',
        fromStatus: 'PENDING',
        toStatus: 'CANCELLED',
        note: 'fee changed',
        changedById: MANAGER.id,
      },
    });
  });

  it('writes nothing when no revision is open', async () => {
    const { db, service } = setup();
    await service.cancelPending(db as never, MANAGER, CLIENT, 'n');
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
    expect(db.clientFeeRevisionChange.create).not.toHaveBeenCalled();
  });
});

describe('FeeRevisionsService decisions', () => {
  function pending(
    db: ReturnType<typeof setup>['db'],
    over: Record<string, unknown> = {},
    requestedById = MANAGER.id,
  ) {
    db.clientFeeRevision.findFirst.mockResolvedValue({
      id: REV,
      clientId: CLIENT,
      requestedById,
    });
    db.clientFeeRevision.findUniqueOrThrow
      .mockResolvedValueOnce(revRow(over))
      .mockResolvedValueOnce(
        revRow({
          ...over,
          status: 'APPROVED',
          decidedAt: new Date(),
          decidedBy: { id: OWNER.id, name: 'Deepa' },
        }),
      );
  }

  it('visibleRevision is a 404 for a revision of another client or out of scope', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findFirst.mockResolvedValue(null);
    await expect(service.approve(OWNER, CLIENT, REV, {})).rejects.toThrow(
      'This fee revision was not found.',
    );
    expect(db.clientFeeRevision.findFirst).toHaveBeenCalledWith({
      where: { id: REV, clientId: CLIENT, client: clientScope(OWNER) },
      select: { id: true, clientId: true, requestedById: true },
    });
  });

  it('refuses a Manager deciding their own request', async () => {
    const { db, service } = setup();
    pending(db);
    await expect(service.approve(MANAGER, CLIENT, REV, {})).rejects.toThrow(
      new ForbiddenException(
        'You can not decide a fee revision you asked for.',
      ),
    );
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an approval that no longer fits the client, and still rejects it (T-2507)', async () => {
    const { db, service } = setup();
    pending(db, { model: 'PER_HEAD' });
    await expect(service.approve(OWNER, CLIENT, REV, {})).rejects.toThrow(
      /is a payroll staffing fee/,
    );
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
    db.clientFeeRevision.findUniqueOrThrow.mockReset();
    pending(db, { model: 'PER_HEAD' });
    await service.reject(OWNER, CLIENT, REV, { note: 'no' });
    expect(db.clientFeeRevision.updateMany).toHaveBeenCalledTimes(1);
  });

  it('lets the Owner decide their own request', async () => {
    const { db, service } = setup();
    pending(db, {}, OWNER.id);
    const out = await service.approve(OWNER, CLIENT, REV, {});
    expect(out.status).toBe('APPROVED');
  });

  it('passes the note through, null when absent on approve, as given on reject', async () => {
    const { db, service } = setup();
    pending(db, { effectiveFrom: new Date('2027-01-10T00:00:00Z') });
    await service.approve(OWNER, CLIENT, REV, {});
    expect(db.clientFeeRevision.updateMany).toHaveBeenLastCalledWith({
      where: { id: REV, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        decisionNote: null,
        decidedById: OWNER.id,
        decidedAt: new Date('2026-12-06T10:00:00Z'),
      },
    });
    pending(db);
    await service.reject(OWNER, CLIENT, REV, { note: 'Too high' });
    expect(db.clientFeeRevision.updateMany).toHaveBeenLastCalledWith({
      where: { id: REV, status: 'PENDING' },
      data: expect.objectContaining({
        status: 'REJECTED',
        decisionNote: 'Too high',
      }),
    });
  });

  it('settle is a 409 when the revision is no longer PENDING', async () => {
    const { db, service } = setup();
    pending(db, { status: 'APPROVED' });
    await expect(service.approve(OWNER, CLIENT, REV, {})).rejects.toThrow(
      new ConflictException('This fee revision is already decided.'),
    );
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
  });

  it('settle is a 409 when the guarded update loses a race', async () => {
    const { db, service } = setup();
    pending(db);
    db.clientFeeRevision.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve(OWNER, CLIENT, REV, {})).rejects.toThrow(
      'This fee revision is already decided.',
    );
    expect(db.clientFeeRevisionChange.create).not.toHaveBeenCalled();
  });

  it('settle refuses to approve a day that has passed, naming the date', async () => {
    const { db, service } = setup();
    pending(db, { effectiveFrom: new Date('2026-12-01T00:00:00Z') });
    await expect(service.approve(OWNER, CLIENT, REV, {})).rejects.toThrow(
      'The effective date 2026-12-01 has passed. Reject this revision and ask again with a new date.',
    );
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
  });

  it('settle still lets a past-dated revision be rejected', async () => {
    const { db, service } = setup();
    pending(db, { effectiveFrom: new Date('2026-12-01T00:00:00Z') });
    await expect(
      service.reject(OWNER, CLIENT, REV, { note: 'no' }),
    ).resolves.toBeDefined();
  });

  it('settle is a 404 when the client is archived (the lock re-checks scope)', async () => {
    const { db, service } = setup();
    pending(db);
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.approve(OWNER, CLIENT, REV, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
  });

  it('applies the live terms for an approval starting today when they differ', async () => {
    const { db, service } = setup();
    pending(db);
    await service.approve(OWNER, CLIENT, REV, {});
    expect(applyTerms).toHaveBeenCalledWith(db, CLIENT, T2, OWNER.id);
    expect(db.clientFeeRevisionChange.create).toHaveBeenCalledWith({
      data: {
        revisionId: REV,
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        note: null,
        changedById: OWNER.id,
      },
    });
  });

  it('does not touch the live terms when they already match, or the day is later', async () => {
    const { db, service } = setup();
    pending(db);
    db.client.findUniqueOrThrow.mockResolvedValue(liveRow(T2));
    await service.approve(OWNER, CLIENT, REV, {});
    expect(applyTerms).not.toHaveBeenCalled();
    pending(db, { effectiveFrom: new Date('2027-01-10T00:00:00Z') });
    db.client.findUniqueOrThrow.mockResolvedValue(liveRow(T1));
    await service.approve(OWNER, CLIENT, REV, {});
    expect(applyTerms).not.toHaveBeenCalled();
    expect(db.clientFeeRevisionChange.create).toHaveBeenCalledTimes(2);
  });

  it('notifies the requester on approve, with the note after a space', async () => {
    const { db, service } = setup();
    pending(db, { decisionNote: 'Agreed' });
    db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'MANAGER',
      archivedAt: null,
    });
    await service.approve(OWNER, CLIENT, REV, { note: 'Agreed' });
    expect(createNotifications).toHaveBeenCalledWith(db, [
      {
        userId: MANAGER.id,
        kind: 'FEE_REVISION_DECIDED',
        clientId: CLIENT,
        message:
          'Deepa approved your fee revision for Acme from 6 Dec 2026. Agreed',
      },
    ]);
  });

  it.each([
    ['the requester is the decider', { id: OWNER.id }, OWNER, null],
    ['the requester is archived', { id: MANAGER.id }, OWNER, 'archived'],
    ['the Manager no longer runs the client', { id: 'other' }, OWNER, null],
  ])(
    'notifyDecided stays silent when %s',
    async (_n, requester, caller, arch) => {
      const { db, service } = setup();
      pending(db, { requestedBy: { id: requester.id, name: 'Deepa' } });
      db.user.findUniqueOrThrow.mockResolvedValue({
        role: 'MANAGER',
        archivedAt: arch ? new Date() : null,
      });
      await service.approve(caller, CLIENT, REV, {});
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it('notifyDecided always tells an Owner requester', async () => {
    const { db, service } = setup();
    pending(db, { requestedBy: { id: 'owner-2', name: 'Deepa' } });
    db.client.findUniqueOrThrow.mockResolvedValue({
      ...liveRow(T2),
      managerId: 'someone-else',
    });
    db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'BOSS',
      archivedAt: null,
    });
    await service.reject(OWNER, CLIENT, REV, { note: 'no' });
    expect(createNotifications).toHaveBeenCalledTimes(1);
  });

  describe('cancel', () => {
    it('is a 403 for anyone but the requester, an Owner included', async () => {
      const { db, service } = setup();
      pending(db);
      await expect(service.cancel(OWNER, CLIENT, REV)).rejects.toThrow(
        new ForbiddenException(
          'Only the person who asked can cancel a fee revision.',
        ),
      );
      expect(db.clientFeeRevision.updateMany).not.toHaveBeenCalled();
    });

    it('cancels for the requester without a notice and without setting decidedBy', async () => {
      const { db, service } = setup();
      pending(db);
      await service.cancel(MANAGER, CLIENT, REV);
      expect(db.clientFeeRevision.updateMany).toHaveBeenCalledWith({
        where: { id: REV, status: 'PENDING' },
        data: { status: 'CANCELLED', decisionNote: null },
      });
      expect(createNotifications).not.toHaveBeenCalled();
      expect(applyTerms).not.toHaveBeenCalled();
    });
  });
});

describe('FeeRevisionsService.inForce', () => {
  it('answers the live terms with a null revisionId when nothing was ever approved', async () => {
    const { db, service } = setup();
    expect(await service.inForce(CLIENT, '2026-12-06')).toEqual({
      revisionId: null,
      effectiveFrom: null,
      effectiveTo: null,
      terms: T1,
      decidedById: null,
    });
    expect(db.client.findUnique).toHaveBeenCalled();
  });

  it('is null when the client row is missing', async () => {
    const { db, service } = setup();
    db.client.findUnique.mockResolvedValue(null);
    expect(await service.inForce(CLIENT, '2026-12-06')).toBeNull();
  });

  it('is null when approved revisions exist but none starts on or before the day', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'later' });
    expect(await service.inForce(CLIENT, '2027-01-31')).toBeNull();
    expect(db.client.findUnique).not.toHaveBeenCalled();
  });

  it('includes the start day and breaks a same-day tie by decision time then id', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findFirst
      .mockResolvedValueOnce({
        ...revRow({ status: 'APPROVED' }),
        effectiveFrom: new Date('2027-02-01T00:00:00Z'),
        decidedById: 'u1',
      })
      .mockResolvedValueOnce({
        effectiveFrom: new Date('2027-03-01T00:00:00Z'),
      });
    const found = await service.inForce(CLIENT, '2027-02-01');
    expect(db.clientFeeRevision.findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        clientId: CLIENT,
        status: 'APPROVED',
        effectiveFrom: { lte: new Date('2027-02-01T00:00:00Z') },
      },
      orderBy: [
        { effectiveFrom: 'desc' },
        { decidedAt: 'desc' },
        { id: 'desc' },
      ],
      select: expect.any(Object),
    });
    expect(found).toMatchObject({
      revisionId: REV,
      effectiveFrom: '2027-02-01',
      effectiveTo: '2027-02-28',
      decidedById: 'u1',
      terms: T2,
    });
  });

  it('has no end while nothing follows', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findFirst
      .mockResolvedValueOnce({ ...revRow(), decidedById: 'u1' })
      .mockResolvedValueOnce(null);
    expect(
      (await service.inForce(CLIENT, '2027-02-01'))?.effectiveTo,
    ).toBeNull();
  });
});

describe('FeeRevisionsService.partsOf', () => {
  const inForceOf = (terms: CommercialTerms, revisionId: string | null) => ({
    revisionId,
    effectiveFrom: null,
    effectiveTo: null,
    terms,
    decidedById: 'u',
  });

  it('prices a month whole on a covering payroll staffing agreement', async () => {
    const { service } = setup();
    vi.mocked(agreementPricingFor).mockResolvedValue({
      agreementId: 'a',
      effectiveOn: '2026-01-01',
      terms: T2,
    });
    const inForce = vi.spyOn(service, 'inForce');
    const out = await service.partsOf(CLIENT, '2028-02');
    expect(out?.parts).toEqual([
      { from: '2028-02-01', days: 29, terms: T2, revisionId: null },
    ]);
    expect(out?.modelChanges).toBe(false);
    expect(agreementPricingFor).toHaveBeenCalledWith(
      expect.anything(),
      CLIENT,
      'PAYROLL_STAFFING',
      '2028-02-01',
    );
    expect(inForce).not.toHaveBeenCalled();
  });

  it('falls back to the last day when nothing applies on the first, and is null with none', async () => {
    const { service } = setup();
    const inForce = vi
      .spyOn(service, 'inForce')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(inForceOf(T2, 'r2'));
    const out = await service.partsOf(CLIENT, '2026-12');
    expect(out?.parts).toEqual([
      { from: '2026-12-01', days: 31, terms: T2, revisionId: 'r2' },
    ]);
    expect(inForce.mock.calls.map((c) => c[1])).toEqual([
      '2026-12-01',
      '2026-12-31',
    ]);
    inForce.mockReset().mockResolvedValue(null);
    expect(await service.partsOf(CLIENT, '2026-12')).toBeNull();
  });

  it('splits at a mid-month revision and counts days', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      { effectiveFrom: new Date('2026-12-16T00:00:00Z') },
    ]);
    vi.spyOn(service, 'inForce')
      .mockResolvedValueOnce(inForceOf(T1, 'r1'))
      .mockResolvedValueOnce(inForceOf(T2, 'r2'));
    const out = await service.partsOf(CLIENT, '2026-12');
    expect(out?.parts.map((p) => [p.from, p.days, p.revisionId])).toEqual([
      ['2026-12-01', 15, 'r1'],
      ['2026-12-16', 16, 'r2'],
    ]);
    expect(out?.modelChanges).toBe(false);
    expect(db.clientFeeRevision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: CLIENT,
          status: 'APPROVED',
          effectiveFrom: {
            gt: new Date('2026-12-01T00:00:00Z'),
            lte: new Date('2026-12-31T00:00:00Z'),
          },
        },
        take: 31,
      }),
    );
  });

  it('flags a model change inside the month', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      { effectiveFrom: new Date('2026-12-16T00:00:00Z') },
    ]);
    vi.spyOn(service, 'inForce')
      .mockResolvedValueOnce(inForceOf(T1, 'r1'))
      .mockResolvedValueOnce(inForceOf({ ...T2, model: 'PER_HEAD' }, 'r2'));
    expect((await service.partsOf(CLIENT, '2026-12'))?.modelChanges).toBe(true);
  });

  it('is null when a split part has no terms', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findMany.mockResolvedValue([
      { effectiveFrom: new Date('2026-12-16T00:00:00Z') },
    ]);
    vi.spyOn(service, 'inForce')
      .mockResolvedValueOnce(inForceOf(T1, 'r1'))
      .mockResolvedValueOnce(null);
    expect(await service.partsOf(CLIENT, '2026-12')).toBeNull();
  });
});

describe('FeeRevisionsService.inForceFor', () => {
  it('is a 404 out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.inForceFor(MANAGER, CLIENT, '2026-12-06'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers nulls for a client with no terms and echoes the day', async () => {
    const { service } = setup();
    vi.spyOn(service, 'inForce').mockResolvedValue(null);
    expect(await service.inForceFor(OWNER, CLIENT, '2026-12-06')).toEqual({
      on: '2026-12-06',
      revisionId: null,
      effectiveFrom: null,
      effectiveTo: null,
      terms: null,
    });
  });
});

describe('FeeRevisionsService.applyInForce', () => {
  it('computes each client once and lets a flat recruitment agreement override the fee', async () => {
    const { service } = setup();
    const inForce = vi.spyOn(service, 'inForce').mockResolvedValue({
      revisionId: 'r',
      effectiveFrom: null,
      effectiveTo: null,
      terms: flat(800000),
      decidedById: 'u',
    });
    vi.mocked(agreementPricingFor).mockResolvedValue({
      agreementId: 'a',
      effectiveOn: '2026-01-01',
      terms: flat(500000),
    });
    const clients = [
      { id: 'c1', feePaise: 1 },
      { id: 'c1', feePaise: 2 },
    ];
    const map = await service.applyInForce(clients, '2026-12-15');
    expect(inForce).toHaveBeenCalledTimes(1);
    expect(clients.map((c) => c.feePaise)).toEqual([500000, 500000]);
    expect(map.get('c1')).toEqual(flat(500000));
    expect(agreementPricingFor).toHaveBeenCalledWith(
      expect.anything(),
      'c1',
      'RECRUITMENT',
      '2026-12-01',
    );
  });

  it('keeps found fee for a percent agreement but returns the agreed terms', async () => {
    const { service } = setup();
    vi.spyOn(service, 'inForce').mockResolvedValue({
      revisionId: 'r',
      effectiveFrom: null,
      effectiveTo: null,
      terms: flat(800000),
      decidedById: 'u',
    });
    const pct: CommercialTerms = {
      ...flat(0),
      model: 'PERCENT_OF_CTC',
      feePaise: null,
      feeBasisPoints: 833,
    };
    vi.mocked(agreementPricingFor).mockResolvedValue({
      agreementId: 'a',
      effectiveOn: '2026-01-01',
      terms: pct,
    });
    const clients = [{ id: 'c1', feePaise: 1 }];
    const map = await service.applyInForce(clients, '2026-12-15');
    expect(clients[0].feePaise).toBe(800000);
    expect(map.get('c1')).toBe(pct);
  });

  it('leaves the column alone with no terms and no agreement', async () => {
    const { service } = setup();
    vi.spyOn(service, 'inForce').mockResolvedValue(null);
    const clients = [{ id: 'c1', feePaise: 123 }];
    const map = await service.applyInForce(clients, '2026-12-15');
    expect(clients[0].feePaise).toBe(123);
    expect(map.get('c1')).toBeNull();
  });
});

describe('FeeRevisionsService sync', () => {
  const due = (terms: CommercialTerms, decidedById: string | null = 'u') => ({
    revisionId: 'r',
    effectiveFrom: '2026-12-06',
    effectiveTo: null,
    terms,
    decidedById,
  });

  it('syncToday does nothing without a decided approved revision', async () => {
    const { service } = setup();
    const inForce = vi.spyOn(service, 'inForce');
    for (const answer of [
      null,
      { ...due(T2), revisionId: null },
      due(T2, null),
    ]) {
      inForce.mockResolvedValueOnce(answer as never);
      await service.syncToday(CLIENT);
    }
    expect(applyTerms).not.toHaveBeenCalled();
  });

  it('syncToday applies the terms only when the live row differs', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'inForce').mockResolvedValue(due(T2));
    await service.syncToday(CLIENT);
    expect(applyTerms).toHaveBeenCalledWith(db, CLIENT, T2, 'u');
    vi.mocked(applyTerms).mockClear();
    db.client.findUniqueOrThrow.mockResolvedValue(liveRow(T2));
    await service.syncToday(CLIENT);
    expect(applyTerms).not.toHaveBeenCalled();
  });

  describe('syncDue', () => {
    it('pages with a keyset cursor and stops on a short page', async () => {
      const { db, service } = setup();
      db.clientFeeRevision.findMany
        .mockResolvedValueOnce([{ clientId: 'a' }, { clientId: 'b' }])
        .mockResolvedValueOnce([{ clientId: 'c' }, { clientId: 'd' }])
        .mockResolvedValueOnce([{ clientId: 'e' }]);
      vi.spyOn(service, 'inForce').mockResolvedValue(due(T2));
      db.client.findUnique.mockResolvedValue(liveRow(T1));
      const out = await service.syncDue(new Date(), { pageSize: 2 });
      expect(db.clientFeeRevision.findMany).toHaveBeenCalledTimes(3);
      expect(
        db.clientFeeRevision.findMany.mock.calls[0][0].where,
      ).not.toHaveProperty('clientId');
      expect(
        db.clientFeeRevision.findMany.mock.calls[1][0].where.clientId,
      ).toEqual({
        gt: 'b',
      });
      expect(
        db.clientFeeRevision.findMany.mock.calls[2][0].where.clientId,
      ).toEqual({
        gt: 'd',
      });
      expect(out).toEqual({ updated: 5, failed: 0 });
    });

    it('ends at once on an empty first page', async () => {
      const { db, service } = setup();
      expect(await service.syncDue()).toEqual({ updated: 0, failed: 0 });
      expect(db.clientFeeRevision.findMany).toHaveBeenCalledTimes(1);
    });

    it('uses a one-day catch-up window unless full, and skips archived clients', async () => {
      const { db, service } = setup();
      await service.syncDue(new Date('2026-12-06T20:00:00Z'));
      expect(db.clientFeeRevision.findMany).toHaveBeenLastCalledWith({
        where: {
          status: 'APPROVED',
          effectiveFrom: {
            lte: new Date('2026-12-07T00:00:00Z'),
            gte: new Date('2026-12-06T00:00:00Z'),
          },
          client: { archivedAt: null },
        },
        distinct: ['clientId'],
        orderBy: { clientId: 'asc' },
        take: 200,
        select: { clientId: true },
      });
      await service.syncDue(new Date('2026-12-06T20:00:00Z'), { full: true });
      expect(
        db.clientFeeRevision.findMany.mock.calls[1][0].where.effectiveFrom,
      ).toEqual({ lte: new Date('2026-12-07T00:00:00Z') });
    });

    it('counts a failing client, logs only the error name and goes on', async () => {
      const { db, service } = setup();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      db.clientFeeRevision.findMany.mockResolvedValueOnce([
        { clientId: 'a' },
        { clientId: 'b' },
      ]);
      vi.spyOn(service, 'inForce').mockResolvedValue(due(T2));
      db.client.findUnique
        .mockRejectedValueOnce(new TypeError('secret detail'))
        .mockResolvedValueOnce(liveRow(T1));
      const out = await service.syncDue();
      expect(out).toEqual({ updated: 1, failed: 1 });
      expect(error).toHaveBeenCalledTimes(1);
      const logged = String(error.mock.calls[0][0]);
      expect(logged).toContain('a');
      expect(logged).toContain('TypeError');
      expect(logged).not.toContain('secret detail');
      expect(warn).toHaveBeenCalledWith(
        'Fee revision sync: 1 updated, 1 failed',
      );
    });

    it('does not lock a client already in sync', async () => {
      const { db, service } = setup();
      db.clientFeeRevision.findMany.mockResolvedValueOnce([{ clientId: 'a' }]);
      vi.spyOn(service, 'inForce').mockResolvedValue(due(T1));
      db.client.findUnique.mockResolvedValue(liveRow(T1));
      expect(await service.syncDue()).toEqual({ updated: 0, failed: 0 });
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('treats no due revision or a vanished live row as in sync', async () => {
      const { db, service } = setup();
      db.clientFeeRevision.findMany.mockResolvedValueOnce([
        { clientId: 'a' },
        { clientId: 'b' },
      ]);
      vi.spyOn(service, 'inForce')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(due(T2));
      db.client.findUnique.mockResolvedValue(null);
      expect(await service.syncDue()).toEqual({ updated: 0, failed: 0 });
      expect(db.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('FeeRevisionsService direct writes', () => {
  it('setNow records an approved revision as the Owner and applies the terms', async () => {
    const { db, service } = setup();
    vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    await service.setNow(db as never, CLIENT, T2, OWNER);
    expect(db.clientFeeRevision.create.mock.calls[0][0].data).toMatchObject({
      reason: 'Set directly by the Owner.',
      status: 'APPROVED',
    });
    expect(applyTerms).toHaveBeenCalledWith(db, CLIENT, T2, OWNER.id);
  });

  it('recordApprovedToday dates the revision in India time, decided by the caller, after the baseline', async () => {
    vi.setSystemTime(new Date('2026-12-06T20:00:00Z'));
    const { db, service } = setup();
    const baseline = vi.spyOn(service, 'ensureBaseline').mockResolvedValue();
    await service.recordApprovedToday(db as never, CLIENT, T2, OWNER, 'why');
    expect(baseline).toHaveBeenCalledWith(db, CLIENT);
    expect(db.clientFeeRevision.create).toHaveBeenCalledWith({
      data: {
        model: 'FLAT',
        feePaise: 500000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: Prisma.DbNull,
        clientId: CLIENT,
        effectiveFrom: new Date('2026-12-07T00:00:00Z'),
        status: 'APPROVED',
        reason: 'why',
        requestedById: OWNER.id,
        decidedById: OWNER.id,
        decidedAt: new Date('2026-12-06T20:00:00Z'),
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'APPROVED',
            note: 'why',
            changedById: OWNER.id,
          },
        },
      },
      select: { id: true },
    });
    expect(applyTerms).not.toHaveBeenCalled();
  });

  it('ensureBaseline is a no-op when an approved revision exists', async () => {
    const { db, service } = setup();
    db.clientFeeRevision.findFirst.mockResolvedValue({ id: 'x' });
    await service.ensureBaseline(db as never, CLIENT);
    expect(db.client.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(db.clientFeeRevision.create).not.toHaveBeenCalled();
  });

  it('ensureBaseline dates the baseline on the client creation day in India', async () => {
    const { db, service } = setup();
    const createdAt = new Date('2026-12-05T20:00:00Z');
    db.client.findUniqueOrThrow.mockResolvedValue({
      ...liveRow(T1),
      createdAt,
      createdById: 'creator',
    });
    await service.ensureBaseline(db as never, CLIENT);
    const data = db.clientFeeRevision.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      feePaise: 400000,
      effectiveFrom: new Date('2026-12-06T00:00:00Z'),
      status: 'APPROVED',
      reason: 'Terms in place when dated revisions began.',
      requestedById: 'creator',
      decidedById: 'creator',
      decidedAt: createdAt,
    });
    expect(data.changes.create.changedById).toBe('creator');
  });

  it('ensureBaseline throws when the client row is gone', async () => {
    const { db, service } = setup();
    db.client.findUniqueOrThrow.mockRejectedValue(new Error('missing'));
    await expect(service.ensureBaseline(db as never, CLIENT)).rejects.toThrow(
      'missing',
    );
  });
});
