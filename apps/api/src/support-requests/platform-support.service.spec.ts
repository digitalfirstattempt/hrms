import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID, type SupportRequestStatus } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformSupportService } from './platform-support.service.js';
import { SUPPORT_SELECT } from './support-data.js';
import { addSupportEvidence, openSupportEvidence } from './support-evidence.js';
import { notifyAgencyOfStep } from './support-notices.js';

vi.mock('./support-evidence.js', () => ({
  addSupportEvidence: vi.fn(),
  openSupportEvidence: vi.fn(),
}));
vi.mock('./support-notices.js', () => ({
  notifyAgencyOfStep: vi.fn(),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const P2 = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const OP = {
  id: ME,
  role: 'BOSS',
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
} as const;

function dbRow(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    code: 1,
    category: 'BILLING',
    status: 'OPEN',
    subject: 'S',
    description: 'D',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    resolutionNote: null,
    resolvedAt: null,
    agency: { id: 'ag', code: 1, name: 'Deepa Staffing' },
    raisedBy: { id: 'u', name: 'Deepa' },
    assignedTo: { id: P2, name: 'Deepa Platform' },
    evidence: [],
    changes: [],
    ...over,
  };
}

function setup() {
  const sr = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    findFirst: vi.fn().mockResolvedValue(dbRow()),
    update: vi.fn().mockResolvedValue({}),
  };
  const user = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue({ id: P2 }),
  };
  const tx = {
    supportRequest: sr,
    supportRequestChange: { create: vi.fn().mockResolvedValue({}) },
    user,
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ status: 'OPEN', assignedToId: null }]),
  };
  const prisma = {
    supportRequest: sr,
    user,
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const storage = {} as FileStorageService;
  const limits = {} as LimitsService;
  const service = new PlatformSupportService(
    prisma as unknown as PrismaService,
    storage,
    limits,
  );
  const lock = (status: SupportRequestStatus, assignedToId: string | null) =>
    tx.$queryRaw.mockResolvedValue([{ status, assignedToId }]);
  return { service, prisma, tx, sr, user, storage, limits, lock };
}

const query = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

beforeEach(() => {
  vi.mocked(addSupportEvidence).mockReset();
  vi.mocked(openSupportEvidence).mockReset();
  vi.mocked(notifyAgencyOfStep).mockReset();
});

describe('PlatformSupportService only serves platform operators', () => {
  const callers = [
    ['a tenant Owner', { ...OP, agencyId: BOOTSTRAP_AGENCY_ID + 'x' }],
    ['an Owner without the platform flag', { ...OP, platformAdmin: false }],
    ['a platform-agency Manager with the flag', { ...OP, role: 'MANAGER' }],
    ['a platform admin of another agency', { ...OP, agencyId: ME }],
  ] as const;

  describe.each(callers)('%s', (_label, caller) => {
    const calls: [string, (s: PlatformSupportService) => Promise<unknown>][] = [
      ['list', (s) => s.list(caller as never, query())],
      ['get', (s) => s.get(caller as never, ID)],
      ['operators', (s) => s.operators(caller as never)],
      ['start', (s) => s.start(caller as never, ID, {})],
      ['assign', (s) => s.assign(caller as never, ID, { assigneeId: P2 })],
      [
        'resolve',
        (s) =>
          s.resolve(caller as never, ID, { outcome: 'RESOLVED', note: 'x' }),
      ],
      ['addEvidence', (s) => s.addEvidence(caller as never, ID, undefined)],
      ['evidence', (s) => s.evidence(caller as never, ID, 'ev')],
    ];
    it.each(calls)('%s is 403 and runs no query', async (_name, run) => {
      const { service, prisma, sr, user } = setup();
      await expect(run(service)).rejects.toThrow(
        new ForbiddenException('You do not have permission to do this.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(sr.findFirst).not.toHaveBeenCalled();
      expect(sr.findMany).not.toHaveBeenCalled();
      expect(user.findMany).not.toHaveBeenCalled();
      expect(addSupportEvidence).not.toHaveBeenCalled();
      expect(openSupportEvidence).not.toHaveBeenCalled();
    });
  });
});

describe('PlatformSupportService.list', () => {
  it('lists every agency newest first in the platform view', async () => {
    const { service, sr } = setup();
    sr.findMany.mockResolvedValue([dbRow(), dbRow({ status: 'CLOSED' })]);
    sr.count.mockResolvedValue(9);
    const out = await service.list(OP, query({ page: 2, pageSize: 5 }));
    expect(sr.findMany).toHaveBeenCalledWith({
      where: { AND: [] },
      select: SUPPORT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 5,
      take: 5,
    });
    expect(sr.count).toHaveBeenCalledWith({ where: { AND: [] } });
    expect(out.total).toBe(9);
    expect(out.items.map((i) => i.canAct)).toEqual([true, false]);
    expect(out.items[0]?.assignedTo).toEqual({
      id: P2,
      name: 'Deepa Platform',
    });
  });

  it('filters by status, category, agency and mine', async () => {
    const { service, sr } = setup();
    await service.list(
      OP,
      query({
        status: 'OPEN',
        category: 'BILLING',
        agencyId: 'ag-1',
        mine: true,
      }),
    );
    expect(sr.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { status: 'OPEN' },
        { category: 'BILLING' },
        { agencyId: 'ag-1' },
        { assignedToId: ME },
      ],
    });
  });

  it('mine=false adds no assignee filter', async () => {
    const { service, sr } = setup();
    await service.list(OP, query({ mine: false }));
    expect(sr.findMany.mock.calls[0]?.[0].where).toEqual({ AND: [] });
  });

  it('search matches the subject or the agency name, case-insensitively', async () => {
    const { service, sr } = setup();
    await service.list(OP, query({ q: 'deepa' }));
    const contains = { contains: 'deepa', mode: 'insensitive' };
    expect(sr.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ OR: [{ subject: contains }, { agency: { name: contains } }] }],
    });
  });
});

