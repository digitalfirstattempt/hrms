import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES, type Role } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID, inAgency } from '../common/agency.js';
import { notifyCover } from '../common/cover-notices.js';
import { clientWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  moveLeadsToCover,
  returnLeadsFromCover,
} from './client-cover-leads.js';
import { ClientCoversService } from './client-covers.service.js';

vi.mock('../common/cover-notices.js', () => ({ notifyCover: vi.fn() }));
vi.mock('./client-cover-leads.js', () => ({
  moveLeadsToCover: vi.fn(),
  returnLeadsFromCover: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const COVER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const person = (id: string, role: Role = 'MANAGER') => ({
  id,
  name: 'Deepa',
  role,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const OWNER = person('0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d', 'BOSS');
const FROM = person('6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e');
const TO = person('1d2e3f4a-5b6c-4d7e-8f90-a1b2c3d4e5f6');

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const staff = (p: { id: string }, over: Record<string, unknown> = {}) => ({
  id: p.id,
  name: 'Deepa',
  role: 'MANAGER',
  archivedAt: null,
  ...over,
});

const NOW = new Date('2026-12-05T20:00:00Z'); // 2026-12-06 in India

function setup() {
  let moment: Record<string, unknown> = {};
  const state = {
    status: 'PENDING' as string,
    moment: (m: Record<string, unknown>) => {
      moment = m;
    },
  };
  const defaultMoment = () => ({
    endsOn: day('2026-12-20'),
    createdById: OWNER.id,
    fromUser: staff(FROM),
    toUser: staff(TO),
    client: {
      id: CLIENT,
      agencyId: BOOTSTRAP_AGENCY_ID,
      name: 'Acme',
      managerId: FROM.id,
      status: 'ACTIVE',
      contractStartsOn: day('2026-01-01'),
      contractEndsOn: null,
      archivedAt: null,
    },
  });
  moment = defaultMoment();
  const coverRow = {
    id: COVER,
    fromUser: { id: FROM.id, name: 'Deepa', role: 'MANAGER' },
    toUser: { id: TO.id, name: 'Deepa', role: 'MANAGER' },
    startsOn: day('2026-12-10'),
    endsOn: day('2026-12-20'),
    status: 'PENDING',
    createdBy: { id: OWNER.id, name: 'Deepa', role: 'BOSS' },
    createdAt: new Date('2026-12-05T05:00:00Z'),
  };
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    client: {
      findFirst: vi.fn().mockResolvedValue({ id: CLIENT }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ managerId: FROM.id }),
      update: vi.fn(),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: TO.id }) },
    clientCover: {
      findFirst: vi.fn().mockResolvedValue({ id: COVER }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: COVER }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn(),
      findUniqueOrThrow: vi.fn((args: { select: Record<string, unknown> }) => {
        if ('client' in args.select) return Promise.resolve(moment);
        if ('status' in args.select && Object.keys(args.select).length === 1)
          return Promise.resolve({ status: state.status });
        return Promise.resolve(coverRow);
      }),
    },
    clientChange: { create: vi.fn() },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const service = new ClientCoversService(db as unknown as PrismaService);
  return { db, service, state, defaultMoment, coverRow };
}

const q = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;
const dto = (over: Record<string, unknown> = {}) =>
  ({
    toUserId: TO.id,
    startsOn: '2026-12-10',
    endsOn: '2026-12-20',
    ...over,
  }) as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ClientCoversService roles', () => {
  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    '%s is refused by list, create and cancel before any read',
    async (role) => {
      const { db, service } = setup();
      const caller = person('aaaaaaaa-0000-4000-8000-000000000000', role);
      const message = 'Only the Owner or a Manager can set up or end a cover.';
      await expect(service.list(caller, CLIENT, q())).rejects.toThrow(
        new ForbiddenException(message),
      );
      await expect(service.create(caller, CLIENT, dto(), NOW)).rejects.toThrow(
        new ForbiddenException(message),
      );
      await expect(service.cancel(caller, CLIENT, COVER)).rejects.toThrow(
        new ForbiddenException(message),
      );
      expect(db.client.findFirst).not.toHaveBeenCalled();
      expect(db.user.findFirst).not.toHaveBeenCalled();
      expect(db.clientCover.findFirst).not.toHaveBeenCalled();
    },
  );
});

