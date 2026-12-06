import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Role, SupportRequestStatus } from '@fa/shared';
import { supportRequestScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { addSupportEvidence, openSupportEvidence } from './support-evidence.js';
import { notifyPlatformOfRaise } from './support-notices.js';
import { SUPPORT_SELECT } from './support-data.js';
import { SupportRequestsService } from './support-requests.service.js';

vi.mock('./support-evidence.js', () => ({
  addSupportEvidence: vi.fn(),
  openSupportEvidence: vi.fn(),
}));
vi.mock('./support-notices.js', () => ({
  notifyPlatformOfRaise: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role = 'BOSS') => ({ id: ME, role, agencyId: AGENCY });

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
    agency: { id: AGENCY, code: 1, name: 'Deepa Staffing' },
    raisedBy: { id: ME, name: 'Deepa' },
    assignedTo: null,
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
    create: vi.fn().mockResolvedValue({ id: ID }),
    update: vi.fn().mockResolvedValue({}),
  };
  const tx = {
    supportRequest: sr,
    supportRequestChange: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ status: 'OPEN', assignedToId: null }]),
  };
  const prisma = {
    supportRequest: sr,
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const storage = {} as FileStorageService;
  const limits = {} as LimitsService;
  const service = new SupportRequestsService(
    prisma as unknown as PrismaService,
    storage,
    limits,
  );
  return { service, prisma, tx, sr, storage, limits };
}

const query = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

beforeEach(() => {
  vi.mocked(addSupportEvidence).mockReset();
  vi.mocked(openSupportEvidence).mockReset();
  vi.mocked(notifyPlatformOfRaise).mockReset();
});

describe('SupportRequestsService.list', () => {
  it('scopes to the caller, pages newest first and counts with the same where', async () => {
    const { service, sr } = setup();
    sr.findMany.mockResolvedValue([dbRow()]);
    sr.count.mockResolvedValue(41);
    const out = await service.list(as(), query({ page: 3, pageSize: 10 }));
    const where = { AND: [supportRequestScope(as())] };
    expect(sr.findMany).toHaveBeenCalledWith({
      where,
      select: SUPPORT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 20,
      take: 10,
    });
    expect(sr.count).toHaveBeenCalledWith({ where });
    expect(where.AND[0]).toEqual({ agencyId: AGENCY });
    expect(out.total).toBe(41);
    expect(out.page).toBe(3);
    expect(out.pageSize).toBe(10);
    expect(out.items).toHaveLength(1);
  });

  it('adds status, category and a case-insensitive subject filter', async () => {
    const { service, sr } = setup();
    await service.list(
      as(),
      query({ status: 'OPEN', category: 'BILLING', q: 'invoice' }),
    );
    expect(sr.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [
        supportRequestScope(as()),
        { status: 'OPEN' },
        { category: 'BILLING' },
        { subject: { contains: 'invoice', mode: 'insensitive' } },
      ],
    });
  });

  it('a Manager sees only the requests they raised, in their own agency', async () => {
    const { service, sr } = setup();
    await service.list(as('MANAGER'), query());
    expect(sr.findMany.mock.calls[0]?.[0].where.AND[0]).toEqual({
      agencyId: AGENCY,
      raisedById: ME,
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets the nothing scope',
    async (role) => {
      const { service, sr } = setup();
      await service.list(as(role), query());
      expect(sr.findMany.mock.calls[0]?.[0].where.AND[0]).toEqual({
        id: { in: [] },
      });
    },
  );

  it('canAct: the Owner on a live request raised by someone else, not on a closed one', async () => {
    const { service, sr } = setup();
    sr.findMany.mockResolvedValue([
      dbRow({ raisedBy: { id: OTHER, name: 'Deepa' } }),
      dbRow({ raisedBy: { id: OTHER, name: 'Deepa' }, status: 'CLOSED' }),
      dbRow({ status: 'IN_PROGRESS' }),
      dbRow({ status: 'RESOLVED' }),
    ]);
    const out = await service.list(as('BOSS'), query());
    expect(out.items.map((i) => i.canAct)).toEqual([true, false, true, false]);
  });

  it('canAct: a Manager only on their own live request', async () => {
    const { service, sr } = setup();
    sr.findMany.mockResolvedValue([
      dbRow(),
      dbRow({ raisedBy: { id: OTHER, name: 'Deepa' } }),
    ]);
    const out = await service.list(as('MANAGER'), query());
    expect(out.items.map((i) => i.canAct)).toEqual([true, false]);
  });
});

describe('SupportRequestsService.get', () => {
  it('reads inside the scope', async () => {
    const { service, sr } = setup();
    await expect(service.get(as(), ID)).resolves.toMatchObject({ id: ID });
    expect(sr.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: ID }, supportRequestScope(as())] },
      select: SUPPORT_SELECT,
    });
  });

  it('404s outside the scope', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.get(as(), ID)).rejects.toThrow(
      new NotFoundException('This support request was not found.'),
    );
  });

  it('a TL is looked up with the nothing scope', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.get(as('TL'), ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, { id: { in: [] } }],
    });
  });
});

