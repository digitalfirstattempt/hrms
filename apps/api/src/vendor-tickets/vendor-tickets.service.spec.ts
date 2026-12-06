import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { vendorTicketScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { UploadedDocument } from '../employees/document-file.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorTicketsService } from './vendor-tickets.service.js';
import * as ticketData from './ticket-data.js';

vi.mock('./ticket-data.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ticket-data.js')>()),
  addEvidence: vi.fn().mockResolvedValue(undefined),
  openEvidence: vi.fn(),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const TICKET = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const VENDOR = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const AT = new Date('2026-11-20T04:30:00.000Z');
const caller = (role: Role) => ({ id: ME, role, agencyId: AGENCY });

function ticketRow(status = 'OPEN') {
  return {
    id: TICKET,
    code: 1,
    kind: 'SUBMISSION',
    status,
    subject: 'Why rejected',
    description: 'Please explain',
    createdAt: AT,
    resolutionNote: null,
    resolvedAt: null,
    vendor: { id: VENDOR, code: 1, name: 'Deepa Agency' },
    candidate: null,
    payout: null,
    resolvedBy: null,
    evidence: [],
    changes: [],
  };
}

function setup(
  opts: {
    status?: string;
  } = {},
) {
  const { status = 'OPEN' } = opts;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ status }]),
    vendorTicket: {
      findFirst: vi.fn().mockResolvedValue({ id: TICKET }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      update: vi.fn().mockResolvedValue({}),
    },
    vendorTicketChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    vendorTicket: {
      findFirst: vi.fn(
        async (args: { select: object }): Promise<object | null> =>
          'code' in args.select ? ticketRow() : { id: TICKET },
      ),
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
    },
    $transaction: vi.fn(),
  };
  // The transaction callback form runs on `tx`; the list's read transaction runs on `tx` too.
  prisma.$transaction.mockImplementation(
    async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  );
  const storage = {} as unknown as FileStorageService;
  const limits = {} as unknown as LimitsService;
  const service = new VendorTicketsService(
    prisma as unknown as PrismaService,
    storage,
    limits,
  );
  return { service, prisma, tx, storage, limits };
}

/** Prisma's first scope check goes to `prisma`, the in-transaction one to `tx`: both return `null` for "not visible". */
function outOfScope(prisma: ReturnType<typeof setup>['prisma']) {
  prisma.vendorTicket.findFirst.mockImplementation(async () => null);
}