describe('ClientCoversService.list', () => {
  it('is a 404 for a client out of the agency, and reads with the write scope or a cover party', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.list(FROM, CLIENT, q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CLIENT },
          inAgency(FROM),
          {
            OR: [
              clientWriteScope(FROM),
              {
                managerCovers: {
                  some: {
                    OR: [{ fromUserId: FROM.id }, { toUserId: FROM.id }],
                  },
                },
              },
            ],
          },
        ],
      },
      select: { id: true },
    });
    expect(db.clientCover.findMany).not.toHaveBeenCalled();
  });

  it('pages newest start first and converts dates', async () => {
    const { db, service, coverRow } = setup();
    db.clientCover.findMany.mockResolvedValue([coverRow]);
    db.clientCover.count.mockResolvedValue(21);
    const out = await service.list(OWNER, CLIENT, q({ page: 2 }));
    expect(db.clientCover.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(db.clientCover.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    expect(out.items[0]).toMatchObject({
      startsOn: '2026-12-10',
      endsOn: '2026-12-20',
      createdAt: '2026-12-05T05:00:00.000Z',
    });
    expect(out).toMatchObject({ total: 21, page: 2, pageSize: 20 });
  });
});

describe('ClientCoversService.create', () => {
  it('is a 404 for an archived or out-of-scope client before any date check', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.create(FROM, CLIENT, dto({ startsOn: '2020-01-01' }), NOW),
    ).rejects.toThrow('This client was not found.');
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CLIENT },
          { archivedAt: null },
          inAgency(FROM),
          clientWriteScope(FROM),
        ],
      },
      select: { id: true },
    });
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a start before today in India and accepts today', async () => {
    const { db, service } = setup();
    await expect(
      service.create(OWNER, CLIENT, dto({ startsOn: '2026-12-05' }), NOW),
    ).rejects.toThrow('The cover cannot start in the past.');
    expect(db.$transaction).not.toHaveBeenCalled();
    await expect(
      service.create(OWNER, CLIENT, dto({ startsOn: '2026-12-06' }), NOW),
    ).resolves.toBeDefined();
  });

  it('refuses an end before the start and accepts a one-day cover', async () => {
    const { service } = setup();
    await expect(
      service.create(
        OWNER,
        CLIENT,
        dto({ startsOn: '2026-12-10', endsOn: '2026-12-09' }),
        NOW,
      ),
    ).rejects.toThrow('The end date cannot be before the start date.');
    await expect(
      service.create(
        OWNER,
        CLIENT,
        dto({ startsOn: '2026-12-10', endsOn: '2026-12-10' }),
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  it('refuses a cover person who is not an active management user of the agency', async () => {
    const { db, service } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.create(OWNER, CLIENT, dto(), NOW)).rejects.toThrow(
      new BadRequestException(
        'Choose an active manager or the Owner to cover.',
      ),
    );
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: {
        id: TO.id,
        agencyId: OWNER.agencyId,
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    expect(db.clientCover.create).not.toHaveBeenCalled();
  });

  it('refuses covering with the manager who already runs the client, under the lock', async () => {
    const { db, service } = setup();
    db.client.findUniqueOrThrow.mockResolvedValue({ managerId: TO.id });
    await expect(service.create(OWNER, CLIENT, dto(), NOW)).rejects.toThrow(
      'Choose someone other than the manager who runs this client.',
    );
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(db.clientCover.create).not.toHaveBeenCalled();
  });

  it('refuses a second open cover with 409', async () => {
    const { db, service } = setup();
    db.clientCover.count.mockResolvedValue(1);
    await expect(service.create(OWNER, CLIENT, dto(), NOW)).rejects.toThrow(
      new ConflictException(
        'This client already has a cover. End it before setting up another.',
      ),
    );
    expect(db.clientCover.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT, status: { in: ['PENDING', 'ACTIVE'] } },
    });
    expect(db.clientCover.create).not.toHaveBeenCalled();
  });

  it('is a 404 when the client row is gone under the lock', async () => {
    const { db, service } = setup();
    db.$queryRaw.mockResolvedValue([]);
    await expect(
      service.create(OWNER, CLIENT, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientCover.create).not.toHaveBeenCalled();
  });

  it('takes fromUserId from the stored manager and leaves a future cover waiting', async () => {
    const { db, service } = setup();
    await service.create(OWNER, CLIENT, dto(), NOW);
    expect(db.clientCover.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fromUserId: FROM.id,
        toUserId: TO.id,
        startsOn: day('2026-12-10'),
        endsOn: day('2026-12-20'),
        createdById: OWNER.id,
      },
      select: { id: true },
    });
    expect(db.clientCover.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('starts a cover dated today at once, handing the client over', async () => {
    const { db, service } = setup();
    await service.create(OWNER, CLIENT, dto({ startsOn: '2026-12-06' }), NOW);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: TO.id },
    });
  });
});

