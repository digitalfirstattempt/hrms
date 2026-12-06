import { NotFoundException } from '@nestjs/common';
import {
  VENDOR_ONBOARDING_STATES,
  VENDOR_VERIFICATION_STEPS,
  VENDOR_VERIFICATION_STEP_LABEL,
  type Role,
} from '@fa/shared';
import { vendorScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorOnboardingService } from './vendor-onboarding.service.js';
import {
  ListVendorOnboardingQuery,
  VendorOnboardingTimelineQuery,
} from './dto/vendor-onboarding.dto.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const as = (role: Role) => ({ id: ME, role, agencyId: AGENCY });

type SqlLike = { sql: string; values: unknown[] };

function listQuery(over: Partial<ListVendorOnboardingQuery> = {}) {
  return Object.assign(new ListVendorOnboardingQuery(), {
    page: 1,
    pageSize: 20,
    ...over,
  });
}

function timelineQuery(page = 1, pageSize = 20) {
  return Object.assign(new VendorOnboardingTimelineQuery(), { page, pageSize });
}

function setupList(rows: unknown[], countRows: unknown[]) {
  const queryRaw = vi.fn((sql: unknown) => sql);
  const prisma = {
    $queryRaw: queryRaw,
    $transaction: vi.fn(() => Promise.resolve([rows, countRows])),
  };
  const service = new VendorOnboardingService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, queryRaw };
}

const trackerRow = (over: Record<string, unknown> = {}) => ({
  kind: 'VENDOR',
  id: VENDOR,
  code: 7,
  name: 'Deepa Staffing',
  city: 'Mumbai',
  vendorType: 'AGENCY',
  state: 'APPROVED',
  ownerName: 'Deepa',
  startedAt: new Date('2026-11-02T04:30:00Z'),
  vendorStatus: 'ACTIVE',
  waitingOnVendor: 0,
  savedByVendor: false,
  ...over,
});