describe('PlatformSupportService.get and operators', () => {
  it('get returns the platform view and 404s for an unknown id', async () => {
    const { service, sr } = setup();
    const out = await service.get(OP, ID);
    expect(out.assignedTo).toEqual({ id: P2, name: 'Deepa Platform' });
    expect(sr.findFirst).toHaveBeenCalledWith({
      where: { id: ID },
      select: SUPPORT_SELECT,
    });
    sr.findFirst.mockResolvedValue(null);
    await expect(service.get(OP, ID)).rejects.toThrow(
      new NotFoundException('This support request was not found.'),
    );
  });

  it('operators lists active platform admins only, bounded to 100', async () => {
    const { service, user } = setup();
    user.findMany.mockResolvedValue([{ id: P2, name: 'Deepa' }]);
    await expect(service.operators(OP)).resolves.toEqual([
      { id: P2, name: 'Deepa' },
    ]);
    expect(user.findMany).toHaveBeenCalledWith({
      where: {
        role: 'BOSS',
        agencyId: BOOTSTRAP_AGENCY_ID,
        platformAdmin: true,
        archivedAt: null,
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  });
});

describe('PlatformSupportService.start', () => {
  it('takes an open request nobody has and assigns it to the caller', async () => {
    const { service, tx, sr } = setup();
    await service.start(OP, ID, {});
    expect(sr.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { status: 'IN_PROGRESS', assignedToId: ME },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: {
        requestId: ID,
        fromStatus: 'OPEN',
        toStatus: 'IN_PROGRESS',
        fromAssigneeId: null,
        toAssigneeId: ME,
        note: null,
        changedById: ME,
        byAgency: false,
      },
    });
    expect(notifyAgencyOfStep).toHaveBeenCalledWith(tx, ID, 'taken');
  });

  it('keeps an existing assignee and stores the note', async () => {
    const { service, tx, sr, lock } = setup();
    lock('OPEN', 'p9');
    await service.start(OP, ID, { note: 'On it' });
    expect(sr.update.mock.calls[0]?.[0].data.assignedToId).toBe('p9');
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromAssigneeId: 'p9',
        toAssigneeId: 'p9',
        note: 'On it',
      }),
    });
  });

  it.each<SupportRequestStatus>(['IN_PROGRESS', 'RESOLVED', 'CLOSED'])(
    'refuses a %s request',
    async (status) => {
      const { service, tx, sr, lock } = setup();
      lock(status, null);
      await expect(service.start(OP, ID, {})).rejects.toThrow(
        new ConflictException(
          'Only an open request can be taken into progress.',
        ),
      );
      expect(sr.update).not.toHaveBeenCalled();
      expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
      expect(notifyAgencyOfStep).not.toHaveBeenCalled();
    },
  );

  it('404s when the row is gone', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.start(OP, ID, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('PlatformSupportService.assign', () => {
  it('hands a live request to a platform operator and keeps the status', async () => {
    const { service, tx, sr, user, lock } = setup();
    lock('IN_PROGRESS', null);
    await service.assign(OP, ID, { assigneeId: P2 });
    expect(user.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: P2 },
          {
            role: 'BOSS',
            agencyId: BOOTSTRAP_AGENCY_ID,
            platformAdmin: true,
            archivedAt: null,
          },
        ],
      },
      select: { id: true },
    });
    expect(sr.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { assignedToId: P2 },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: {
        requestId: ID,
        fromStatus: 'IN_PROGRESS',
        toStatus: 'IN_PROGRESS',
        fromAssigneeId: null,
        toAssigneeId: P2,
        note: null,
        changedById: ME,
        byAgency: false,
      },
    });
    expect(notifyAgencyOfStep).not.toHaveBeenCalled();
  });

  it('takes the request back with null and skips the operator lookup', async () => {
    const { service, tx, sr, user, lock } = setup();
    lock('OPEN', P2);
    await service.assign(OP, ID, { assigneeId: null, note: 'Back' });
    expect(user.findFirst).not.toHaveBeenCalled();
    expect(sr.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { assignedToId: null },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromAssigneeId: P2,
        toAssigneeId: null,
        note: 'Back',
      }),
    });
  });

  it.each<SupportRequestStatus>(['RESOLVED', 'CLOSED'])(
    'refuses a %s request',
    async (status) => {
      const { service, lock, sr } = setup();
      lock(status, null);
      await expect(service.assign(OP, ID, { assigneeId: P2 })).rejects.toThrow(
        new ConflictException('This request is already ended.'),
      );
      expect(sr.update).not.toHaveBeenCalled();
    },
  );

  it('refuses the person who already has it', async () => {
    const { service, lock } = setup();
    lock('OPEN', P2);
    await expect(service.assign(OP, ID, { assigneeId: P2 })).rejects.toThrow(
      new ConflictException('This request already has this person.'),
    );
  });

  it('refuses null when nobody has it', async () => {
    const { service, lock } = setup();
    lock('OPEN', null);
    await expect(service.assign(OP, ID, { assigneeId: null })).rejects.toThrow(
      new ConflictException('Nobody has this request.'),
    );
  });

  it('refuses a person who is not an active platform operator', async () => {
    const { service, user, sr, tx } = setup();
    user.findFirst.mockResolvedValue(null);
    await expect(service.assign(OP, ID, { assigneeId: P2 })).rejects.toThrow(
      new BadRequestException('Choose a person on the platform team.'),
    );
    expect(sr.update).not.toHaveBeenCalled();
    expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
  });
});