describe('ClientCoversService.cancel', () => {
  it('lets the Owner reach any cover of the agency, a Manager only their own', async () => {
    const { db, service } = setup();
    await service.cancel(OWNER, CLIENT, COVER);
    expect(db.clientCover.findFirst).toHaveBeenLastCalledWith({
      where: {
        AND: [{ id: COVER, clientId: CLIENT, client: inAgency(OWNER) }, {}],
      },
      select: { id: true },
    });
    await service.cancel(FROM, CLIENT, COVER);
    expect(db.clientCover.findFirst).toHaveBeenLastCalledWith({
      where: {
        AND: [
          { id: COVER, clientId: CLIENT, client: inAgency(FROM) },
          { OR: [{ fromUserId: FROM.id }, { toUserId: FROM.id }] },
        ],
      },
      select: { id: true },
    });
  });

  it('is a 404 for a Manager who is not a party to the cover', async () => {
    const { db, service } = setup();
    db.clientCover.findFirst.mockResolvedValue(null);
    await expect(service.cancel(FROM, CLIENT, COVER)).rejects.toThrow(
      'This cover was not found.',
    );
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('cancels a waiting cover without a hand-back or a notice', async () => {
    const { db, service, state } = setup();
    state.status = 'PENDING';
    await service.cancel(OWNER, CLIENT, COVER);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(db.clientChange.create).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('ends a running cover with a hand-back, a notice and the leads returned', async () => {
    const { db, service, state, defaultMoment } = setup();
    state.status = 'ACTIVE';
    state.moment({
      ...defaultMoment(),
      client: { ...defaultMoment().client, managerId: TO.id },
    });
    await service.cancel(OWNER, CLIENT, COVER);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: FROM.id },
    });
    expect(db.clientChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fromManagerId: TO.id,
        toManagerId: FROM.id,
        fromStatus: 'ACTIVE',
        toStatus: 'ACTIVE',
        fromContractStartsOn: day('2026-01-01'),
        toContractStartsOn: day('2026-01-01'),
        fromContractEndsOn: null,
        toContractEndsOn: null,
        changedById: OWNER.id,
      },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: COVER }),
      { kind: 'CLIENT_COVER', name: 'Acme', clientId: CLIENT },
      'ended',
    );
    expect(returnLeadsFromCover).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: COVER, clientId: CLIENT }),
      true,
    );
  });

  it.each(['ENDED', 'CANCELLED'])('a %s cover is a 409', async (status) => {
    const { db, service, state } = setup();
    state.status = status;
    await expect(service.cancel(OWNER, CLIENT, COVER)).rejects.toThrow(
      new ConflictException('This cover has already finished.'),
    );
    expect(db.clientCover.updateMany).not.toHaveBeenCalled();
  });
});

