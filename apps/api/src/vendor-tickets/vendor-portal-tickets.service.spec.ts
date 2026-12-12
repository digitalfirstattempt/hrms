import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  vendorPayoutPortalScope,
  vendorTicketPortalScope,
  vendorWideCandidateScope,
} from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { Prisma } from '../generated/prisma/client.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { ListPortalVendorTicketsQuery } from './dto/list-vendor-tickets.query.js';
import type { RaiseVendorTicketDto } from './dto/raise-vendor-ticket.dto.js';
import { VendorPortalTicketsService } from './vendor-portal-tickets.service.js';

const { createNotifications, addEvidence, openEvidence } = vi.hoisted(() => ({
  createNotifications: vi.fn(),
  addEvidence: vi.fn(),
  openEvidence: vi.fn(),
}));
vi.mock('../common/create-notifications.js', () => ({ createNotifications }));
vi.mock('./ticket-data.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ticket-data.js')>()),
  addEvidence,
  openEvidence,
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const VENDOR = {
  id: 'v1',
  agencyId: AGENCY,
  name: 'Deepa Staffing',
  ownerId: 'mgr',
} as VendorSession;

const ticketRow = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  code: 7,
  kind: 'SUBMISSION',
  status: 'OPEN',
  subject: 'Not credited',
  description: 'Details',
  createdAt: new Date('2026-12-01T05:00:00Z'),
  resolutionNote: null,
  resolvedAt: null,
  vendor: { id: 'v1', code: 1, name: 'Deepa Staffing' },
  candidate: null,
  payout: null,
  resolvedBy: null,
  evidence: [],
  changes: [],
  ...over,
});

function uniqueViolation(target = 'vendor_tickets_candidateId_key') {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });
}

function build() {
  const tx = {
    vendorTicket: {
      create: vi.fn().mockResolvedValue({ id: 't1', code: 7 }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([{ id: 'boss' }, { id: 'mgr' }]),
    },
  };
  const prisma = {
    vendorTicket: { findFirst: vi.fn().mockResolvedValue(ticketRow()) },
    candidate: {
      findFirst: vi.fn().mockResolvedValue({ id: 'c1', name: 'Deepa' }),
    },
    vendorPayout: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'p1',
        joining: { submission: { candidate: { name: 'Deepa' } } },
      }),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) =>
    fn(tx),
  );
  const storage = {} as FileStorageService;
  const limits = {} as LimitsService;
  const service = new VendorPortalTicketsService(
    prisma as unknown as PrismaService,
    storage,
    limits,
  );
  return { prisma, tx, storage, limits, service };
}

const query = (over: Partial<ListPortalVendorTicketsQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...over }) as ListPortalVendorTicketsQuery;
const dto = (over: Partial<RaiseVendorTicketDto> = {}) =>
  ({
    kind: 'SUBMISSION',
    candidateId: 'c1',
    subject: 'Not credited',
    description: 'Details',
    ...over,
  }) as RaiseVendorTicketDto;
const payoutDto = (over: Partial<RaiseVendorTicketDto> = {}) =>
  dto({ kind: 'PAYOUT', candidateId: undefined, payoutId: 'p1', ...over });

beforeEach(() => {
  createNotifications.mockReset().mockResolvedValue(1);
  addEvidence.mockReset().mockResolvedValue(undefined);
  openEvidence.mockReset();
});