describe('VendorTicketsService.list', () => {
  function listSetup(rows: unknown[] = [], total = 0) {
    const s = setup();
    s.tx.vendorTicket.findMany.mockResolvedValue(rows);
    s.tx.vendorTicket.count.mockResolvedValue(total);
    return s;
  }

  it('applies the caller’s vendor ticket scope first and shares the where', async () => {
    const { service, tx, prisma } = listSetup();
    const out = await service.list(caller('MANAGER'), {
      page: 1,
      pageSize: 25,
    });
    const find = tx.vendorTicket.findMany;
    const count = tx.vendorTicket.count;
    const where = find.mock.calls[0]?.[0].where;
    expect(where).toEqual({ AND: [vendorTicketScope(caller('MANAGER'))] });
    expect(where).toEqual({ AND: [{ vendor: { ownerId: ME } }] });
    expect(count).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
    expect(out).toEqual({ items: [], total: 0, page: 1, pageSize: 25 });
  });

  it('scopes the Owner to the agency and Accounts to payout tickets', async () => {
    const owner = listSetup();
    await owner.service.list(caller('BOSS'), { page: 1, pageSize: 25 });
    expect(owner.tx.vendorTicket.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ vendor: { agencyId: AGENCY } }],
    });

    const accounts = listSetup();
    await accounts.service.list(caller('ACCOUNTS'), {
      page: 1,
      pageSize: 25,
    });
    expect(accounts.tx.vendorTicket.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ vendor: { agencyId: AGENCY }, kind: 'PAYOUT' }],
    });
  });

  it('adds each filter only when given, and the search over subject, vendor and candidate', async () => {
    const { service, tx } = listSetup();
    await service.list(caller('BOSS'), {
      page: 1,
      pageSize: 25,
      status: 'IN_REVIEW',
      kind: 'PAYOUT',
      vendorId: VENDOR,
      q: 'acme',
    });
    const contains = { contains: 'acme', mode: 'insensitive' };
    expect(tx.vendorTicket.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { vendor: { agencyId: AGENCY } },
        { status: 'IN_REVIEW' },
        { kind: 'PAYOUT' },
        { vendorId: VENDOR },
        {
          OR: [
            { subject: contains },
            { vendor: { name: contains } },
            { candidate: { name: contains } },
          ],
        },
      ],
    });
  });

  it('adds no search clause for an empty q', async () => {
    const { service, tx } = listSetup();
    await service.list(caller('BOSS'), { page: 1, pageSize: 25, q: '' });
    expect(tx.vendorTicket.findMany.mock.calls[0]?.[0].where.AND).toHaveLength(
      1,
    );
  });

  it('orders newest first with an id tiebreak and pages with skip and take', async () => {
    const { service, tx } = listSetup([], 45);
    const out = await service.list(caller('BOSS'), { page: 3, pageSize: 20 });
    const args = tx.vendorTicket.findMany.mock.calls[0]?.[0];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args.skip).toBe(40);
    expect(args.take).toBe(20);
    // A page past the end: no rows, the total still set.
    expect(out).toEqual({ items: [], total: 45, page: 3, pageSize: 20 });
  });

  it.each<[Role, boolean]>([
    ['BOSS', true],
    ['MANAGER', true],
    ['ACCOUNTS', true],
    ['TL', false],
    ['RECRUITER', false],
  ])(
    'sets canAct from the role (%s -> %s) on live tickets only',
    async (role, may) => {
      const { service } = listSetup(
        [ticketRow('OPEN'), ticketRow('RESOLVED')],
        2,
      );
      const out = await service.list(caller(role), { page: 1, pageSize: 25 });
      expect(out.items.map((i) => i.canAct)).toEqual([may, false]);
    },
  );
});

describe('VendorTicketsService.get', () => {
  it('reads inside the scope', async () => {
    const { service, prisma } = setup();
    const out = await service.get(caller('MANAGER'), TICKET);
    expect(out.id).toBe(TICKET);
    expect(prisma.vendorTicket.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: TICKET }, { vendor: { ownerId: ME } }],
      },
      select: ticketData.TICKET_SELECT,
    });
  });

  it('is a 404 for a ticket outside the scope', async () => {
    const { service, prisma } = setup();
    outOfScope(prisma);
    const error = await service
      .get(caller('MANAGER'), TICKET)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      ticketData.TICKET_NOT_FOUND,
    );
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'matches nothing for a %s, who has no ticket access (404)',
    async (role) => {
      const { service, prisma } = setup();
      outOfScope(prisma);
      await expect(service.get(caller(role), TICKET)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.vendorTicket.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: TICKET }, { id: { in: [] } }] },
        select: ticketData.TICKET_SELECT,
      });
    },
  );
});