describe('PlatformSupportService.resolve', () => {
  it.each(['RESOLVED', 'CLOSED'] as const)(
    'ends a live request as %s and tells the agency',
    async (outcome) => {
      const { service, tx, sr, lock } = setup();
      lock('IN_PROGRESS', P2);
      await service.resolve(OP, ID, { outcome, note: 'Done' });
      expect(sr.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: {
          status: outcome,
          resolutionNote: 'Done',
          resolvedById: ME,
          resolvedAt: expect.any(Date),
        },
      });
      expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
        data: {
          requestId: ID,
          fromStatus: 'IN_PROGRESS',
          toStatus: outcome,
          fromAssigneeId: P2,
          toAssigneeId: P2,
          note: 'Done',
          changedById: ME,
          byAgency: false,
        },
      });
      expect(notifyAgencyOfStep).toHaveBeenCalledWith(tx, ID, 'ended');
    },
  );

  it.each<SupportRequestStatus>(['RESOLVED', 'CLOSED'])(
    'refuses an already %s request',
    async (status) => {
      const { service, lock, sr, tx } = setup();
      lock(status, null);
      await expect(
        service.resolve(OP, ID, { outcome: 'RESOLVED', note: 'x' }),
      ).rejects.toThrow(
        new ConflictException('This request is already ended.'),
      );
      expect(sr.update).not.toHaveBeenCalled();
      expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
      expect(notifyAgencyOfStep).not.toHaveBeenCalled();
    },
  );
});