describe('VendorOnboardingService.list', () => {
  it('zero-fills the counts and sums them for the total with no filter', async () => {
    const { service } = setupList(
      [trackerRow()],
      [
        { state: 'APPROVED', count: 3 },
        { state: 'SUBMITTED', count: 1 },
      ],
    );
    const out = await service.list(as('BOSS'), listQuery());
    expect(out.counts.map((c) => c.state)).toEqual([
      ...VENDOR_ONBOARDING_STATES,
    ]);
    expect(
      Object.fromEntries(out.counts.map((c) => [c.state, c.count])),
    ).toEqual({
      DRAFT: 0,
      NOT_SUBMITTED: 0,
      SUBMITTED: 1,
      IN_VERIFICATION: 0,
      CORRECTION: 0,
      APPROVED: 3,
      REJECTED: 0,
    });
    expect(out.total).toBe(4);
    expect(out.items[0]?.startedAt).toBe('2026-11-02T04:30:00.000Z');
    expect(out.page).toBe(1);
    expect(out.pageSize).toBe(20);
  });

  it('uses the count of the chosen state as the total', async () => {
    const { service, queryRaw } = setupList(
      [],
      [
        { state: 'SUBMITTED', count: 1 },
        { state: 'APPROVED', count: 3 },
      ],
    );
    const out = await service.list(
      as('BOSS'),
      listQuery({ state: 'SUBMITTED' }),
    );
    expect(out.total).toBe(1);
    // The counts ignore the state filter so the chips keep their numbers.
    expect(out.counts.find((c) => c.state === 'APPROVED')?.count).toBe(3);
    const page = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).toContain('WHERE "state" =');
    expect(page.values).toContain('SUBMITTED');
    const counts = queryRaw.mock.calls[1]?.[0] as unknown as SqlLike;
    expect(counts.values).not.toContain('SUBMITTED');
  });

  it('answers 0 for a chosen state with no count row', async () => {
    const { service } = setupList([], [{ state: 'APPROVED', count: 3 }]);
    const out = await service.list(
      as('BOSS'),
      listQuery({ state: 'REJECTED' }),
    );
    expect(out.total).toBe(0);
    expect(out.items).toEqual([]);
  });

  it('searches name and city with an escaped pattern', async () => {
    const { service, queryRaw } = setupList([], []);
    await service.list(as('BOSS'), listQuery({ q: '50%_x' }));
    const page = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).toContain('"name" ILIKE');
    expect(page.sql).toContain(`COALESCE("city", '') ILIKE`);
    expect(page.values.filter((v) => v === '%50\\%\\_x%')).toHaveLength(2);
    const counts = queryRaw.mock.calls[1]?.[0] as unknown as SqlLike;
    expect(counts.values.filter((v) => v === '%50\\%\\_x%')).toHaveLength(2);
  });

  it('adds no search condition without q', async () => {
    const { service, queryRaw } = setupList([], []);
    await service.list(as('BOSS'), listQuery());
    const page = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).not.toContain('ILIKE');
  });

  it('scopes the tracker to the caller agency and archive state', async () => {
    const { service, queryRaw } = setupList([], []);
    await service.list(as('BOSS'), listQuery());
    const page = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).toContain(`"archivedAt" IS NULL`);
    expect(page.values).toContain(AGENCY);
  });

  it('scopes a Manager to their own vendors and own drafts', async () => {
    const { service, queryRaw } = setupList([], []);
    await service.list(as('MANAGER'), listQuery());
    const page = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).toContain(`"ownerId" =`);
    expect(page.sql).toContain(`d."ownerId" =`);
    expect(page.values.filter((v) => v === ME).length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it.each([
    [1, 20, 0],
    [3, 25, 50],
  ])('page %i of %i binds offset %i', async (page, pageSize, offset) => {
    const { service, queryRaw } = setupList([], []);
    await service.list(as('BOSS'), listQuery({ page, pageSize }));
    const sql = queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(sql.sql).toContain('LIMIT');
    expect(sql.values.slice(-2)).toEqual([pageSize, offset]);
  });

  it('returns an empty page past the end with the real total', async () => {
    const { service } = setupList([], [{ state: 'APPROVED', count: 4 }]);
    const out = await service.list(as('BOSS'), listQuery({ page: 99 }));
    expect(out.items).toEqual([]);
    expect(out.total).toBe(4);
    expect(out.page).toBe(99);
  });

  it('runs both queries in one read transaction', async () => {
    const { service, prisma } = setupList([], []);
    await service.list(as('BOSS'), listQuery());
    expect(prisma.$transaction).toHaveBeenCalledWith(
      [expect.anything(), expect.anything()],
      READ_TRANSACTION,
    );
  });
});

function setupDetail() {
  const tx = {
    vendor: { findFirst: vi.fn() },
    vendorDocumentRequest: { groupBy: vi.fn() },
    vendorVerificationEvent: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    $transaction: vi.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new VendorOnboardingService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx };
}

const vendorRow = (over: Record<string, unknown> = {}) => ({
  id: VENDOR,
  code: 7,
  name: 'Deepa Staffing',
  city: 'Mumbai',
  vendorType: 'AGENCY',
  status: 'ACTIVE',
  archivedAt: null,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  owner: { name: 'Deepa' },
  draft: null,
  verificationSteps: [],
  ...over,
});

function givenState(
  tx: ReturnType<typeof setupDetail>['tx'],
  state: string | null,
) {
  tx.$queryRaw.mockResolvedValue(state === null ? [] : [{ state }]);
}