describe('SupportRequestsService.raise', () => {
  const dto = {
    category: 'BILLING',
    subject: 'Subject',
    description: 'Description',
  } as never;

  it('creates the request for the session agency with its first change row and notifies', async () => {
    const { service, tx, sr } = setup();
    const out = await service.raise(as(), {
      ...(dto as object),
      agencyId: 'someone-else',
    } as never);
    expect(sr.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        raisedById: ME,
        category: 'BILLING',
        subject: 'Subject',
        description: 'Description',
      },
      select: { id: true },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: {
        requestId: ID,
        fromStatus: null,
        toStatus: 'OPEN',
        changedById: ME,
        byAgency: true,
      },
    });
    expect(notifyPlatformOfRaise).toHaveBeenCalledWith(tx, ID);
    expect(out.id).toBe(ID);
  });

  it('counts only the live requests of this agency', async () => {
    const { service, sr } = setup();
    await service.raise(as(), dto);
    expect(sr.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, status: { in: ['OPEN', 'IN_PROGRESS'] } },
    });
  });

  it('refuses at 50 live requests and writes nothing', async () => {
    const { service, sr, tx } = setup();
    sr.count.mockResolvedValue(50);
    await expect(service.raise(as(), dto)).rejects.toThrow(
      new ConflictException(
        'There are too many open requests. Wait for some to be answered.',
      ),
    );
    expect(sr.create).not.toHaveBeenCalled();
    expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
    expect(notifyPlatformOfRaise).not.toHaveBeenCalled();
  });

  it('accepts the 50th (49 live)', async () => {
    const { service, sr } = setup();
    sr.count.mockResolvedValue(49);
    await service.raise(as(), dto);
    expect(sr.create).toHaveBeenCalledTimes(1);
  });
});