describe('VendorPortalTicketsService.list (T-884)', () => {
  it('scopes to the signed-in vendor only, with one where for rows and count, in a read transaction', async () => {
    const { tx, prisma, service } = build();
    await service.list(VENDOR, query());
    const where = { AND: [vendorTicketPortalScope('v1')] };
    expect(tx.vendorTicket.findMany.mock.calls[0]![0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 10,
    });
    expect(tx.vendorTicket.count).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction.mock.calls[0]![1]).toBe(READ_TRANSACTION);
  });

  it('adds a status term and a case-insensitive subject term', async () => {
    const { tx, service } = build();
    await service.list(VENDOR, query({ status: 'OPEN', q: 'pay' }));
    expect(tx.vendorTicket.findMany.mock.calls[0]![0].where).toEqual({
      AND: [
        { vendorId: 'v1' },
        { status: 'OPEN' },
        { subject: { contains: 'pay', mode: 'insensitive' } },
      ],
    });
  });

  it('adds nothing for an empty search', async () => {
    const { tx, service } = build();
    await service.list(VENDOR, query({ q: '' }));
    expect(tx.vendorTicket.findMany.mock.calls[0]![0].where).toEqual({
      AND: [{ vendorId: 'v1' }],
    });
  });

  it('maps rows to the portal shape and answers a page past the end with the real total', async () => {
    const { tx, service } = build();
    tx.vendorTicket.findMany.mockResolvedValue([ticketRow()]);
    tx.vendorTicket.count.mockResolvedValue(4);
    const page = await service.list(VENDOR, query({ page: 1, pageSize: 2 }));
    expect(page.total).toBe(4);
    expect(page.items[0]).toMatchObject({
      id: 't1',
      code: 7,
      createdAt: '2026-12-01T05:00:00.000Z',
    });
    // The vendor never sees which staff member decided.
    expect(page.items[0]).not.toHaveProperty('resolvedBy');
    expect(page.items[0]).not.toHaveProperty('vendor');

    tx.vendorTicket.findMany.mockResolvedValue([]);
    const past = await service.list(VENDOR, query({ page: 3, pageSize: 2 }));
    expect(past).toEqual({ items: [], total: 4, page: 3, pageSize: 2 });
    expect(tx.vendorTicket.findMany.mock.calls[1]![0]).toMatchObject({
      skip: 4,
      take: 2,
    });
  });
});

describe('VendorPortalTicketsService.get (T-884)', () => {
  it('returns the vendor’s own ticket, found through its scope', async () => {
    const { prisma, service } = build();
    const result = await service.get(VENDOR, 't1');
    expect(prisma.vendorTicket.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 't1' }, vendorTicketPortalScope('v1')],
    });
    expect(result.id).toBe('t1');
  });

  it('answers 404 for another vendor’s or a missing ticket', async () => {
    const { prisma, service } = build();
    prisma.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.get(VENDOR, 't9')).rejects.toThrow(
      new NotFoundException('This ticket was not found.'),
    );
  });
});

describe('VendorPortalTicketsService.raise, the reference (T-884)', () => {
  it.each([
    ['no candidate', dto({ candidateId: undefined })],
    ['a candidate and a payout', dto({ payoutId: 'p1' })],
    ['an empty candidate', dto({ candidateId: '' })],
  ])('refuses a SUBMISSION ticket with %s', async (_name, input) => {
    const { prisma, tx, service } = build();
    await expect(service.raise(VENDOR, input)).rejects.toThrow(
      new BadRequestException(
        'Choose the candidate this submission ticket is about.',
      ),
    );
    expect(prisma.candidate.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorTicket.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no payout', payoutDto({ payoutId: undefined })],
    ['a payout and a candidate', payoutDto({ candidateId: 'c1' })],
  ])('refuses a PAYOUT ticket with %s', async (_name, input) => {
    const { prisma, tx, service } = build();
    await expect(service.raise(VENDOR, input)).rejects.toThrow(
      new BadRequestException('Choose the payout this payout ticket is about.'),
    );
    expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorTicket.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a candidate outside the vendor’s own, looking up with the vendor-wide scope and not archived', async () => {
    const { prisma, tx, service } = build();
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(service.raise(VENDOR, dto())).rejects.toThrow(
      new NotFoundException('This candidate was not found.'),
    );
    expect(prisma.candidate.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'c1' }, vendorWideCandidateScope('v1'), { archivedAt: null }],
    });
    expect(tx.vendorTicket.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a payout outside the vendor’s own', async () => {
    const { prisma, tx, service } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue(null);
    await expect(service.raise(VENDOR, payoutDto())).rejects.toThrow(
      new NotFoundException('This payout was not found.'),
    );
    expect(prisma.vendorPayout.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'p1' }, vendorPayoutPortalScope('v1')],
    });
    expect(tx.vendorTicket.create).not.toHaveBeenCalled();
  });
});