describe('VendorOnboardingService.detail', () => {
  it('throws 404 for a vendor outside the scope and reads no state', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.detail(caller, VENDOR)).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.vendor.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: VENDOR }, vendorScope(caller)] },
      }),
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('throws 404 when the state query finds no vendor row', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, null);
    await expect(service.detail(as('BOSS'), VENDOR)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('opens an archived vendor and reports it archived', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(
      vendorRow({ archivedAt: new Date('2026-11-20T00:00:00Z') }),
    );
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'SUBMITTED');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out.archived).toBe(true);
    const [args] = tx.vendor.findFirst.mock.calls[0] as [{ where: unknown }];
    expect(JSON.stringify(args.where)).not.toContain('archivedAt');
  });

  it('has no submitted time while not submitted', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue({
      createdAt: new Date('2026-11-02T00:00:00Z'),
    });
    givenState(tx, 'NOT_SUBMITTED');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out.submittedAt).toBeNull();
    expect(out.decidedAt).toBeNull();
  });

  it('uses the first submitted event, else the vendor creation time', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValueOnce({
      createdAt: new Date('2026-11-02T00:00:00Z'),
    });
    givenState(tx, 'SUBMITTED');
    const withEvent = await service.detail(as('BOSS'), VENDOR);
    expect(withEvent.submittedAt).toBe('2026-11-02T00:00:00.000Z');
    expect(tx.vendorVerificationEvent.findFirst).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, kind: 'SUBMITTED' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });

    tx.vendorVerificationEvent.findFirst.mockResolvedValueOnce(null);
    const without = await service.detail(as('BOSS'), VENDOR);
    expect(without.submittedAt).toBe('2026-10-01T00:00:00.000Z');
  });

  it.each(['APPROVED', 'REJECTED'] as const)(
    'reads the decision time of a %s vendor',
    async (state) => {
      const { service, tx } = setupDetail();
      tx.vendor.findFirst.mockResolvedValue(vendorRow());
      tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
      tx.vendorVerificationEvent.findFirst
        .mockResolvedValueOnce({ createdAt: new Date('2026-11-02T00:00:00Z') })
        .mockResolvedValueOnce({ createdAt: new Date('2026-11-09T00:00:00Z') });
      givenState(tx, state);
      const out = await service.detail(as('BOSS'), VENDOR);
      expect(out.decidedAt).toBe('2026-11-09T00:00:00.000Z');
      expect(tx.vendorVerificationEvent.findFirst).toHaveBeenLastCalledWith({
        where: { vendorId: VENDOR, kind: state },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
    },
  );

  it('skips the decision lookup in other states', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'IN_VERIFICATION');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out.decidedAt).toBeNull();
    expect(tx.vendorVerificationEvent.findFirst).toHaveBeenCalledTimes(1);
  });

  it('starts at the draft time when a draft exists, else the vendor time', async () => {
    const { service, tx } = setupDetail();
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'SUBMITTED');
    tx.vendor.findFirst.mockResolvedValueOnce(
      vendorRow({ draft: { createdAt: new Date('2026-09-15T00:00:00Z') } }),
    );
    expect((await service.detail(as('BOSS'), VENDOR)).startedAt).toBe(
      '2026-09-15T00:00:00.000Z',
    );
    tx.vendor.findFirst.mockResolvedValueOnce(vendorRow());
    expect((await service.detail(as('BOSS'), VENDOR)).startedAt).toBe(
      '2026-10-01T00:00:00.000Z',
    );
  });

  it('fills missing verification steps with PENDING in step order', async () => {
    const { service, tx } = setupDetail();
    const done = VENDOR_VERIFICATION_STEPS[1];
    tx.vendor.findFirst.mockResolvedValue(
      vendorRow({ verificationSteps: [{ step: done, status: 'VERIFIED' }] }),
    );
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'IN_VERIFICATION');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out.steps.map((s) => s.step)).toEqual([
      ...VENDOR_VERIFICATION_STEPS,
    ]);
    expect(out.steps.map((s) => s.status)).toEqual(
      VENDOR_VERIFICATION_STEPS.map((s) =>
        s === done ? 'VERIFIED' : 'PENDING',
      ),
    );
  });

  it('counts open requests per status with zeros for the rest', async () => {
    const { service, tx } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([
      { status: 'SUBMITTED', _count: { _all: 2 } },
    ]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'SUBMITTED');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out.openRequests).toEqual({
      requested: 0,
      submitted: 2,
      correctionNeeded: 0,
    });
    expect(tx.vendorDocumentRequest.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vendorId: VENDOR,
          status: { in: ['REQUESTED', 'SUBMITTED', 'CORRECTION_NEEDED'] },
        },
      }),
    );
  });

  it('returns the vendor fields and runs in a read transaction', async () => {
    const { service, tx, prisma } = setupDetail();
    tx.vendor.findFirst.mockResolvedValue(vendorRow());
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue(null);
    givenState(tx, 'SUBMITTED');
    const out = await service.detail(as('BOSS'), VENDOR);
    expect(out).toMatchObject({
      vendorId: VENDOR,
      code: 7,
      name: 'Deepa Staffing',
      city: 'Mumbai',
      vendorType: 'AGENCY',
      state: 'SUBMITTED',
      ownerName: 'Deepa',
      vendorStatus: 'ACTIVE',
      archived: false,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });
});