describe('VendorTicketsService.review', () => {
  it('moves OPEN to IN_REVIEW and writes one change row', async () => {
    const { service, tx, prisma } = setup({ status: 'OPEN' });
    const out = await service.review(caller('MANAGER'), TICKET, {
      note: 'Looking into it',
    });
    expect(tx.vendorTicket.update).toHaveBeenCalledWith({
      where: { id: TICKET },
      data: { status: 'IN_REVIEW' },
    });
    expect(tx.vendorTicketChange.create).toHaveBeenCalledWith({
      data: {
        ticketId: TICKET,
        fromStatus: 'OPEN',
        toStatus: 'IN_REVIEW',
        note: 'Looking into it',
        changedById: ME,
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(out.id).toBe(TICKET);
  });

  it('writes a null note when none is given', async () => {
    const { service, tx } = setup();
    await service.review(caller('BOSS'), TICKET, {});
    expect(tx.vendorTicketChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ note: null }),
    });
    await service.review(caller('BOSS'), TICKET, { note: null });
    expect(tx.vendorTicketChange.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ note: null }),
    });
  });

  it.each(['IN_REVIEW', 'RESOLVED', 'REJECTED'])(
    'refuses a %s ticket (409) with no update and no change row',
    async (status) => {
      const { service, tx } = setup({ status });
      const error = await service
        .review(caller('BOSS'), TICKET, {})
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        'Only an open ticket can be taken into review.',
      );
      expect(tx.vendorTicket.update).not.toHaveBeenCalled();
      expect(tx.vendorTicketChange.create).not.toHaveBeenCalled();
    },
  );

  it('is a 404 before any transaction when the ticket is out of scope', async () => {
    const { service, prisma } = setup();
    outOfScope(prisma);
    await expect(
      service.review(caller('ACCOUNTS'), TICKET, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('re-checks the scope after the lock: a vendor moved meanwhile is a 404', async () => {
    const { service, tx } = setup();
    // First check passes on `prisma`; the in-transaction check is the `tx` one and returns null.
    tx.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(
      service.review(caller('MANAGER'), TICKET, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorTicket.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: TICKET }, { vendor: { ownerId: ME } }] },
      select: { id: true },
    });
    expect(tx.vendorTicket.update).not.toHaveBeenCalled();
    expect(tx.vendorTicketChange.create).not.toHaveBeenCalled();
  });
});