describe('VendorPortalTicketsService.raise, the write (T-884)', () => {
  it('writes a SUBMISSION ticket for the session vendor with its first step, then reads it back', async () => {
    const { prisma, tx, service } = build();
    // The request cannot choose the vendor: even a smuggled field is ignored.
    const result = await service.raise(VENDOR, {
      ...dto(),
      vendorId: 'other',
    } as RaiseVendorTicketDto);
    expect(tx.vendorTicket.create.mock.calls[0]![0]).toEqual({
      data: {
        vendorId: 'v1',
        kind: 'SUBMISSION',
        candidateId: 'c1',
        subject: 'Not credited',
        description: 'Details',
        changes: { create: { fromStatus: null, toStatus: 'OPEN' } },
      },
      select: { id: true, code: true },
    });
    expect(prisma.vendorTicket.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 't1' }, vendorTicketPortalScope('v1')],
    });
    expect(result.id).toBe('t1');
  });

  it('writes a PAYOUT ticket about the payout', async () => {
    const { tx, service } = build();
    await service.raise(VENDOR, payoutDto());
    expect(tx.vendorTicket.create.mock.calls[0]![0].data).toMatchObject({
      vendorId: 'v1',
      kind: 'PAYOUT',
      payoutId: 'p1',
    });
    expect(tx.vendorTicket.create.mock.calls[0]![0].data).not.toHaveProperty(
      'candidateId',
    );
  });

  it('answers 409 about a candidate when the unique index refuses a SUBMISSION ticket', async () => {
    const { tx, service } = build();
    tx.vendorTicket.create.mockRejectedValue(uniqueViolation());
    await expect(service.raise(VENDOR, dto())).rejects.toThrow(
      new ConflictException(
        'There is already an open ticket about this candidate.',
      ),
    );
  });

  it('answers 409 about a payout when the unique index refuses a PAYOUT ticket', async () => {
    const { tx, service } = build();
    tx.vendorTicket.create.mockRejectedValue(
      uniqueViolation('vendor_tickets_payoutId_key'),
    );
    await expect(service.raise(VENDOR, payoutDto())).rejects.toThrow(
      new ConflictException(
        'There is already an open ticket about this payout.',
      ),
    );
  });

  it('rethrows a unique violation on another constraint (the ticket code) instead of calling it a duplicate', async () => {
    const { tx, service } = build();
    const other = uniqueViolation('vendor_tickets_code_key');
    tx.vendorTicket.create.mockRejectedValue(other);
    await expect(service.raise(VENDOR, dto())).rejects.toBe(other);
  });

  it('rethrows the candidate index violation for a PAYOUT ticket', async () => {
    const { tx, service } = build();
    const other = uniqueViolation('vendor_tickets_candidateId_key');
    tx.vendorTicket.create.mockRejectedValue(other);
    await expect(service.raise(VENDOR, payoutDto())).rejects.toBe(other);
  });

  it('does not turn a unique violation from the read-back into a 409', async () => {
    const { prisma, service } = build();
    const other = uniqueViolation();
    prisma.vendorTicket.findFirst.mockRejectedValue(other);
    await expect(service.raise(VENDOR, dto())).rejects.toBe(other);
  });

  it('rethrows any other error unchanged', async () => {
    const { tx, service } = build();
    const boom = new Error('boom');
    tx.vendorTicket.create.mockRejectedValue(boom);
    await expect(service.raise(VENDOR, dto())).rejects.toBe(boom);
  });

  it('rethrows a Prisma error that is not a unique violation', async () => {
    const { tx, service } = build();
    const other = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: 'test',
    });
    tx.vendorTicket.create.mockRejectedValue(other);
    await expect(service.raise(VENDOR, dto())).rejects.toBe(other);
  });

  it('rolls the ticket back when the notice fails: the error reaches the caller and nothing is read back', async () => {
    const { prisma, service } = build();
    const failure = new Error('notify failed');
    createNotifications.mockRejectedValue(failure);
    await expect(service.raise(VENDOR, dto())).rejects.toBe(failure);
    expect(prisma.vendorTicket.findFirst).not.toHaveBeenCalled();
  });
});