describe('ClientCoversService.processDue', () => {
  it('ends covers past their end date and starts those whose day has come, one transaction each', async () => {
    const { db, service, state } = setup();
    state.status = 'PENDING';
    db.clientCover.findMany
      .mockResolvedValueOnce([{ id: 'e1', clientId: 'c1' }])
      .mockResolvedValueOnce([
        { id: 's1', clientId: 'c2' },
        { id: 's2', clientId: 'c3' },
      ]);
    const n = await service.processDue(NOW);
    expect(n).toBe(3);
    expect(db.clientCover.findMany).toHaveBeenNthCalledWith(1, {
      where: { status: 'ACTIVE', endsOn: { lt: day('2026-12-06') } },
      select: { id: true, clientId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    expect(db.clientCover.findMany).toHaveBeenNthCalledWith(2, {
      where: { status: 'PENDING', startsOn: { lte: day('2026-12-06') } },
      select: { id: true, clientId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    expect(db.$transaction).toHaveBeenCalledTimes(3);
    expect(db.$queryRaw).toHaveBeenCalledTimes(3);
  });

  it('a row that throws does not stop the rest of the tick', async () => {
    const { db, service, state } = setup();
    state.status = 'PENDING';
    db.clientCover.findMany
      .mockResolvedValueOnce([{ id: 'e1', clientId: 'gone' }])
      .mockResolvedValueOnce([{ id: 's1', clientId: 'c2' }]);
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValue([{ id: 'c2' }]);
    const n = await service.processDue(NOW);
    expect(n).toBe(1);
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
  });

  it('does nothing when nothing is due', async () => {
    const { db, service } = setup();
    expect(await service.processDue(NOW)).toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('uses the India day: 20:00 UTC on the 5th is the 6th', async () => {
    const { db, service } = setup();
    await service.processDue(new Date('2026-12-05T20:00:00Z'));
    expect(db.clientCover.findMany.mock.calls[0][0].where.endsOn).toEqual({
      lt: day('2026-12-06'),
    });
    await service.processDue(new Date('2026-12-05T10:00:00Z'));
    expect(db.clientCover.findMany.mock.calls[2][0].where.endsOn).toEqual({
      lt: day('2026-12-05'),
    });
  });
});

describe('ClientCoversService start and end (through processDue)', () => {
  function due(kind: 'start' | 'end') {
    const ctx = setup();
    ctx.db.clientCover.findMany
      .mockResolvedValueOnce(
        kind === 'end' ? [{ id: COVER, clientId: CLIENT }] : [],
      )
      .mockResolvedValueOnce(
        kind === 'start' ? [{ id: COVER, clientId: CLIENT }] : [],
      );
    return ctx;
  }

  it('start does nothing when the cover is no longer PENDING', async () => {
    const { db, service } = due('start');
    db.clientCover.updateMany.mockResolvedValue({ count: 0 });
    await service.processDue(NOW);
    expect(db.client.update).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
    expect(moveLeadsToCover).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the client is archived',
      (m: ReturnType<typeof setup>['defaultMoment']) => {
        const base = m();
        return { ...base, client: { ...base.client, archivedAt: new Date() } };
      },
    ],
    [
      'the manager changed',
      (m: ReturnType<typeof setup>['defaultMoment']) => {
        const base = m();
        return {
          ...base,
          client: { ...base.client, managerId: 'someone-else' },
        };
      },
    ],
    [
      'the covering person is archived',
      (m: ReturnType<typeof setup>['defaultMoment']) => {
        const base = m();
        return { ...base, toUser: staff(TO, { archivedAt: new Date() }) };
      },
    ],
    [
      'the covering person is a TL',
      (m: ReturnType<typeof setup>['defaultMoment']) => {
        const base = m();
        return { ...base, toUser: staff(TO, { role: 'TL' }) };
      },
    ],
  ])('start cancels the cover when %s', async (_name, build) => {
    const { db, service, state, defaultMoment } = due('start');
    state.moment(build(defaultMoment));
    await service.processDue(NOW);
    expect(db.clientCover.update).toHaveBeenCalledWith({
      where: { id: COVER },
      data: { status: 'CANCELLED' },
    });
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.clientChange.create).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
    expect(moveLeadsToCover).not.toHaveBeenCalled();
  });

  it('start hands the client to the covering person, tells both and moves the prospects', async () => {
    const { db, service } = due('start');
    await service.processDue(NOW);
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: TO.id },
    });
    expect(db.clientChange.create.mock.calls[0][0].data).toMatchObject({
      fromManagerId: FROM.id,
      toManagerId: TO.id,
      fromStatus: 'ACTIVE',
      toStatus: 'ACTIVE',
      changedById: OWNER.id,
    });
    expect(notifyCover).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: COVER }),
      { kind: 'CLIENT_COVER', name: 'Acme', clientId: CLIENT },
      'started',
    );
    expect(moveLeadsToCover).toHaveBeenCalledWith(db, {
      id: COVER,
      agencyId: BOOTSTRAP_AGENCY_ID,
      clientId: CLIENT,
      fromUser: staff(FROM),
      toUser: staff(TO),
      endsOn: day('2026-12-20'),
      createdById: OWNER.id,
    });
  });

  it('end does nothing when the cover is no longer ACTIVE', async () => {
    const { db, service } = due('end');
    db.clientCover.updateMany.mockResolvedValue({ count: 0 });
    await service.processDue(NOW);
    expect(db.client.update).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
    expect(returnLeadsFromCover).not.toHaveBeenCalled();
  });

  it('end hands the client back only when the covering person still runs it', async () => {
    const { db, service, state, defaultMoment } = due('end');
    state.moment({
      ...defaultMoment(),
      client: { ...defaultMoment().client, managerId: TO.id },
    });
    await service.processDue(NOW);
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: FROM.id },
    });
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
  });

  it('end leaves the client alone when it changed hands meanwhile, but still tells and returns the leads', async () => {
    const { db, service, state, defaultMoment } = due('end');
    state.moment({
      ...defaultMoment(),
      client: { ...defaultMoment().client, managerId: 'a-third-person' },
    });
    await service.processDue(NOW);
    expect(db.client.update).not.toHaveBeenCalled();
    expect(notifyCover).toHaveBeenCalledTimes(1);
    expect(returnLeadsFromCover).toHaveBeenCalledTimes(1);
  });

  it('end does not hand back to an archived or non-management manager, and passes the archived flag on', async () => {
    const { db, service, state, defaultMoment } = due('end');
    state.moment({
      ...defaultMoment(),
      fromUser: staff(FROM, { archivedAt: new Date() }),
      client: { ...defaultMoment().client, managerId: TO.id },
    });
    await service.processDue(NOW);
    expect(db.client.update).not.toHaveBeenCalled();
    expect(returnLeadsFromCover).toHaveBeenCalledWith(
      db,
      expect.any(Object),
      false,
    );
  });

  it('end does not hand back to a manager whose role stopped being a management role', async () => {
    const { db, service, state, defaultMoment } = due('end');
    state.moment({
      ...defaultMoment(),
      fromUser: staff(FROM, { role: 'RECRUITER' }),
      client: { ...defaultMoment().client, managerId: TO.id },
    });
    await service.processDue(NOW);
    expect(db.client.update).not.toHaveBeenCalled();
  });

  it('an Owner can cover and be covered (mayRunClients is true for an active Owner)', async () => {
    const { db, service, state, defaultMoment } = due('start');
    state.moment({
      ...defaultMoment(),
      toUser: staff(OWNER, { role: 'BOSS' }),
    });
    await service.processDue(NOW);
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: OWNER.id },
    });
  });

  it('a client row that is gone is skipped, not thrown, and nothing is written', async () => {
    const { db, service } = due('end');
    db.$queryRaw.mockResolvedValue([]);
    expect(await service.processDue(NOW)).toBe(0);
    expect(db.clientCover.updateMany).not.toHaveBeenCalled();
  });
});