describe('SupportRequestsService.withdraw', () => {
  const lock = (
    tx: ReturnType<typeof setup>['tx'],
    status: SupportRequestStatus,
    assignedToId: string | null = null,
  ) => tx.$queryRaw.mockResolvedValue([{ status, assignedToId }]);

  it('closes an open request with the default note', async () => {
    const { service, tx, sr } = setup();
    await service.withdraw(as(), ID, {});
    expect(sr.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'CLOSED',
        resolutionNote: 'Withdrawn by the agency.',
        resolvedById: ME,
        resolvedAt: expect.any(Date),
      },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: {
        requestId: ID,
        fromStatus: 'OPEN',
        toStatus: 'CLOSED',
        fromAssigneeId: null,
        toAssigneeId: null,
        note: 'Withdrawn by the agency.',
        changedById: ME,
        byAgency: true,
      },
    });
  });

  it('stores the note the agency typed, and a null note falls back to the default', async () => {
    const typed = setup();
    await typed.service.withdraw(as(), ID, { note: 'Duplicate' });
    expect(typed.sr.update.mock.calls[0]?.[0].data.resolutionNote).toBe(
      'Duplicate',
    );
    expect(
      typed.tx.supportRequestChange.create.mock.calls[0]?.[0].data.note,
    ).toBe('Duplicate');

    const none = setup();
    await none.service.withdraw(as(), ID, { note: null });
    expect(none.sr.update.mock.calls[0]?.[0].data.resolutionNote).toBe(
      'Withdrawn by the agency.',
    );
  });

  it('withdraws an in-progress request and keeps the assignee on the change row', async () => {
    const { service, tx } = setup();
    lock(tx, 'IN_PROGRESS', 'p1');
    await service.withdraw(as(), ID, {});
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'IN_PROGRESS',
        toStatus: 'CLOSED',
        fromAssigneeId: 'p1',
        toAssigneeId: 'p1',
      }),
    });
  });

  it.each<SupportRequestStatus>(['CLOSED', 'RESOLVED'])(
    'refuses a %s request',
    async (status) => {
      const { service, tx, sr } = setup();
      lock(tx, status);
      await expect(service.withdraw(as(), ID, {})).rejects.toThrow(
        new ConflictException('This request is already closed.'),
      );
      expect(sr.update).not.toHaveBeenCalled();
      expect(tx.supportRequestChange.create).not.toHaveBeenCalled();
    },
  );

  it('404s before locking when the request is out of scope', async () => {
    const { service, sr, prisma } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.withdraw(as(), ID, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, supportRequestScope(as())],
    });
  });

  it('404s when the request drops out of scope between the check and the lock', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValueOnce({ id: ID }).mockResolvedValueOnce(null);
    await expect(service.withdraw(as(), ID, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(sr.update).not.toHaveBeenCalled();
  });

  it('a Manager cannot withdraw a request raised by someone else (404 through the scope)', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(
      service.withdraw(as('MANAGER'), ID, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, { agencyId: AGENCY, raisedById: ME }],
    });
  });
});