describe('VendorTicketsService.resolve', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T19:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('records the outcome, note, resolver and time from an OPEN ticket', async () => {
    const { service, tx } = setup({ status: 'OPEN' });
    await service.resolve(caller('BOSS'), TICKET, {
      outcome: 'RESOLVED',
      note: 'Paid again',
    });
    expect(tx.vendorTicket.update).toHaveBeenCalledWith({
      where: { id: TICKET },
      data: {
        status: 'RESOLVED',
        resolutionNote: 'Paid again',
        resolvedById: ME,
        resolvedAt: new Date('2026-11-28T19:00:00.000Z'),
      },
    });
    expect(tx.vendorTicketChange.create).toHaveBeenCalledWith({
      data: {
        ticketId: TICKET,
        fromStatus: 'OPEN',
        toStatus: 'RESOLVED',
        note: 'Paid again',
        changedById: ME,
      },
    });
  });

  it('rejects a ticket that is in review, keeping the from status', async () => {
    const { service, tx } = setup({ status: 'IN_REVIEW' });
    await service.resolve(caller('MANAGER'), TICKET, {
      outcome: 'REJECTED',
      note: 'Not valid',
    });
    expect(tx.vendorTicket.update).toHaveBeenCalledWith({
      where: { id: TICKET },
      data: expect.objectContaining({ status: 'REJECTED' }),
    });
    expect(tx.vendorTicketChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'IN_REVIEW',
        toStatus: 'REJECTED',
      }),
    });
  });

  it.each(['RESOLVED', 'REJECTED'])(
    'refuses an already decided %s ticket (409)',
    async (status) => {
      const { service, tx } = setup({ status });
      const error = await service
        .resolve(caller('BOSS'), TICKET, { outcome: 'RESOLVED', note: 'x' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        'This ticket is already decided.',
      );
      expect(tx.vendorTicket.update).not.toHaveBeenCalled();
      expect(tx.vendorTicketChange.create).not.toHaveBeenCalled();
    },
  );

  it('is a 404 before any transaction when out of scope', async () => {
    const { service, prisma } = setup();
    outOfScope(prisma);
    await expect(
      service.resolve(caller('ACCOUNTS'), TICKET, {
        outcome: 'RESOLVED',
        note: 'x',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('re-checks the scope after the lock (404, no update)', async () => {
    const { service, tx } = setup();
    tx.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(
      service.resolve(caller('MANAGER'), TICKET, {
        outcome: 'RESOLVED',
        note: 'x',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorTicket.update).not.toHaveBeenCalled();
    expect(tx.vendorTicketChange.create).not.toHaveBeenCalled();
  });
});

describe('VendorTicketsService evidence', () => {
  const file: UploadedDocument = {
    originalname: 'proof.pdf',
    size: 10,
    buffer: Buffer.from('%PDF'),
  };

  beforeEach(() => {
    vi.mocked(ticketData.addEvidence).mockClear();
    vi.mocked(ticketData.openEvidence).mockReset();
  });

  it('adds evidence with the staff id after the scope check, then re-reads', async () => {
    const { service, prisma, storage, limits } = setup();
    const out = await service.addEvidence(caller('MANAGER'), TICKET, file);
    expect(ticketData.addEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      TICKET,
      file,
      ME,
    );
    expect(out.id).toBe(TICKET);
  });

  it('passes a missing file on to be refused there', async () => {
    const { service, prisma, storage, limits } = setup();
    await service.addEvidence(caller('BOSS'), TICKET, undefined);
    expect(ticketData.addEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      TICKET,
      undefined,
      ME,
    );
  });

  it('never reaches storage for a ticket out of scope', async () => {
    const { service, prisma } = setup();
    outOfScope(prisma);
    await expect(
      service.addEvidence(caller('ACCOUNTS'), TICKET, file),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ticketData.addEvidence).not.toHaveBeenCalled();
  });

  it('opens an evidence file only after the scope check', async () => {
    const { service, prisma } = setup();
    outOfScope(prisma);
    await expect(
      service.evidence(caller('MANAGER'), TICKET, 'e1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ticketData.openEvidence).not.toHaveBeenCalled();
  });

  it('returns the opened file for a visible ticket', async () => {
    const { service, prisma, storage } = setup();
    const opened = {
      stream: {},
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 3,
    };
    vi.mocked(ticketData.openEvidence).mockResolvedValue(opened as never);
    await expect(
      service.evidence(caller('MANAGER'), TICKET, 'e1'),
    ).resolves.toBe(opened);
    expect(ticketData.openEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      TICKET,
      'e1',
    );
  });
});

describe('VendorTicketsService role scope on writes (T-884, D-219)', () => {
  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s is a 404 on review, resolve and evidence, the scope matching no row',
    async (role) => {
      const { service, prisma } = setup();
      outOfScope(prisma);
      await expect(
        service.review(caller(role), TICKET, {}),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.resolve(caller(role), TICKET, {
          outcome: 'RESOLVED',
          note: 'x',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.addEvidence(caller(role), TICKET, undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.vendorTicket.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: TICKET }, vendorTicketScope(caller(role))] },
        select: { id: true },
      });
      expect(ticketData.addEvidence).not.toHaveBeenCalled();
    },
  );

  it('Accounts decides a payout ticket inside its scope, and the scope check carries kind PAYOUT', async () => {
    const { service, tx, prisma } = setup({ status: 'IN_REVIEW' });
    await service.resolve(caller('ACCOUNTS'), TICKET, {
      outcome: 'RESOLVED',
      note: 'Paid',
    });
    expect(prisma.vendorTicket.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: TICKET }, { vendor: { agencyId: AGENCY }, kind: 'PAYOUT' }],
      },
      select: { id: true },
    });
    expect(tx.vendorTicket.update).toHaveBeenCalledTimes(1);
  });

  it('Accounts reads a payout ticket inside its scope and may act on it', async () => {
    const { service, prisma } = setup();
    const out = await service.get(caller('ACCOUNTS'), TICKET);
    expect(out.canAct).toBe(true);
    expect(prisma.vendorTicket.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: TICKET }, { vendor: { agencyId: AGENCY }, kind: 'PAYOUT' }],
      },
      select: ticketData.TICKET_SELECT,
    });
  });
});