describe('VendorPortalTicketsService.raise, the notice to staff (T-884, D-221)', () => {
  it('writes inside the same transaction, never through the plain client', async () => {
    const { prisma, tx, service } = build();
    await service.raise(VENDOR, dto());
    expect(createNotifications.mock.calls[0]![0]).toBe(tx);
    expect(createNotifications.mock.calls[0]![0]).not.toBe(prisma);
  });

  it('tells the Owner and the vendor’s manager of a submission ticket, in the vendor’s agency, never Accounts', async () => {
    const { tx, service } = build();
    await service.raise(VENDOR, dto());
    expect(tx.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        archivedAt: null,
        OR: [{ role: 'BOSS' }, { id: 'mgr' }],
      },
      select: { id: true },
    });
    expect(createNotifications.mock.calls[0]![1]).toEqual([
      {
        userId: 'boss',
        kind: 'VENDOR_TICKET_RAISED',
        message:
          'Deepa Staffing raised a submission ticket (VTK-0007) about Deepa: Not credited',
      },
      {
        userId: 'mgr',
        kind: 'VENDOR_TICKET_RAISED',
        message:
          'Deepa Staffing raised a submission ticket (VTK-0007) about Deepa: Not credited',
      },
    ]);
  });

  it('also tells Accounts of a payout ticket', async () => {
    const { tx, service } = build();
    await service.raise(VENDOR, payoutDto());
    expect(tx.user.findMany.mock.calls[0]![0].where.OR).toEqual([
      { role: 'BOSS' },
      { id: 'mgr' },
      { role: 'ACCOUNTS' },
    ]);
    const rows = createNotifications.mock.calls[0]![1] as { message: string }[];
    expect(rows[0]!.message).toContain('raised a payout ticket (VTK-0007)');
  });

  it('pads the ticket code to four digits and never truncates a longer one', async () => {
    const { tx, service } = build();
    tx.vendorTicket.create.mockResolvedValue({ id: 't1', code: 12345 });
    await service.raise(VENDOR, dto());
    const rows = createNotifications.mock.calls[0]![1] as { message: string }[];
    expect(rows[0]!.message).toContain('(VTK-12345)');
  });

  it('writes no notice when nobody is left to tell', async () => {
    const { tx, service } = build();
    tx.user.findMany.mockResolvedValue([]);
    await service.raise(VENDOR, dto());
    expect(createNotifications.mock.calls[0]![1]).toEqual([]);
  });
});

describe('VendorPortalTicketsService evidence (T-884, D-220)', () => {
  const file = { size: 3, buffer: Buffer.from('abc') } as UploadedDocument;

  it('checks the ticket is the vendor’s own before it stores anything', async () => {
    const { prisma, service } = build();
    prisma.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.addEvidence(VENDOR, 't9', file)).rejects.toThrow(
      new NotFoundException('This ticket was not found.'),
    );
    expect(prisma.vendorTicket.findFirst.mock.calls[0]![0]).toEqual({
      where: { AND: [{ id: 't9' }, vendorTicketPortalScope('v1')] },
      select: { id: true },
    });
    expect(addEvidence).not.toHaveBeenCalled();
  });

  it('stores the file as the vendor (no staff uploader) and reads the ticket back', async () => {
    const { prisma, storage, limits, service } = build();
    const result = await service.addEvidence(VENDOR, 't1', file);
    expect(addEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      't1',
      file,
      null,
    );
    expect(result.id).toBe('t1');
  });

  it('forwards a missing file so the helper can refuse it', async () => {
    const { prisma, storage, limits, service } = build();
    await service.addEvidence(VENDOR, 't1', undefined);
    expect(addEvidence).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      't1',
      undefined,
      null,
    );
  });

  it('lets the helper’s refusal reach the caller and reads nothing back', async () => {
    const { prisma, service } = build();
    addEvidence.mockRejectedValue(new BadRequestException('Choose a file.'));
    await expect(service.addEvidence(VENDOR, 't1', undefined)).rejects.toThrow(
      'Choose a file.',
    );
    // One read for the ownership check, none after the refusal.
    expect(prisma.vendorTicket.findFirst).toHaveBeenCalledTimes(1);
  });

  it('opens an evidence file only on the vendor’s own ticket', async () => {
    const { prisma, storage, service } = build();
    prisma.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.evidence(VENDOR, 't9', 'e1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(openEvidence).not.toHaveBeenCalled();

    prisma.vendorTicket.findFirst.mockResolvedValue({ id: 't1' });
    const stored = { name: 'a.pdf' };
    openEvidence.mockResolvedValue(stored);
    expect(await service.evidence(VENDOR, 't1', 'e1')).toBe(stored);
    expect(openEvidence).toHaveBeenCalledWith(prisma, storage, 't1', 'e1');
  });
});