describe('PlatformSupportService evidence', () => {
  const file = { originalname: 'a.pdf', size: 4, buffer: Buffer.from('x') };

  it('stores as a platform upload after checking the request exists', async () => {
    const { service, prisma, storage, limits } = setup();
    await service.addEvidence(OP, ID, file);
    expect(addSupportEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      ID,
      file,
      { id: ME, byAgency: false },
    );
  });

  it('404s for an unknown request before any storage write', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.addEvidence(OP, ID, file)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(addSupportEvidence).not.toHaveBeenCalled();
  });

  it('download: unknown request is 404, known one delegates', async () => {
    const s = setup();
    const stored = { stream: {}, fileName: 'a', mimeType: 'b', sizeBytes: 1 };
    vi.mocked(openSupportEvidence).mockResolvedValue(stored as never);
    await expect(s.service.evidence(OP, ID, 'ev')).resolves.toBe(stored);
    expect(openSupportEvidence).toHaveBeenCalledWith(
      s.prisma,
      s.storage,
      ID,
      'ev',
    );

    const gone = setup();
    gone.sr.findFirst.mockResolvedValue(null);
    vi.mocked(openSupportEvidence).mockClear();
    await expect(gone.service.evidence(OP, ID, 'ev')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(openSupportEvidence).not.toHaveBeenCalled();
  });
});

describe('PlatformSupportService steps (more)', () => {
  it('assign checks that the request is live before it compares the assignee or looks the person up', async () => {
    const { service, lock, user, sr } = setup();
    lock('RESOLVED', P2);
    await expect(service.assign(OP, ID, { assigneeId: P2 })).rejects.toThrow(
      new ConflictException('This request is already ended.'),
    );
    expect(user.findFirst).not.toHaveBeenCalled();
    expect(sr.update).not.toHaveBeenCalled();
  });

  it('assign 404s when the request is gone, with no write', async () => {
    const { service, tx, sr, user } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.assign(OP, ID, { assigneeId: P2 })).rejects.toThrow(
      new NotFoundException('This support request was not found.'),
    );
    expect(user.findFirst).not.toHaveBeenCalled();
    expect(sr.update).not.toHaveBeenCalled();
    expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
  });

  it('assign moves an in-progress request from one operator to another and names both on the change row', async () => {
    const { service, tx, lock } = setup();
    lock('IN_PROGRESS', 'p-old');
    await service.assign(OP, ID, { assigneeId: P2, note: 'Yours now' });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: {
        requestId: ID,
        fromStatus: 'IN_PROGRESS',
        toStatus: 'IN_PROGRESS',
        fromAssigneeId: 'p-old',
        toAssigneeId: P2,
        note: 'Yours now',
        changedById: ME,
        byAgency: false,
      },
    });
  });

  it('resolve 404s when the request is gone and notifies nobody', async () => {
    const { service, tx, sr } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.resolve(OP, ID, { outcome: 'CLOSED', note: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(sr.update).not.toHaveBeenCalled();
    expect(notifyAgencyOfStep).not.toHaveBeenCalled();
  });

  it('resolve of an open request nobody holds keeps the assignee null on the change row', async () => {
    const { service, tx } = setup();
    await service.resolve(OP, ID, { outcome: 'RESOLVED', note: 'Fixed' });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'OPEN',
        toStatus: 'RESOLVED',
        fromAssigneeId: null,
        toAssigneeId: null,
      }),
    });
  });

  it('notifies the agency only after the update and the change row are written, inside the transaction', async () => {
    const { service, tx, sr } = setup();
    await service.start(OP, ID, {});
    const notice = vi.mocked(notifyAgencyOfStep).mock.invocationCallOrder[0];
    expect(notice).toBeGreaterThan(sr.update.mock.invocationCallOrder[0] ?? 0);
    expect(notice).toBeGreaterThan(
      tx.supportRequestChange.create.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('start refuses a request that is not open before it writes, whoever holds it', async () => {
    const { service, lock, sr, tx } = setup();
    lock('IN_PROGRESS', ME);
    await expect(service.start(OP, ID, { note: 'x' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(sr.update).not.toHaveBeenCalled();
    expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
  });

  it('list past the last page is empty with the real total', async () => {
    const { service, sr } = setup();
    sr.count.mockResolvedValue(30);
    const out = await service.list(OP, query({ page: 7, pageSize: 10 }));
    expect(sr.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 60,
      take: 10,
    });
    expect(out).toMatchObject({ items: [], total: 30, page: 7, pageSize: 10 });
  });
});