describe('ClientCoversService.endAllForArchive', () => {
  it('does nothing when the client has no live cover, reading only pending and active ones', async () => {
    const { db, service } = setup();
    await service.endAllForArchive(db as never, CLIENT);
    expect(db.clientCover.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, status: { in: ['PENDING', 'ACTIVE'] } },
      select: { id: true, status: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(db.clientCover.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('cancels a PENDING cover with a guarded update, no hand-back and no notice', async () => {
    const { db, service } = setup();
    db.clientCover.findMany.mockResolvedValue([
      { id: COVER, status: 'PENDING' },
    ]);
    await service.endAllForArchive(db as never, CLIENT);
    expect(db.clientCover.updateMany).toHaveBeenCalledTimes(1);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(db.client.update).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('ends an ACTIVE cover as CANCELLED: hands the client back, tells both and returns the leads', async () => {
    const { db, service, defaultMoment } = setup();
    const m = defaultMoment();
    // The covering person runs the client, which is archived in this same transaction.
    db.clientCover.findMany.mockResolvedValue([
      { id: COVER, status: 'ACTIVE' },
    ]);
    const state = { ...m, client: { ...m.client, managerId: TO.id } };
    db.clientCover.findUniqueOrThrow.mockResolvedValue(state);
    await service.endAllForArchive(db as never, CLIENT);
    expect(db.clientCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { managerId: FROM.id },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: COVER }),
      { kind: 'CLIENT_COVER', name: 'Acme', clientId: CLIENT },
      'ended',
    );
    expect(returnLeadsFromCover).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: COVER, clientId: CLIENT }),
      true,
    );
  });
});
