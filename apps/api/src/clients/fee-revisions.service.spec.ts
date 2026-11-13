import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import type { CreateFeeRevisionDto } from './dto/create-fee-revision.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGENCY = id(900);
const BOSS = {
  id: id(1),
  name: 'Deepa',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: AGENCY,
};
const MANAGER = {
  id: id(2),
  name: 'Deepa',
  role: 'MANAGER' as const,
  reportsToId: id(1),
  agencyId: AGENCY,
};
const CLIENT = id(10);
const TODAY = '2026-11-13';

const flat = (fee: number | null) => ({
  commercialModel: 'FLAT' as const,
  feePaise: fee,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
});

const revRow = (over: Record<string, unknown> = {}) => ({
  id: id(50),
  clientId: CLIENT,
  effectiveFrom: new Date('2026-11-13T00:00:00Z'),
  model: 'FLAT' as const,
  feePaise: 100,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  status: 'PENDING' as const,
  reason: 'Renewal',
  decisionNote: null,
  decidedAt: null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  requestedBy: { id: id(2), name: 'Deepa' },
  decidedBy: null,
  decidedById: null,
  requestedById: id(2),
  ...over,
});

const dto = (over: Partial<CreateFeeRevisionDto> = {}): CreateFeeRevisionDto =>
  ({
    model: 'FLAT',
    feePaise: 200,
    effectiveFrom: '2026-12-01',
    reason: 'Renewal',
    ...over,
  }) as CreateFeeRevisionDto;

const flatTerms = (fee: number): CommercialTerms => ({
  model: 'FLAT',
  feePaise: fee,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
});