describe('SupportRequestsService evidence', () => {
  const file = { originalname: 'a.pdf', size: 4, buffer: Buffer.from('x') };

  it('checks visibility, then stores as an agency uploader and returns the re-read', async () => {
    const { service, prisma, storage, limits } = setup();
    const out = await service.addEvidence(as(), ID, file);
    expect(addSupportEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      ID,
      file,
      { id: ME, byAgency: true },
    );
    expect(out.id).toBe(ID);
  });

  it('404s for a request out of scope and stores nothing', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.addEvidence(as(), ID, file)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(addSupportEvidence).not.toHaveBeenCalled();
  });

  it('passes a missing file on so the helper can refuse it, and propagates that error', async () => {
    const { service } = setup();
    const refusal = new Error('Choose a file to upload.');
    vi.mocked(addSupportEvidence).mockRejectedValue(refusal);
    await expect(service.addEvidence(as(), ID, undefined)).rejects.toBe(
      refusal,
    );
    expect(vi.mocked(addSupportEvidence).mock.calls[0]?.[4]).toBeUndefined();
  });

  it('download is scoped first, then delegates', async () => {
    const out = setup();
    const stored = { stream: {}, fileName: 'a', mimeType: 'b', sizeBytes: 1 };
    vi.mocked(openSupportEvidence).mockResolvedValue(stored as never);
    await expect(out.service.evidence(as(), ID, 'ev-1')).resolves.toBe(stored);
    expect(openSupportEvidence).toHaveBeenCalledWith(
      out.prisma,
      out.storage,
      ID,
      'ev-1',
    );

    const hidden = setup();
    hidden.sr.findFirst.mockResolvedValue(null);
    vi.mocked(openSupportEvidence).mockClear();
    await expect(
      hidden.service.evidence(as(), ID, 'ev-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(openSupportEvidence).not.toHaveBeenCalled();
  });
});

describe('SupportRequestsService.raise agency lock', () => {
  const dto = {
    category: 'BILLING',
    subject: 'Subject',
    description: 'Description',
  } as never;

  it('locks the caller agency row before counting, so parallel raises cannot all pass the limit', async () => {
    const { service, tx, sr } = setup();
    await service.raise(as(), dto);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [
      string[],
      ...unknown[],
    ];
    expect(strings.join('?')).toBe(
      'SELECT "id" FROM "agencies" WHERE "id" = ? FOR UPDATE',
    );
    expect(values).toEqual([AGENCY]);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      sr.count.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      sr.create.mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe('SupportRequestsService.withdraw (more)', () => {
  it('the Owner withdraws a colleague request in the same agency: no raisedById term, the Owner is the resolver', async () => {
    const { service, sr, tx } = setup();
    await service.withdraw(as('BOSS'), ID, { note: 'Not needed' });
    expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, { agencyId: AGENCY }],
    });
    expect(sr.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'CLOSED',
        resolutionNote: 'Not needed',
        resolvedById: ME,
        resolvedAt: expect.any(Date),
      },
    });
    expect(tx.supportRequestChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ byAgency: true, changedById: ME }),
    });
  });

  it.each<Role>(['MANAGER', 'ACCOUNTS'])(
    'a %s withdraws only a request they raised in their agency (scope on the pre-check and the re-check)',
    async (role) => {
      const { service, sr } = setup();
      await service.withdraw(as(role), ID, {});
      const wheres = sr.findFirst.mock.calls.map((c) => c[0].where);
      expect(wheres[0]).toEqual({
        AND: [{ id: ID }, { agencyId: AGENCY, raisedById: ME }],
      });
      expect(wheres[1]).toEqual(wheres[0]);
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets the nothing scope and a 404 before any lock',
    async (role) => {
      const { service, sr, prisma } = setup();
      sr.findFirst.mockResolvedValue(null);
      await expect(service.withdraw(as(role), ID, {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: ID }, { id: { in: [] } }],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('re-checks the scope inside the transaction with the transaction client', async () => {
    const { service, tx, sr } = setup();
    await service.withdraw(as(), ID, {});
    expect(sr.findFirst).toHaveBeenCalledTimes(3);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('SupportRequestsService.list (more)', () => {
  it('a page past the end is empty and keeps the real total', async () => {
    const { service, sr } = setup();
    sr.findMany.mockResolvedValue([]);
    sr.count.mockResolvedValue(120);
    const out = await service.list(as(), query({ page: 99, pageSize: 20 }));
    expect(sr.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 1960,
      take: 20,
    });
    expect(out).toEqual({ items: [], total: 120, page: 99, pageSize: 20 });
  });

  it('an Accounts person sees only their own requests', async () => {
    const { service, sr } = setup();
    await service.list(as('ACCOUNTS'), query());
    expect(sr.findMany.mock.calls[0]?.[0].where.AND[0]).toEqual({
      agencyId: AGENCY,
      raisedById: ME,
    });
  });
});

describe('SupportRequestsService evidence (more)', () => {
  it('a closed request refuses the file with the helper 409 and the response is not re-read', async () => {
    const { service, sr } = setup();
    vi.mocked(addSupportEvidence).mockRejectedValue(
      new ConflictException('This request is closed; it takes no more files.'),
    );
    await expect(
      service.addEvidence(as(), ID, {
        originalname: 'a.pdf',
        size: 4,
        buffer: Buffer.from('x'),
      }),
    ).rejects.toThrow(
      new ConflictException('This request is closed; it takes no more files.'),
    );
    // Only the visibility check ran; no re-read after the refusal.
    expect(sr.findFirst).toHaveBeenCalledTimes(1);
  });

  it('a TL (nothing scope) cannot download: 404 and no storage read', async () => {
    const { service, sr } = setup();
    sr.findFirst.mockResolvedValue(null);
    await expect(service.evidence(as('TL'), ID, 'ev-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(sr.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, { id: { in: [] } }],
    });
    expect(openSupportEvidence).not.toHaveBeenCalled();
  });
});