function setupTimeline() {
  const tx = {
    vendor: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    $transaction: vi.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new VendorOnboardingService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx };
}

const event = (
  source: string,
  raw: string,
  over: Record<string, unknown> = {},
) => ({
  source,
  id: `${source}-${raw}`,
  at: new Date('2026-11-03T10:00:00Z'),
  raw,
  subject: null,
  note: null,
  actorName: 'Deepa',
  ...over,
});

function givenTimeline(
  tx: ReturnType<typeof setupTimeline>['tx'],
  rows: unknown[],
  totals: unknown[] = [{ total: rows.length }],
) {
  tx.vendor.findFirst.mockResolvedValue({ id: VENDOR });
  tx.$queryRaw.mockResolvedValueOnce(rows).mockResolvedValueOnce(totals);
}

describe('VendorOnboardingService.timeline', () => {
  it('throws 404 outside the vendor scope before any event query', async () => {
    const { service, tx, prisma } = setupTimeline();
    tx.vendor.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(
      service.timeline(caller, VENDOR, timelineQuery()),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, vendorScope(caller)] },
      select: { id: true },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('maps a draft row to DRAFT_STARTED', async () => {
    const { service, tx } = setupTimeline();
    givenTimeline(tx, [event('DRAFT', 'STARTED')]);
    const out = await service.timeline(as('BOSS'), VENDOR, timelineQuery());
    expect(out.items).toEqual([
      {
        id: 'DRAFT-STARTED',
        source: 'DRAFT',
        kind: 'DRAFT_STARTED',
        at: '2026-11-03T10:00:00.000Z',
        subject: null,
        note: null,
        actorName: 'Deepa',
      },
    ]);
  });

  it('maps every review kind to its timeline kind', async () => {
    const { service, tx } = setupTimeline();
    const raws = [
      'SUBMITTED',
      'STARTED',
      'STEP_VERIFIED',
      'STEP_FAILED',
      'APPROVED',
      'REJECTED',
      'REOPENED',
    ];
    givenTimeline(
      tx,
      raws.map((r) => event('REVIEW', r)),
    );
    const out = await service.timeline(as('BOSS'), VENDOR, timelineQuery());
    expect(out.items.map((i) => i.kind)).toEqual([
      'SUBMITTED',
      'VERIFICATION_STARTED',
      'STEP_VERIFIED',
      'STEP_FAILED',
      'APPROVED',
      'REJECTED',
      'REOPENED',
    ]);
  });

  it('maps every document kind, both sends to DOCUMENT_SENT', async () => {
    const { service, tx } = setupTimeline();
    const raws = [
      'REQUESTED',
      'SUBMITTED',
      'RESUBMITTED',
      'COMMENTED',
      'CORRECTION_REQUESTED',
      'ACCEPTED',
      'CANCELLED',
    ];
    givenTimeline(
      tx,
      raws.map((r) => event('DOCUMENT', r, { subject: 'PAN card' })),
    );
    const out = await service.timeline(as('BOSS'), VENDOR, timelineQuery());
    expect(out.items.map((i) => i.kind)).toEqual([
      'DOCUMENT_REQUESTED',
      'DOCUMENT_SENT',
      'DOCUMENT_SENT',
      'DOCUMENT_COMMENTED',
      'CORRECTION_ASKED',
      'DOCUMENT_ACCEPTED',
      'DOCUMENT_CANCELLED',
    ]);
    expect(out.items.every((i) => i.subject === 'PAN card')).toBe(true);
  });

  it('maps status rows to SUSPENDED and REINSTATED', async () => {
    const { service, tx } = setupTimeline();
    givenTimeline(tx, [
      event('STATUS', 'SUSPENDED', { note: 'Fraud check' }),
      event('STATUS', 'REINSTATED'),
    ]);
    const out = await service.timeline(as('BOSS'), VENDOR, timelineQuery());
    expect(out.items.map((i) => i.kind)).toEqual(['SUSPENDED', 'REINSTATED']);
    expect(out.items[0]?.note).toBe('Fraud check');
  });

  it.each(['REVIEW', 'DOCUMENT', 'STATUS'])(
    'throws a plain error for an unknown %s kind',
    async (source) => {
      const { service, tx } = setupTimeline();
      givenTimeline(tx, [event(source, 'MYSTERY')]);
      await expect(
        service.timeline(as('BOSS'), VENDOR, timelineQuery()),
      ).rejects.toThrow('Unknown');
    },
  );

  it('shows a review step code as its label and passes other subjects through', async () => {
    const { service, tx } = setupTimeline();
    const step = VENDOR_VERIFICATION_STEPS[0];
    givenTimeline(tx, [
      event('REVIEW', 'STEP_VERIFIED', { subject: step }),
      event('REVIEW', 'STEP_FAILED', { subject: 'something else' }),
      event('REVIEW', 'APPROVED', { subject: null }),
      event('DOCUMENT', 'REQUESTED', { subject: step }),
    ]);
    const out = await service.timeline(as('BOSS'), VENDOR, timelineQuery());
    expect(out.items.map((i) => i.subject)).toEqual([
      VENDOR_VERIFICATION_STEP_LABEL[step],
      'something else',
      null,
      step,
    ]);
  });

  it('defaults the total to 0 and reads it when present', async () => {
    const a = setupTimeline();
    givenTimeline(a.tx, [], []);
    expect(
      (await a.service.timeline(as('BOSS'), VENDOR, timelineQuery())).total,
    ).toBe(0);
    const b = setupTimeline();
    givenTimeline(b.tx, [event('DRAFT', 'STARTED')], [{ total: 7 }]);
    expect(
      (await b.service.timeline(as('BOSS'), VENDOR, timelineQuery())).total,
    ).toBe(7);
  });

  it('binds the vendor id, page size and offset, and orders ties by rank, source, id', async () => {
    const { service, tx } = setupTimeline();
    givenTimeline(tx, [], [{ total: 12 }]);
    const out = await service.timeline(
      as('BOSS'),
      VENDOR,
      timelineQuery(2, 10),
    );
    const page = tx.$queryRaw.mock.calls[0]?.[0] as unknown as SqlLike;
    expect(page.sql).toContain(
      'ORDER BY t."at" DESC, t."rank" DESC, t."source", t."id"',
    );
    expect(page.values.slice(-2)).toEqual([10, 10]);
    expect(page.values.filter((v) => v === VENDOR)).toHaveLength(4);
    const count = tx.$queryRaw.mock.calls[1]?.[0] as unknown as SqlLike;
    expect(count.sql).toContain('COUNT(*)');
    expect(out.page).toBe(2);
    expect(out.pageSize).toBe(10);
    expect(out.total).toBe(12);
  });

  it('returns an empty page past the end with the total unchanged', async () => {
    const { service, tx } = setupTimeline();
    givenTimeline(tx, [], [{ total: 3 }]);
    const out = await service.timeline(
      as('BOSS'),
      VENDOR,
      timelineQuery(50, 20),
    );
    expect(out.items).toEqual([]);
    expect(out.total).toBe(3);
  });
});
