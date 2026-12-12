import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PoliciesService } from './policies.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('PoliciesService rules', () => {
  const OWNER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    name: 'Deepa',
    role: 'BOSS' as const,
  };
  const RECRUITER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    name: 'Deepa',
    role: 'RECRUITER' as const,
  };
  const row = {
    id: id(10),
    title: 'Leave policy',
    body: 'Apply a week ahead.',
    version: 2,
    createdBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      name: 'Deepa',
      role: 'BOSS' as const,
    },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    updatedAt: new Date('2026-10-12T12:00:00Z'),
    archivedAt: null,
    acknowledgements: [] as { version: number; createdAt: Date }[],
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let ackCreateMany: ReturnType<typeof vi.fn>;
  let userCount: ReturnType<typeof vi.fn>;
  let service: PoliciesService;
  const txUpdate = vi.fn();
  const txCreate = vi.fn();
  const txUserFindMany = vi.fn();
  const txNotifyMany = vi.fn();
  const changeCreate = vi.fn();
  const queryRaw = vi.fn();

  beforeEach(() => {
    findFirst = vi.fn();
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    ackCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    userCount = vi.fn().mockResolvedValue(3);
    txUpdate.mockReset().mockResolvedValue({ ...row, version: 3 });
    changeCreate.mockReset().mockResolvedValue({});
    txCreate.mockReset().mockResolvedValue({ ...row, version: 1 });
    txUserFindMany.mockReset().mockResolvedValue([{ id: id(2) }]);
    txNotifyMany.mockReset().mockResolvedValue({ count: 1 });
    queryRaw.mockReset();
    const tx = {
      $queryRaw: queryRaw,
      policy: { update: txUpdate, create: txCreate },
      user: { findMany: txUserFindMany },
      notification: { createMany: txNotifyMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      policyChange: { create: changeCreate },
    };
    const prisma = {
      policy: { findFirst, updateMany },
      policyAcknowledgement: { createMany: ackCreateMany },
      user: { count: userCount },
      $transaction: (run: (t: typeof tx) => unknown) => run(tx),
    } as unknown as PrismaService;
    service = new PoliciesService(prisma);
  });

  describe('publish (T-804)', () => {
    it('asks the people who report up to the author to read it, in the same transaction', async () => {
      await service.publish(OWNER, { title: row.title, body: row.body });
      expect(txUserFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                OR: [
                  { reportsToId: OWNER.id },
                  { reportsTo: { reportsToId: OWNER.id } },
                  { reportsTo: { reportsTo: { reportsToId: OWNER.id } } },
                ],
              },
              {
                agencyId: OWNER.agencyId,
                archivedAt: null,
                id: { not: OWNER.id },
              },
            ],
          },
        }),
      );
      expect(txNotifyMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(2),
            kind: 'POLICY_PUBLISHED',
            message: `Deepa published a policy: ${row.title}. Please read it and confirm.`,
          },
        ],
        skipDuplicates: undefined,
      });
    });
  });

  describe('revise', () => {
    const dto = {
      title: 'Leave policy',
      body: 'Apply two weeks ahead.',
      version: 2,
    };

    it('adds 1 to the version and logs it with the person from the session', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 2 },
      ]);
      const res = await service.revise(OWNER, row.id, dto);
      expect(txUpdate.mock.calls[0]?.[0]).toMatchObject({
        data: { body: dto.body, version: 3 },
      });
      expect(changeCreate.mock.calls[0]?.[0]).toMatchObject({
        data: { fromVersion: 2, toVersion: 3, changedById: OWNER.id },
      });
      expect(res.version).toBe(3);
      expect(txNotifyMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(2),
            kind: 'POLICY_PUBLISHED',
            message: `Deepa published version 3 of ${dto.title}. Please read it and confirm again.`,
          },
        ],
        skipDuplicates: undefined,
      });
    });

    it('is a 409 when a newer version was published since', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 3 },
      ]);
      await expect(service.revise(OWNER, row.id, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('is a 400 when nothing changed, so nobody is asked again for the same text', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 2 },
      ]);
      await expect(
        service.revise(OWNER, row.id, { ...dto, body: row.body }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it('is a 404 when archived or missing', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(service.revise(OWNER, row.id, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('acknowledge', () => {
    it('records the tick for the session user and the version read', async () => {
      findFirst
        .mockResolvedValueOnce({ version: 2 })
        .mockResolvedValueOnce(row);
      await service.acknowledge(RECRUITER, row.id, { version: 2 });
      expect(ackCreateMany).toHaveBeenCalledWith({
        data: [{ policyId: row.id, userId: RECRUITER.id, version: 2 }],
        skipDuplicates: true,
      });
    });

    it('is a 409 for a version that is no longer current', async () => {
      findFirst.mockResolvedValue({ version: 3 });
      await expect(
        service.acknowledge(RECRUITER, row.id, { version: 2 }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ackCreateMany).not.toHaveBeenCalled();
    });

    it('is a 404 for an archived or missing policy', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.acknowledge(RECRUITER, row.id, { version: 2 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a tick on an older version does not count as acknowledged', async () => {
      findFirst.mockResolvedValueOnce({ version: 2 }).mockResolvedValueOnce({
        ...row,
        acknowledgements: [{ version: 1, createdAt: new Date() }],
      });
      const res = await service.acknowledge(RECRUITER, row.id, { version: 2 });
      expect(res.acknowledgedAt).toBeNull();
    });
  });

  it('shows the pending count to the Owner only, not to a Recruiter', async () => {
    findFirst
      .mockResolvedValueOnce({ version: 2 })
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ version: 2 })
      .mockResolvedValueOnce(row);
    expect(
      (await service.acknowledge(OWNER, row.id, { version: 2 })).pendingCount,
    ).toBe(3);
    expect(
      (await service.acknowledge(RECRUITER, row.id, { version: 2 }))
        .pendingCount,
    ).toBeNull();
    expect(userCount).toHaveBeenCalledTimes(1);
  });

  it('a second archive is a 404 and keeps the first time', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(OWNER, row.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('PoliciesService reads and scope', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const OWNER = {
    agencyId: AGENCY,
    id: id(1),
    name: 'Deepa',
    role: 'BOSS' as const,
  };
  const MANAGER = {
    agencyId: AGENCY,
    id: id(3),
    name: 'Deepa',
    role: 'MANAGER' as const,
  };
  const RECRUITER = {
    agencyId: AGENCY,
    id: id(2),
    name: 'Deepa',
    role: 'RECRUITER' as const,
  };
  const policyRow = (over: Record<string, unknown> = {}) => ({
    id: id(10),
    title: 'Leave policy',
    body: 'Apply a week ahead.',
    version: 3,
    createdBy: { id: id(1), name: 'Deepa', role: 'BOSS' as const },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    updatedAt: new Date('2026-10-12T12:00:00Z'),
    archivedAt: null as Date | null,
    acknowledgements: [] as { version: number; createdAt: Date }[],
    ...over,
  });
  let policy: {
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  let user: {
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
  };
  let policyChange: {
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
  };
  let ack: { groupBy: ReturnType<typeof vi.fn> };
  let service: PoliciesService;

  beforeEach(() => {
    policy = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    };
    user = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    policyChange = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    ack = { groupBy: vi.fn().mockResolvedValue([]) };
    const prisma = {
      policy,
      user,
      policyChange,
      policyAcknowledgement: ack,
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    service = new PoliciesService(prisma);
  });

  describe('list', () => {
    it('hides archived policies and those of another agency, on rows and count', async () => {
      await service.list(OWNER, { page: 1, pageSize: 20 });
      const where = {
        AND: [{ archivedAt: null }, { createdBy: { agencyId: AGENCY } }],
      };
      expect(policy.findMany.mock.calls[0]?.[0]).toMatchObject({ where });
      expect(policy.count).toHaveBeenCalledWith({ where });
    });

    it('adds a case-insensitive title-or-body search only when q is set', async () => {
      await service.list(OWNER, { page: 1, pageSize: 20, q: 'leave' });
      const contains = { contains: 'leave', mode: 'insensitive' };
      expect(policy.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { archivedAt: null },
            { createdBy: { agencyId: AGENCY } },
            { OR: [{ title: contains }, { body: contains }] },
          ],
        },
      });
    });

    it('orders by title then id and pages from the query', async () => {
      await service.list(OWNER, { page: 2, pageSize: 10 });
      expect(policy.findMany.mock.calls[0]?.[0]).toMatchObject({
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      });
    });

    it('gives the Owner a pending count per row and a Recruiter null with no count query', async () => {
      policy.findMany.mockResolvedValue([policyRow()]);
      policy.count.mockResolvedValue(1);
      user.count.mockResolvedValue(4);
      const asOwner = await service.list(OWNER, { page: 1, pageSize: 20 });
      expect(asOwner.items[0]?.pendingCount).toBe(4);
      expect(user.count).toHaveBeenCalledTimes(1);
      expect(ack.groupBy).toHaveBeenCalledTimes(1);
      user.count.mockClear();
      ack.groupBy.mockClear();
      const asRecruiter = await service.list(RECRUITER, {
        page: 1,
        pageSize: 20,
      });
      expect(asRecruiter.items[0]?.pendingCount).toBeNull();
      expect(user.count).not.toHaveBeenCalled();
      expect(ack.groupBy).not.toHaveBeenCalled();
    });

    it('runs no pending count for an empty page and keeps the total', async () => {
      policy.count.mockResolvedValue(3);
      const out = await service.list(OWNER, { page: 50, pageSize: 20 });
      expect(out).toEqual({ items: [], total: 3, page: 50, pageSize: 20 });
      expect(user.count).not.toHaveBeenCalled();
      expect(ack.groupBy).not.toHaveBeenCalled();
    });

    it('ticks only the current version: an older tick is null, the current one is its ISO time', async () => {
      const tick = new Date('2026-11-01T08:00:00Z');
      policy.findMany.mockResolvedValue([
        policyRow({
          id: id(11),
          acknowledgements: [{ version: 2, createdAt: tick }],
        }),
        policyRow({
          id: id(12),
          acknowledgements: [{ version: 3, createdAt: tick }],
        }),
      ]);
      const out = await service.list(RECRUITER, { page: 1, pageSize: 20 });
      expect(out.items.map((i) => i.acknowledgedAt)).toEqual([
        null,
        '2026-11-01T08:00:00.000Z',
      ]);
    });

    it('selects only the caller own acknowledgements', async () => {
      await service.list(RECRUITER, { page: 1, pageSize: 20 });
      const select = policy.findMany.mock.calls[0]?.[0].select;
      expect(select.acknowledgements.where).toEqual({ userId: RECRUITER.id });
    });
  });

  describe('pending', () => {
    it('is a 404 for a policy outside the agency or archived, with no people read', async () => {
      policy.findFirst.mockResolvedValue(null);
      await expect(
        service.pending(OWNER, id(10), { page: 1, pageSize: 20 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(policy.findFirst).toHaveBeenCalledWith({
        where: {
          id: id(10),
          archivedAt: null,
          createdBy: { agencyId: AGENCY },
        },
        select: { id: true, version: true },
      });
      expect(user.findMany).not.toHaveBeenCalled();
    });

    it('lists the live people in scope who have not ticked the current version', async () => {
      policy.findFirst.mockResolvedValue({ id: id(10), version: 3 });
      user.findMany.mockResolvedValue([{ id: id(2) }]);
      user.count.mockResolvedValue(7);
      const out = await service.pending(MANAGER, id(10), {
        page: 2,
        pageSize: 5,
      });
      const where = {
        AND: [
          {
            OR: [
              { reportsToId: MANAGER.id },
              { reportsTo: { reportsToId: MANAGER.id } },
            ],
          },
          { archivedAt: null },
          {
            policyAcknowledgements: { none: { policyId: id(10), version: 3 } },
          },
        ],
      };
      expect(user.findMany.mock.calls[0]?.[0]).toMatchObject({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      });
      expect(user.count).toHaveBeenCalledWith({ where });
      expect(out).toEqual({
        items: [{ id: id(2) }],
        total: 7,
        page: 2,
        pageSize: 5,
      });
    });

    it('binds the Owner audience to the agency', async () => {
      policy.findFirst.mockResolvedValue({ id: id(10), version: 3 });
      await service.pending(OWNER, id(10), { page: 1, pageSize: 20 });
      expect(user.count.mock.calls[0]?.[0].where.AND[0]).toEqual({
        agencyId: AGENCY,
      });
    });
  });

  describe('changes', () => {
    it('is a 404 for a policy outside the agency', async () => {
      policy.findFirst.mockResolvedValue(null);
      await expect(
        service.changes(OWNER, id(10), { page: 1, pageSize: 20 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(policy.findFirst).toHaveBeenCalledWith({
        where: { id: id(10), createdBy: { agencyId: AGENCY } },
        select: { id: true },
      });
      expect(policyChange.findMany).not.toHaveBeenCalled();
    });

    it('reads an archived policy log, newest version first, with ISO times', async () => {
      policy.findFirst.mockResolvedValue({ id: id(10) });
      policyChange.findMany.mockResolvedValue([
        {
          id: id(20),
          fromVersion: null,
          toVersion: 1,
          title: 'Leave policy',
          body: 'x',
          changedBy: { id: id(1) },
          createdAt: new Date('2026-10-09T12:00:00Z'),
        },
      ]);
      policyChange.count.mockResolvedValue(1);
      const out = await service.changes(OWNER, id(10), {
        page: 1,
        pageSize: 20,
      });
      expect(policyChange.findMany.mock.calls[0]?.[0]).toMatchObject({
        where: { policyId: id(10) },
        orderBy: [{ toVersion: 'desc' }, { id: 'desc' }],
      });
      expect(out.items[0]).toMatchObject({
        fromVersion: null,
        toVersion: 1,
        createdAt: '2026-10-09T12:00:00.000Z',
      });
      expect(out.total).toBe(1);
    });

    it('past the last page returns no items and keeps the total', async () => {
      policy.findFirst.mockResolvedValue({ id: id(10) });
      policyChange.count.mockResolvedValue(4);
      const out = await service.changes(OWNER, id(10), {
        page: 5,
        pageSize: 20,
      });
      expect(out).toEqual({ items: [], total: 4, page: 5, pageSize: 20 });
    });
  });

  describe('archive and read', () => {
    it('hides a live policy of the agency and returns it archived', async () => {
      policy.updateMany.mockResolvedValue({ count: 1 });
      policy.findFirst.mockResolvedValue(
        policyRow({ archivedAt: new Date('2026-12-06T05:00:00Z') }),
      );
      user.count.mockResolvedValue(2);
      const out = await service.archive(OWNER, id(10));
      expect(policy.updateMany).toHaveBeenCalledWith({
        where: {
          id: id(10),
          archivedAt: null,
          createdBy: { agencyId: AGENCY },
        },
        data: { archivedAt: expect.any(Date) },
      });
      expect(policy.findFirst.mock.calls[0]?.[0].where).toEqual({
        id: id(10),
        createdBy: { agencyId: AGENCY },
      });
      expect(out.archivedAt).toBe('2026-12-06T05:00:00.000Z');
      expect(out.pendingCount).toBe(2);
    });

    it('a policy of another agency is a 404 and nothing is re-read', async () => {
      policy.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(OWNER, id(10))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(policy.findFirst).not.toHaveBeenCalled();
    });

    it('is a 404 when the re-read after a write finds nothing', async () => {
      policy.updateMany.mockResolvedValue({ count: 1 });
      policy.findFirst.mockResolvedValue(null);
      await expect(service.archive(OWNER, id(10))).rejects.toMatchObject({
        message: 'This policy was not found.',
      });
    });
  });

  describe('acknowledge scope', () => {
    it('looks the policy up in the agency, live only, and writes no tick for a 404', async () => {
      policy.findFirst.mockResolvedValue(null);
      const createMany = vi.fn();
      const prisma = {
        policy,
        policyAcknowledgement: { createMany },
        user,
      } as unknown as PrismaService;
      await expect(
        new PoliciesService(prisma).acknowledge(RECRUITER, id(10), {
          version: 3,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(policy.findFirst).toHaveBeenCalledWith({
        where: {
          id: id(10),
          archivedAt: null,
          createdBy: { agencyId: AGENCY },
        },
        select: { version: true },
      });
      expect(createMany).not.toHaveBeenCalled();
    });
  });
});

describe('PoliciesService write branches', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const OWNER = {
    agencyId: AGENCY,
    id: id(1),
    name: 'Deepa',
    role: 'BOSS' as const,
  };
  const created = {
    id: id(10),
    title: 'Leave policy',
    body: 'Apply a week ahead.',
    version: 1,
    createdBy: { id: id(1), name: 'Deepa', role: 'BOSS' as const },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    updatedAt: new Date('2026-10-09T12:00:00Z'),
    archivedAt: null,
    acknowledgements: [],
  };

  function build(audience: { id: string }[]) {
    const changeCreate = vi.fn().mockResolvedValue({});
    const notifyMany = vi.fn().mockResolvedValue({ count: 0 });
    const update = vi.fn().mockResolvedValue({ ...created, version: 2 });
    const queryRaw = vi.fn();
    const tx = {
      $queryRaw: queryRaw,
      policy: { create: vi.fn().mockResolvedValue(created), update },
      user: { findMany: vi.fn().mockResolvedValue(audience) },
      notification: { createMany: notifyMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      policyChange: { create: changeCreate },
    };
    const prisma = {
      user: { count: vi.fn().mockResolvedValue(0) },
      $transaction: (run: (t: typeof tx) => unknown) => run(tx),
    } as unknown as PrismaService;
    return {
      service: new PoliciesService(prisma),
      tx,
      changeCreate,
      notifyMany,
      update,
      queryRaw,
    };
  }

  it('publishes version 1 with a first log row that has no from version', async () => {
    const { service, tx, changeCreate } = build([{ id: id(2) }]);
    await service.publish(OWNER, { title: created.title, body: created.body });
    expect(tx.policy.create.mock.calls[0]?.[0].data).toEqual({
      title: created.title,
      body: created.body,
      createdById: OWNER.id,
    });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        policyId: created.id,
        fromVersion: null,
        toVersion: 1,
        title: created.title,
        body: created.body,
        changedById: OWNER.id,
      },
    });
  });

  it('still publishes when nobody reports to the author, with no notice written', async () => {
    const { service, changeCreate, notifyMany } = build([]);
    const out = await service.publish(OWNER, {
      title: created.title,
      body: created.body,
    });
    expect(out.version).toBe(1);
    expect(changeCreate).toHaveBeenCalledTimes(1);
    expect(notifyMany).not.toHaveBeenCalled();
  });

  it('allows a title-only revision and advances the version', async () => {
    const { service, update, queryRaw } = build([]);
    queryRaw.mockResolvedValue([
      { title: 'Old title', body: created.body, version: 1 },
    ]);
    await service.revise(OWNER, created.id, {
      title: 'New title',
      body: created.body,
      version: 1,
    });
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: created.id },
      data: { title: 'New title', body: created.body, version: 2 },
    });
  });

  it('checks the stale version before the no-change rule (409, not 400)', async () => {
    const { service, queryRaw, update } = build([]);
    queryRaw.mockResolvedValue([
      { title: created.title, body: created.body, version: 3 },
    ]);
    await expect(
      service.revise(OWNER, created.id, {
        title: created.title,
        body: created.body,
        version: 2,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('locks the row inside the agency and live policies only', async () => {
    const { service, queryRaw } = build([]);
    queryRaw.mockResolvedValue([]);
    await expect(
      service.revise(OWNER, created.id, {
        title: 'x',
        body: 'y',
        version: 1,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const call = queryRaw.mock.calls[0] ?? [];
    const sql = (call[0] as string[]).join('?');
    expect(sql).toContain('"archivedAt" IS NULL');
    expect(sql).toContain('"agencyId"');
    expect(sql).toContain('FOR UPDATE');
    expect(call.slice(1)).toEqual([created.id, AGENCY]);
  });
});

describe('PoliciesService extra scope and branch rules (r2-22)', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const OTHER_AGENCY = '00000000-0000-4000-8000-000000000002';
  const caller = (
    role: 'BOSS' | 'MANAGER' | 'TL' | 'RECRUITER' | 'ACCOUNTS',
  ) => ({
    agencyId: AGENCY,
    id: id(5),
    name: 'Deepa',
    role,
  });
  const policyRow = (over: Record<string, unknown> = {}) => ({
    id: id(10),
    title: 'Leave policy',
    body: 'Apply a week ahead.',
    version: 3,
    createdBy: { id: id(1), name: 'Deepa', role: 'BOSS' as const },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    updatedAt: new Date('2026-10-12T12:00:00Z'),
    archivedAt: null as Date | null,
    acknowledgements: [] as { version: number; createdAt: Date }[],
    ...over,
  });
  let policy: Record<
    'findMany' | 'count' | 'findFirst',
    ReturnType<typeof vi.fn>
  >;
  let user: Record<'findMany' | 'count', ReturnType<typeof vi.fn>>;
  let createMany: ReturnType<typeof vi.fn>;
  let groupBy: ReturnType<typeof vi.fn>;
  let service: PoliciesService;

  beforeEach(() => {
    groupBy = vi.fn().mockResolvedValue([]);
    policy = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
    };
    user = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    createMany = vi.fn().mockResolvedValue({ count: 0 });
    service = new PoliciesService({
      policy,
      user,
      policyAcknowledgement: { createMany, groupBy },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService);
  });

  it('adds no title or body filter for an empty search string', async () => {
    await service.list(caller('BOSS'), { page: 1, pageSize: 20, q: '' });
    expect(policy.count).toHaveBeenCalledWith({
      where: {
        AND: [{ archivedAt: null }, { createdBy: { agencyId: AGENCY } }],
      },
    });
  });

  it('binds the list to the caller agency, never another one', async () => {
    await service.list(
      { ...caller('RECRUITER'), agencyId: OTHER_AGENCY },
      { page: 1, pageSize: 20 },
    );
    const where = policy.findMany.mock.calls[0]?.[0].where;
    expect(where.AND).toContainEqual({ createdBy: { agencyId: OTHER_AGENCY } });
    expect(where.AND).toContainEqual({ archivedAt: null });
  });

  it('keeps the first tick: a duplicate acknowledgement writes nothing new and returns the policy', async () => {
    const first = new Date('2026-11-01T08:00:00Z');
    policy.findFirst
      .mockResolvedValueOnce({ version: 3 })
      .mockResolvedValueOnce(
        policyRow({ acknowledgements: [{ version: 3, createdAt: first }] }),
      );
    createMany.mockResolvedValue({ count: 0 });
    const out = await service.acknowledge(caller('RECRUITER'), id(10), {
      version: 3,
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [{ policyId: id(10), userId: id(5), version: 3 }],
      skipDuplicates: true,
    });
    expect(out.acknowledgedAt).toBe('2026-11-01T08:00:00.000Z');
    expect(out.pendingCount).toBeNull();
  });

  it('writes no tick for a stale version (409) and reads nothing back', async () => {
    policy.findFirst.mockResolvedValue({ version: 4 });
    await expect(
      service.acknowledge(caller('RECRUITER'), id(10), { version: 3 }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createMany).not.toHaveBeenCalled();
    expect(policy.findFirst).toHaveBeenCalledTimes(1);
  });

  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'pending for a %s matches nobody (the audience scope is empty)',
    async (role) => {
      policy.findFirst.mockResolvedValue({ id: id(10), version: 3 });
      await service.pending(caller(role), id(10), { page: 1, pageSize: 20 });
      const where = user.findMany.mock.calls[0]?.[0].where;
      expect(where.AND[0]).toEqual({ id: { in: [] } });
      expect(where.AND[1]).toEqual({ archivedAt: null });
      expect(user.count).toHaveBeenCalledWith({ where });
    },
  );

  it('gives the Owner an older-version tick as not acknowledged, still with the pending count', async () => {
    policy.findMany.mockResolvedValue([
      policyRow({
        acknowledgements: [
          { version: 2, createdAt: new Date('2026-11-01T08:00:00Z') },
        ],
      }),
    ]);
    policy.count.mockResolvedValue(1);
    user.count.mockResolvedValue(6);
    const out = await service.list(caller('BOSS'), { page: 1, pageSize: 20 });
    expect(out.items[0]?.acknowledgedAt).toBeNull();
    expect(out.items[0]?.pendingCount).toBe(6);
  });

  it('gives a Manager the pending count bound to their own reports, a TL and Accounts none', async () => {
    policy.findMany.mockResolvedValue([policyRow()]);
    policy.count.mockResolvedValue(1);
    user.count.mockResolvedValue(2);
    const asManager = await service.list(caller('MANAGER'), {
      page: 1,
      pageSize: 20,
    });
    expect(asManager.items[0]?.pendingCount).toBe(2);
    expect(user.count.mock.calls[0]?.[0].where.AND[0]).toEqual({
      OR: [{ reportsToId: id(5) }, { reportsTo: { reportsToId: id(5) } }],
    });
    user.count.mockClear();
    for (const role of ['TL', 'ACCOUNTS'] as const) {
      const out = await service.list(caller(role), { page: 1, pageSize: 20 });
      expect(out.items[0]?.pendingCount).toBeNull();
    }
    expect(user.count).not.toHaveBeenCalled();
  });

  it('counts pending for the whole page in one user count and one grouped tick query', async () => {
    policy.findMany.mockResolvedValue([
      policyRow({ id: id(11), version: 1 }),
      policyRow({ id: id(12), version: 4 }),
      policyRow({ id: id(13), version: 2 }),
    ]);
    policy.count.mockResolvedValue(3);
    user.count.mockResolvedValue(10);
    groupBy.mockResolvedValue([
      { policyId: id(11), _count: { _all: 9 } },
      { policyId: id(12), _count: { _all: 1 } },
    ]);
    const out = await service.list(caller('BOSS'), { page: 1, pageSize: 20 });
    expect(out.items.map((i) => i.pendingCount)).toEqual([1, 9, 10]);
    expect(user.count).toHaveBeenCalledTimes(1);
    expect(groupBy).toHaveBeenCalledTimes(1);
    const audience = user.count.mock.calls[0]?.[0].where;
    expect(audience.AND[1]).toEqual({ archivedAt: null });
    expect(groupBy).toHaveBeenCalledWith({
      by: ['policyId'],
      where: {
        OR: [
          { policyId: id(11), version: 1 },
          { policyId: id(12), version: 4 },
          { policyId: id(13), version: 2 },
        ],
        user: audience,
      },
      _count: { _all: true },
    });
  });

  it('never reports a negative pending count', async () => {
    policy.findMany.mockResolvedValue([policyRow({ id: id(11), version: 1 })]);
    policy.count.mockResolvedValue(1);
    user.count.mockResolvedValue(2);
    groupBy.mockResolvedValue([{ policyId: id(11), _count: { _all: 5 } }]);
    const out = await service.list(caller('BOSS'), { page: 1, pageSize: 20 });
    expect(out.items[0]?.pendingCount).toBe(0);
  });

});