describe('VendorPortalTicketsService, gaps (r2-11)', () => {
  it('adds only the status term for a status-only list', async () => {
    const { tx, service } = build();
    await service.list(VENDOR, query({ status: 'IN_REVIEW' }));
    const where = { AND: [{ vendorId: 'v1' }, { status: 'IN_REVIEW' }] };
    expect(tx.vendorTicket.findMany.mock.calls[0]![0].where).toEqual(where);
    expect(tx.vendorTicket.count).toHaveBeenCalledWith({ where });
  });

  it('answers 404 when the committed ticket cannot be read back through the vendor scope', async () => {
    const { prisma, tx, service } = build();
    prisma.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.raise(VENDOR, dto())).rejects.toThrow(
      new NotFoundException('This ticket was not found.'),
    );
    expect(tx.vendorTicket.create).toHaveBeenCalledTimes(1);
    expect(prisma.vendorTicket.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 't1' }, vendorTicketPortalScope('v1')],
    });
  });

  it('stores the subject and description exactly as given (trimming is the DTO’s job)', async () => {
    const { tx, service } = build();
    await service.raise(
      VENDOR,
      dto({ subject: '  Not credited  ', description: ' Details ' }),
    );
    expect(tx.vendorTicket.create.mock.calls[0]![0].data).toMatchObject({
      subject: '  Not credited  ',
      description: ' Details ',
    });
  });

  it('refuses a PAYOUT ticket with an empty payout id as a missing payout', async () => {
    const { prisma, tx, service } = build();
    await expect(
      service.raise(VENDOR, payoutDto({ payoutId: '' })),
    ).rejects.toThrow(
      new BadRequestException('Choose the payout this payout ticket is about.'),
    );
    expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorTicket.create).not.toHaveBeenCalled();
  });

  it('writes one notice when the Owner is also the vendor’s manager', async () => {
    const { tx, service } = build();
    tx.user.findMany.mockResolvedValue([{ id: 'boss' }]);
    await service.raise(VENDOR, dto());
    const notices = createNotifications.mock.calls[0]![1] as {
      userId: string;
    }[];
    expect(notices.map((n) => n.userId)).toEqual(['boss']);
  });

  it('names the vendor, the ticket kind, the padded code, the candidate and the subject in the notice', async () => {
    const { service } = build();
    await service.raise(VENDOR, dto());
    const notices = createNotifications.mock.calls[0]![1] as {
      kind: string;
      message: string;
    }[];
    expect(notices[0]!.kind).toBe('VENDOR_TICKET_RAISED');
    expect(notices[0]!.message).toBe(
      'Deepa Staffing raised a submission ticket (VTK-0007) about Deepa: Not credited',
    );
  });

  it('reads the PAYOUT ticket’s candidate name from the payout in the notice', async () => {
    const { prisma, service } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue({
      id: 'p1',
      joining: { submission: { candidate: { name: 'Meera' } } },
    });
    await service.raise(VENDOR, payoutDto());
    const notices = createNotifications.mock.calls[0]![1] as {
      message: string;
    }[];
    expect(notices[0]!.message).toContain(
      'payout ticket (VTK-0007) about Meera',
    );
  });
});