describe('FeeRevisionsService', () => {
  let rev: Record<string, ReturnType<typeof vi.fn>>;
  let client: Record<string, ReturnType<typeof vi.fn>>;
  let change: { create: ReturnType<typeof vi.fn> };
  let user: Record<string, ReturnType<typeof vi.fn>>;
  let notification: { createMany: ReturnType<typeof vi.fn> };
  let snapshot: Record<string, ReturnType<typeof vi.fn>>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let tx: Prisma.TransactionClient;
  let service: FeeRevisionsService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    rev = {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(revRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(revRow()),
    };
    client = {
      findFirst: vi.fn().mockResolvedValue({ id: CLIENT }),
      findUnique: vi.fn().mockResolvedValue(flat(100)),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...flat(100),
        name: 'Deepa Textiles',
        managerId: id(2),
        createdAt: new Date('2026-01-05T00:00:00Z'),
        createdById: id(1),
      }),
      update: vi.fn().mockResolvedValue({}),
    };
    change = { create: vi.fn().mockResolvedValue({}) };
    user = {
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ role: 'MANAGER', archivedAt: null }),
    };
    notification = { createMany: vi.fn().mockResolvedValue({ count: 1 }) };
    snapshot = {
      aggregate: vi.fn().mockResolvedValue({ _max: { version: 2 } }),
      create: vi.fn().mockResolvedValue({}),
    };
    queryRaw = vi.fn().mockResolvedValue([{ id: CLIENT }]);
    const txMock = {
      client,
      clientFeeRevision: rev,
      clientFeeRevisionChange: change,
      clientCommercialSnapshot: snapshot,
      user,
      notification,
      $queryRaw: queryRaw,
    };
    tx = txMock as unknown as Prisma.TransactionClient;
    const prisma = {
      client,
      clientFeeRevision: rev,
      $transaction: vi.fn((fn: (t: typeof txMock) => unknown) => fn(txMock)),
    };
    service = new FeeRevisionsService(prisma as unknown as PrismaService);
  });

  afterEach(() => vi.useRealTimers());

  describe('list', () => {
    it('is a 404 outside the caller scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.list(MANAGER, CLIENT, { page: 1, pageSize: 10 } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('filters by status and marks the end of an approved row', async () => {
      const approved = revRow({ status: 'APPROVED', decidedAt: new Date() });
      rev.findMany.mockResolvedValue([approved, revRow({ id: id(51) })]);
      rev.count.mockResolvedValue(2);
      queryRaw.mockResolvedValue([
        { id: approved.id, nextFrom: '2027-01-01', superseded: false },
      ]);
      const page = await service.list(BOSS, CLIENT, {
        page: 1,
        pageSize: 10,
        status: 'APPROVED',
      } as never);
      expect(rev.count).toHaveBeenCalledWith({
        where: { clientId: CLIENT, status: 'APPROVED' },
      });
      expect(page.total).toBe(2);
      expect(page.items[0]?.effectiveTo).toBe('2026-12-31');
      expect(page.items[0]?.superseded).toBe(false);
      expect(page.items[1]?.effectiveTo).toBeNull();
    });

    it('marks a replaced same-day decision superseded with no end date', async () => {
      const approved = revRow({ status: 'APPROVED', decidedAt: new Date() });
      rev.findMany.mockResolvedValue([approved]);
      queryRaw.mockResolvedValue([
        { id: approved.id, nextFrom: null, superseded: true },
      ]);
      const page = await service.list(BOSS, CLIENT, {
        page: 1,
        pageSize: 10,
      } as never);
      expect(page.items[0]).toMatchObject({
        superseded: true,
        effectiveTo: null,
      });
      expect(rev.count).toHaveBeenCalledWith({ where: { clientId: CLIENT } });
    });

    it('skips the endings query when no row is approved', async () => {
      rev.findMany.mockResolvedValue([revRow()]);
      await service.list(BOSS, CLIENT, { page: 1, pageSize: 10 } as never);
      expect(queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('request', () => {
    it('refuses invalid terms', async () => {
      await expect(
        service.request(BOSS, CLIENT, dto({ feePaise: 0 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a date in the past', async () => {
      await expect(
        service.request(BOSS, CLIENT, dto({ effectiveFrom: '2026-11-12' })),
      ).rejects.toThrow(/past/);
    });

    it('is a 404 for a client outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.request(MANAGER, CLIENT, dto()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 when the client left scope while waiting for the lock', async () => {
      client.findFirst
        .mockResolvedValueOnce({ id: CLIENT })
        .mockResolvedValueOnce(null);
      await expect(
        service.request(MANAGER, CLIENT, dto()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('creates a pending revision, writes the log row and tells the owner', async () => {
      rev.findFirst
        .mockResolvedValueOnce({ id: id(60) }) // ensureBaseline: has approved
        .mockResolvedValueOnce(
          revRow({ status: 'APPROVED', id: id(60), feePaise: 100 }),
        ) // inForce current
        .mockResolvedValueOnce(null) // inForce next
        .mockResolvedValueOnce(null); // open pending
      user.findMany
        .mockResolvedValueOnce([{ id: id(1) }])
        .mockResolvedValueOnce([{ id: id(1), mutedNotificationKinds: [] }]);
      const out = await service.request(MANAGER, CLIENT, dto());
      expect(rev.create).toHaveBeenCalledTimes(1);
      const arg = rev.create.mock.calls[0]?.[0] as {
        data: {
          requestedById: string;
          changes: { create: { toStatus: string } };
        };
      };
      expect(arg.data.requestedById).toBe(MANAGER.id);
      expect(arg.data.changes.create.toStatus).toBe('PENDING');
      expect(notification.createMany).toHaveBeenCalled();
      expect(out.status).toBe('PENDING');
    });

    it('creates the baseline revision for a client that never had one', async () => {
      user.findMany.mockResolvedValue([]);
      await service.request(BOSS, CLIENT, dto());
      expect(rev.create).toHaveBeenCalledTimes(2);
      const baseline = rev.create.mock.calls[0]?.[0] as {
        data: { reason: string; status: string };
      };
      expect(baseline.data.status).toBe('APPROVED');
      expect(baseline.data.reason).toMatch(/Terms in place/);
      expect(notification.createMany).not.toHaveBeenCalled();
    });

    it('refuses terms already in force that day', async () => {
      rev.findFirst
        .mockResolvedValueOnce({ id: id(60) })
        .mockResolvedValueOnce(
          revRow({ status: 'APPROVED', id: id(60), feePaise: 200 }),
        )
        .mockResolvedValueOnce(null);
      await expect(
        service.request(BOSS, CLIENT, dto({ feePaise: 200 })),
      ).rejects.toThrow(/already in force/);
    });

    it('refuses a second open revision', async () => {
      rev.findFirst
        .mockResolvedValueOnce({ id: id(60) })
        .mockResolvedValueOnce(
          revRow({ status: 'APPROVED', id: id(60), feePaise: 100 }),
        )
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: id(61) });
      await expect(service.request(BOSS, CLIENT, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('turns a unique violation from a racing request into a conflict', async () => {
      rev.findFirst.mockResolvedValueOnce({ id: id(60) });
      rev.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.request(BOSS, CLIENT, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rethrows any other failure', async () => {
      rev.findFirst.mockResolvedValueOnce({ id: id(60) });
      rev.create.mockRejectedValue(new Error('boom'));
      await expect(service.request(BOSS, CLIENT, dto())).rejects.toThrow(
        'boom',
      );
    });

    it('answers 404 when the client row is gone at the lock', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(service.request(BOSS, CLIENT, dto())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('cancelPending', () => {
    it('cancels each open row and logs only the ones it changed', async () => {
      rev.findMany.mockResolvedValue([{ id: id(1) }, { id: id(2) }]);
      rev.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      await service.cancelPending(tx, BOSS, CLIENT, 'Client changed');
      expect(change.create).toHaveBeenCalledTimes(1);
      expect(change.create).toHaveBeenCalledWith({
        data: {
          revisionId: id(1),
          fromStatus: 'PENDING',
          toStatus: 'CANCELLED',
          note: 'Client changed',
          changedById: BOSS.id,
        },
      });
    });
  });

  describe('decisions', () => {
    const run = (
      caller: typeof BOSS | typeof MANAGER,
      action: 'approve' | 'reject' | 'cancel',
    ) => {
      if (action === 'approve') {
        return service.approve(caller, CLIENT, id(50), { note: 'ok' });
      }
      if (action === 'reject') {
        return service.reject(caller, CLIENT, id(50), { note: 'no' });
      }
      return service.cancel(caller, CLIENT, id(50));
    };

    beforeEach(() => {
      rev.findFirst.mockResolvedValue({
        id: id(50),
        clientId: CLIENT,
        requestedById: id(2),
      });
    });

    it('is a 404 when the revision is outside scope', async () => {
      rev.findFirst.mockResolvedValue(null);
      await expect(run(BOSS, 'approve')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('stops a non-owner deciding their own request', async () => {
      await expect(run(MANAGER, 'approve')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(run(MANAGER, 'reject')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lets only the requester cancel', async () => {
      await expect(run(BOSS, 'cancel')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lets the requester cancel without notifying anyone', async () => {
      const out = await run(MANAGER, 'cancel');
      expect(out).toBeDefined();
      const arg = rev.updateMany.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).toEqual({ status: 'CANCELLED', decisionNote: null });
      expect(notification.createMany).not.toHaveBeenCalled();
    });

    it('refuses a revision already decided', async () => {
      rev.findUniqueOrThrow.mockResolvedValue(revRow({ status: 'APPROVED' }));
      await expect(run(BOSS, 'approve')).rejects.toThrow(/already decided/);
    });

    it('refuses an approval once the date has passed', async () => {
      rev.findUniqueOrThrow.mockResolvedValue(
        revRow({ effectiveFrom: new Date('2026-11-01T00:00:00Z') }),
      );
      await expect(run(BOSS, 'approve')).rejects.toThrow(/has passed/);
    });

    it('allows a rejection even when the date has passed', async () => {
      rev.findUniqueOrThrow.mockResolvedValue(
        revRow({ effectiveFrom: new Date('2026-11-01T00:00:00Z') }),
      );
      await expect(run(BOSS, 'reject')).resolves.toBeDefined();
    });

    it('conflicts when the guarded update finds nothing', async () => {
      rev.updateMany.mockResolvedValue({ count: 0 });
      await expect(run(BOSS, 'approve')).rejects.toThrow(/already decided/);
    });

    it('applies the terms to the client when approved for today', async () => {
      client.findUniqueOrThrow.mockResolvedValue({
        ...flat(999),
        name: 'Deepa Textiles',
        managerId: id(2),
      });
      user.findMany.mockResolvedValue([
        { id: id(2), mutedNotificationKinds: [] },
      ]);
      await run(BOSS, 'approve');
      expect(client.update).toHaveBeenCalled();
      expect(snapshot.create).toHaveBeenCalled();
      expect(notification.createMany).toHaveBeenCalled();
    });

    it('leaves the client alone when its live terms already match', async () => {
      client.findUniqueOrThrow.mockResolvedValue({
        ...flat(100),
        name: 'Deepa Textiles',
        managerId: id(2),
      });
      await run(BOSS, 'approve');
      expect(client.update).not.toHaveBeenCalled();
    });

    it('does not touch the client for a later-dated approval', async () => {
      rev.findUniqueOrThrow.mockResolvedValue(
        revRow({ effectiveFrom: new Date('2026-12-01T00:00:00Z') }),
      );
      await run(BOSS, 'approve');
      expect(client.update).not.toHaveBeenCalled();
    });

    it('does not tell an archived requester', async () => {
      user.findUniqueOrThrow.mockResolvedValue({
        role: 'MANAGER',
        archivedAt: new Date(),
      });
      await run(BOSS, 'reject');
      expect(notification.createMany).not.toHaveBeenCalled();
    });

    it('does not tell a Manager who no longer runs the client', async () => {
      client.findUniqueOrThrow.mockResolvedValue({
        ...flat(100),
        name: 'Deepa Textiles',
        managerId: id(77),
      });
      await run(BOSS, 'reject');
      expect(notification.createMany).not.toHaveBeenCalled();
    });

    it('always tells an Owner requester, with the decision note', async () => {
      rev.findFirst.mockResolvedValue({
        id: id(50),
        clientId: CLIENT,
        requestedById: id(1),
      });
      rev.findUniqueOrThrow.mockResolvedValue(
        revRow({
          requestedBy: { id: id(1), name: 'Deepa' },
          decisionNote: 'Fine.',
        }),
      );
      user.findUniqueOrThrow.mockResolvedValue({
        role: 'BOSS',
        archivedAt: null,
      });
      client.findUniqueOrThrow.mockResolvedValue({
        ...flat(100),
        name: 'Deepa Textiles',
        managerId: id(77),
      });
      user.findMany.mockResolvedValue([
        { id: id(1), mutedNotificationKinds: [] },
      ]);
      await service.approve(MANAGER, CLIENT, id(50), {});
      const arg = notification.createMany.mock.calls[0]?.[0] as {
        data: { message: string }[];
      };
      expect(arg.data[0]?.message).toContain('approved');
      expect(arg.data[0]?.message).toContain('Fine.');
    });

    it('does not notify when the owner decides their own request', async () => {
      rev.findFirst.mockResolvedValue({
        id: id(50),
        clientId: CLIENT,
        requestedById: id(1),
      });
      rev.findUniqueOrThrow.mockResolvedValue(
        revRow({ requestedBy: { id: id(1), name: 'Deepa' } }),
      );
      await service.approve(BOSS, CLIENT, id(50), {});
      expect(notification.createMany).not.toHaveBeenCalled();
    });
  });

  describe('inForce', () => {
    it('answers the last approved revision with its end day', async () => {
      rev.findFirst
        .mockResolvedValueOnce(
          revRow({ status: 'APPROVED', decidedById: id(1) }),
        )
        .mockResolvedValueOnce({
          effectiveFrom: new Date('2027-01-01T00:00:00Z'),
        });
      const found = await service.inForce(CLIENT, TODAY);
      expect(found).toMatchObject({
        revisionId: id(50),
        effectiveTo: '2026-12-31',
        decidedById: id(1),
      });
    });

    it('is open ended when nothing follows', async () => {
      rev.findFirst
        .mockResolvedValueOnce(revRow({ status: 'APPROVED' }))
        .mockResolvedValueOnce(null);
      const found = await service.inForce(CLIENT, TODAY);
      expect(found?.effectiveTo).toBeNull();
    });

    it('is null for a day before the first revision', async () => {
      rev.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: id(1) });
      expect(await service.inForce(CLIENT, '2020-01-01')).toBeNull();
    });

    it('answers the live terms for a client with no revisions', async () => {
      const found = await service.inForce(CLIENT, TODAY);
      expect(found).toMatchObject({ revisionId: null, decidedById: null });
      expect(found?.terms.feePaise).toBe(100);
    });

    it('is null when the client is gone', async () => {
      client.findUnique.mockResolvedValue(null);
      expect(await service.inForce(CLIENT, TODAY)).toBeNull();
    });
  });

  describe('inForceFor', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.inForceFor(MANAGER, CLIENT, TODAY),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('answers nulls when no terms apply', async () => {
      client.findUnique.mockResolvedValue(null);
      expect(await service.inForceFor(BOSS, CLIENT, TODAY)).toEqual({
        on: TODAY,
        revisionId: null,
        effectiveFrom: null,
        effectiveTo: null,
        terms: null,
      });
    });

    it('answers the terms in force', async () => {
      const out = await service.inForceFor(BOSS, CLIENT, TODAY);
      expect(out.terms?.feePaise).toBe(100);
    });
  });

  describe('partsOf', () => {
    const approved = (over: Record<string, unknown> = {}) =>
      revRow({ status: 'APPROVED', ...over });

    it('prices a month whole on the last day terms when none apply on the first', async () => {
      rev.findFirst
        .mockResolvedValueOnce(null) // first day: no current
        .mockResolvedValueOnce({ id: 'x' }) // but a revision exists later
        .mockResolvedValueOnce(approved()) // last day: current
        .mockResolvedValueOnce(null); // no next
      const out = await service.partsOf(CLIENT, '2026-11');
      expect(out?.parts).toHaveLength(1);
      expect(out?.parts[0]).toMatchObject({ from: '2026-11-01', days: 30 });
      expect(out?.modelChanges).toBe(false);
    });

    it('is null when no terms apply at all', async () => {
      rev.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'x' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'x' });
      expect(await service.partsOf(CLIENT, '2026-11')).toBeNull();
    });

    it('cuts the month at a mid-month revision and flags a model change', async () => {
      rev.findFirst
        .mockResolvedValueOnce(approved())
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(approved({ model: 'PER_HEAD', feePaise: 5 }))
        .mockResolvedValueOnce(null);
      rev.findMany.mockResolvedValue([
        { effectiveFrom: new Date('2026-11-11T00:00:00Z') },
      ]);
      const out = await service.partsOf(CLIENT, '2026-11');
      expect(out?.parts.map((p) => p.days)).toEqual([10, 20]);
      expect(out?.modelChanges).toBe(true);
    });

    it('is null when a cut day has no terms', async () => {
      rev.findFirst
        .mockResolvedValueOnce(approved())
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'x' });
      rev.findMany.mockResolvedValue([
        { effectiveFrom: new Date('2026-11-11T00:00:00Z') },
      ]);
      expect(await service.partsOf(CLIENT, '2026-11')).toBeNull();
    });
  });

  describe('applyInForce', () => {
    it('looks each client up once and keeps the column when nothing answers', async () => {
      const clients = [
        { id: 'a', feePaise: 1 as number | null },
        { id: 'a', feePaise: 2 as number | null },
        { id: 'b', feePaise: 7 as number | null },
      ];
      client.findUnique
        .mockResolvedValueOnce(flat(500))
        .mockResolvedValueOnce(null);
      await service.applyInForce(clients, TODAY);
      expect(clients.map((c) => c.feePaise)).toEqual([500, 500, 7]);
    });
  });

  describe('syncToday and syncDue', () => {
    const approvedDue = (fee: number, decidedById: string | null = id(1)) =>
      revRow({ status: 'APPROVED', decidedById, feePaise: fee });

    it('writes the due terms when the live row differs', async () => {
      rev.findFirst
        .mockResolvedValueOnce(approvedDue(300))
        .mockResolvedValueOnce(null);
      await service.syncToday(CLIENT);
      expect(client.update).toHaveBeenCalled();
    });

    it('writes nothing when the live row is in sync', async () => {
      rev.findFirst
        .mockResolvedValueOnce(approvedDue(100))
        .mockResolvedValueOnce(null);
      client.findUniqueOrThrow.mockResolvedValue(flat(100));
      await service.syncToday(CLIENT);
      expect(client.update).not.toHaveBeenCalled();
    });

    it('writes nothing for a client with no revision or no decider', async () => {
      await service.syncToday(CLIENT);
      rev.findFirst
        .mockResolvedValueOnce(approvedDue(300, null))
        .mockResolvedValueOnce(null);
      await service.syncToday(CLIENT);
      expect(client.update).not.toHaveBeenCalled();
    });

    it('counts updated and failed clients and pages through the clients', async () => {
      rev.findMany
        .mockResolvedValueOnce([
          { clientId: 'c1' },
          { clientId: 'c2' },
          { clientId: 'c3' },
        ])
        .mockResolvedValueOnce([{ clientId: 'c4' }]);
      rev.findFirst.mockImplementation(
        (args: { where: { effectiveFrom?: { gt?: unknown } } }) =>
          Promise.resolve(
            args.where.effectiveFrom?.gt ? null : approvedDue(300),
          ),
      );
      client.findUnique
        .mockResolvedValueOnce(flat(100)) // c1 differs
        .mockResolvedValueOnce(flat(300)) // c2 in sync
        .mockRejectedValueOnce(new Error('db')) // c3 fails
        .mockResolvedValueOnce(null); // c4 live row gone, counts as in sync
      client.findUniqueOrThrow.mockResolvedValue(flat(100));
      const result = await service.syncDue(new Date('2026-11-13T06:00:00Z'), {
        pageSize: 3,
      });
      expect(result).toEqual({ updated: 1, failed: 1 });
      expect(rev.findMany).toHaveBeenCalledTimes(2);
      const second = rev.findMany.mock.calls[1]?.[0] as {
        where: { clientId: { gt: string } };
      };
      expect(second.where.clientId).toEqual({ gt: 'c3' });
    });

    it('reads every past revision on a full pass', async () => {
      await service.syncDue(new Date('2026-11-13T06:00:00Z'), { full: true });
      const arg = rev.findMany.mock.calls[0]?.[0] as {
        where: { effectiveFrom: { gte?: Date } };
      };
      expect(arg.where.effectiveFrom.gte).toBeUndefined();
    });

    it('limits a normal pass to yesterday and today', async () => {
      await service.syncDue();
      const arg = rev.findMany.mock.calls[0]?.[0] as {
        where: { effectiveFrom: { gte?: Date } };
      };
      expect(arg.where.effectiveFrom.gte).toEqual(
        new Date('2026-11-12T00:00:00Z'),
      );
    });

    it('skips a client with nothing due', async () => {
      rev.findMany.mockResolvedValue([{ clientId: 'c1' }]);
      const result = await service.syncDue();
      expect(result).toEqual({ updated: 0, failed: 0 });
    });

    it('counts a failure that is not an Error object', async () => {
      rev.findMany.mockResolvedValue([{ clientId: 'c1' }]);
      rev.findFirst.mockRejectedValue('weird');
      const result = await service.syncDue();
      expect(result.failed).toBe(1);
    });
  });

  describe('direct writes', () => {
    it('setNow records an approved row for today and applies the terms', async () => {
      rev.findFirst.mockResolvedValue({ id: id(60) });
      await service.setNow(tx, CLIENT, flatTerms(700), BOSS);
      expect(rev.create).toHaveBeenCalled();
      expect(client.update).toHaveBeenCalled();
    });

    it('stores slab rules as JSON on the revision columns', async () => {
      rev.findFirst.mockResolvedValue({ id: id(60) });
      await service.recordApprovedToday(
        tx,
        CLIENT,
        {
          ...flatTerms(0),
          model: 'SLAB',
          feePaise: null,
          slabs: [{ upToCtcPaise: null, flatPaise: 5, basisPoints: null }],
        },
        BOSS,
        'Edited with the client',
      );
      const arg = rev.create.mock.calls[0]?.[0] as {
        data: { feeRules: unknown };
      };
      expect(arg.data.feeRules).toEqual([
        { upToCtcPaise: null, flatPaise: 5, basisPoints: null },
      ]);
      expect(client.update).not.toHaveBeenCalled();
    });
  });
});
