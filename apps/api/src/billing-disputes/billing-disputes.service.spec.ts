import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  BILLING_DISPUTE_ATTACHMENT_MAX,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  type Role,
} from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { InvoiceNotesService } from '../invoice-notes/invoice-notes.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import { formatRupees } from '../payments/rupees.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { BillingDisputesService } from './billing-disputes.service.js';
import { disputeBase, disputeTotals } from './dispute-totals.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));
vi.mock('./dispute-totals.js', async (original) => ({
  ...(await original<typeof import('./dispute-totals.js')>()),
  disputeTotals: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const DISPUTE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const INVOICE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const CLIENT_MANAGER = '11111111-1111-4111-8111-111111111111';
const PROPOSED_AT = new Date('2026-10-12T05:00:00.000Z');

const as = (role: Role, id = ME) => ({
  agencyId: AGENCY,
  id,
  name: 'Deepa',
  role,
});

const TOTALS = {
  count: 2,
  contestedPaise: 250_000,
  openCount: 3,
  openPaise: 90_000,
  pendingApprovalCount: 1,
  creditedPaise: 0,
  debitedPaise: 0,
  upheldPaise: 0,
};

/** A row as the service's `SELECT` returns it. */
const row = (over: Record<string, unknown> = {}) => ({
  id: DISPUTE,
  invoiceId: INVOICE,
  kind: 'DISPUTE',
  reason: 'RATE',
  amountPaise: 50_000,
  description: 'Client deducted the fee.',
  status: 'OPEN',
  createdAt: new Date('2026-10-10T04:00:00.000Z'),
  raisedBy: { id: ME, name: 'Deepa' },
  proposedOutcome: null,
  proposedAmountPaise: null,
  proposedNote: null,
  proposedBy: null,
  proposedAt: null,
  decisionNote: null,
  decidedBy: null,
  decidedAt: null,
  noteId: null,
  note: null,
  invoice: {
    number: 'INV-0042',
    clientId: 'client-1',
    clientName: 'Acme',
    status: 'ISSUED',
    totalPaise: 118_000,
    settledPaise: 53_000,
  },
  ...over,
});

/** What `visible` selects. */
const visibleRow = (over: Record<string, unknown> = {}) => ({
  id: DISPUTE,
  invoiceId: INVOICE,
  status: 'OPEN',
  amountPaise: 50_000,
  raisedById: ME,
  proposedById: null,
  proposedAt: null,
  proposedOutcome: null,
  proposedAmountPaise: null,
  proposedNote: null,
  invoice: { number: 'INV-0042', status: 'ISSUED' },
  ...over,
});

const pdf = (over: Record<string, unknown> = {}) => ({
  originalname: 'deduction.pdf',
  size: 2_000_000,
  buffer: Buffer.from('%PDF-1.4 content'),
  ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    billingDispute: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      findFirst: vi.fn().mockResolvedValue({ id: DISPUTE }),
    },
    billingDisputeChange: { create: vi.fn().mockResolvedValue({}) },
    billingDisputeAttachment: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
    invoice: {
      findFirst: vi.fn().mockResolvedValue({ id: INVOICE }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        number: 'INV-0042',
        clientName: 'Acme',
        clientId: 'client-1',
        client: { managerId: CLIENT_MANAGER },
      }),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    invoice: { findFirst: vi.fn() },
    billingDispute: { findFirst: vi.fn() },
    billingDisputeAttachment: { findFirst: vi.fn() },
  };
  const notes = { raiseIn: vi.fn().mockResolvedValue('note-1') };
  const storage = {
    newKey: vi.fn().mockReturnValue('key-1.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new BillingDisputesService(
    prisma as unknown as PrismaService,
    notes as unknown as InvoiceNotesService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { service, tx, prisma, notes, storage, limits };
}

beforeEach(() => {
  vi.mocked(createNotifications).mockClear();
  vi.mocked(disputeTotals).mockReset();
  vi.mocked(disputeTotals).mockResolvedValue(TOTALS);
});

describe('BillingDisputesService.list', () => {
  const query = { page: 1, pageSize: 20 };

  it('reads under the caller scope, newest first, in one read transaction', async () => {
    const { service, tx, prisma } = setup();
    const caller = as('MANAGER');
    await service.list(caller, query);
    const base = disputeBase(caller, {});
    expect(tx.billingDispute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [base] },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(tx.billingDispute.count).toHaveBeenCalledWith({
      where: { AND: [base] },
    });
    expect(base).toEqual({ AND: [{ invoice: invoiceScope(caller) }] });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('adds status and kind only when given, and totals ignore both', async () => {
    const { service, tx } = setup();
    const caller = as('BOSS');
    const base = disputeBase(caller, {});

    await service.list(caller, { ...query, status: 'OPEN', kind: 'DISPUTE' });
    expect(tx.billingDispute.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [base, { status: 'OPEN' }, { kind: 'DISPUTE' }],
    });
    expect(disputeTotals).toHaveBeenLastCalledWith(tx, base);

    await service.list(caller, { ...query, status: 'UPHELD' });
    expect(tx.billingDispute.findMany.mock.calls[1]?.[0].where).toEqual({
      AND: [base, { status: 'UPHELD' }],
    });

    await service.list(caller, query);
    expect(tx.billingDispute.findMany.mock.calls[2]?.[0].where).toEqual({
      AND: [base],
    });
  });

  it('answers a page past the end with the echoed page, the total and the totals', async () => {
    const { service, tx } = setup();
    tx.billingDispute.count.mockResolvedValue(37);
    const result = await service.list(as('BOSS'), { page: 9, pageSize: 10 });
    expect(tx.billingDispute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 80, take: 10 }),
    );
    expect(result).toEqual({
      items: [],
      total: 37,
      page: 9,
      pageSize: 10,
      contestedPaise: 250_000,
      openCount: 3,
      openPaise: 90_000,
      pendingApprovalCount: 1,
      creditedPaise: 0,
      debitedPaise: 0,
      upheldPaise: 0,
    });
  });

  it('maps a row with no note and shows what is still outstanding', async () => {
    const { service, tx } = setup();
    tx.billingDispute.findMany.mockResolvedValue([row()]);
    const { items } = await service.list(as('BOSS'), query);
    expect(items[0]).toMatchObject({
      number: 'INV-0042',
      clientId: 'client-1',
      clientName: 'Acme',
      outstandingPaise: 65_000,
      createdAt: '2026-10-10T04:00:00.000Z',
      proposedAt: null,
      decidedAt: null,
      noteNumber: null,
      noteKind: null,
      noteSubtotalPaise: null,
      noteTotalPaise: null,
    });
    expect(items[0]).not.toHaveProperty('invoice');
    expect(items[0]).not.toHaveProperty('note');
  });

  it('owes nothing on a void invoice and maps the note of a credit', async () => {
    const { service, tx } = setup();
    tx.billingDispute.findMany.mockResolvedValue([
      row({
        status: 'RESOLVED',
        proposedAt: PROPOSED_AT,
        decidedAt: PROPOSED_AT,
        note: {
          number: 'CN-0007',
          kind: 'CREDIT',
          subtotalPaise: 20_000,
          totalPaise: 23_600,
        },
        invoice: {
          number: 'INV-0042',
          clientId: 'client-1',
          clientName: 'Acme',
          status: 'VOID',
          totalPaise: 118_000,
          settledPaise: 0,
        },
      }),
    ]);
    const { items } = await service.list(as('BOSS'), query);
    expect(items[0]).toMatchObject({
      outstandingPaise: 0,
      proposedAt: '2026-10-12T05:00:00.000Z',
      decidedAt: '2026-10-12T05:00:00.000Z',
      noteNumber: 'CN-0007',
      noteKind: 'CREDIT',
      noteSubtotalPaise: 20_000,
      noteTotalPaise: 23_600,
    });
  });
});

describe('BillingDisputesService.get', () => {
  it('is 404 outside the caller scope, and the where carries the id and the invoice scope', async () => {
    const { service, prisma } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.get(caller, DISPUTE)).rejects.toThrow(
      new NotFoundException('This dispute was not found.'),
    );
    expect(prisma.billingDispute.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: DISPUTE }, { invoice: invoiceScope(caller) }],
    });
  });

  it('returns the trail and the files oldest first with ISO dates', async () => {
    const { service, prisma } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      row({
        changes: [
          {
            id: 'c1',
            fromStatus: null,
            toStatus: 'OPEN',
            note: 'x',
            createdAt: new Date('2026-10-10T04:00:00.000Z'),
            changedBy: { id: ME, name: 'Deepa' },
          },
          {
            id: 'c2',
            fromStatus: 'OPEN',
            toStatus: 'PENDING_APPROVAL',
            note: 'y',
            createdAt: new Date('2026-10-11T04:00:00.000Z'),
            changedBy: { id: ME, name: 'Deepa' },
          },
        ],
        attachments: [
          {
            id: 'att1',
            fileName: 'a.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 10,
            createdAt: new Date('2026-10-10T05:00:00.000Z'),
            uploadedBy: { id: ME, name: 'Deepa' },
          },
        ],
      }),
    );
    const detail = await service.get(as('BOSS'), DISPUTE);
    const select = prisma.billingDispute.findFirst.mock.calls[0]?.[0].select;
    expect(select.changes.orderBy).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(select.attachments.orderBy).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(detail.trail.map((c) => c.createdAt)).toEqual([
      '2026-10-10T04:00:00.000Z',
      '2026-10-11T04:00:00.000Z',
    ]);
    expect(detail.attachments).toEqual([
      {
        id: 'att1',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        createdAt: '2026-10-10T05:00:00.000Z',
        uploadedBy: { id: ME, name: 'Deepa' },
      },
    ]);
    expect(detail).not.toHaveProperty('changes');
    expect(detail).toMatchObject({
      number: 'INV-0042',
      outstandingPaise: 65_000,
    });
  });
});

describe('BillingDisputesService.record', () => {
  const dto = {
    invoiceId: INVOICE,
    kind: 'DISPUTE' as const,
    reason: 'RATE' as const,
    amountPaise: 1_000,
    description: 'Client deducted the fee.',
  };
  const issued = {
    number: 'INV-0042',
    status: 'ISSUED',
    subtotalPaise: 100_000,
  };

  it('is 404 when the invoice is outside the scope and writes nothing', async () => {
    const { service, prisma } = setup();
    prisma.invoice.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.record(caller, dto)).rejects.toThrow(
      new NotFoundException('This invoice was not found.'),
    );
    expect(prisma.invoice.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: INVOICE }, invoiceScope(caller)],
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 409 on a void invoice', async () => {
    const { service, prisma, tx } = setup();
    prisma.invoice.findFirst.mockResolvedValue({ ...issued, status: 'VOID' });
    await expect(service.record(as('BOSS'), dto)).rejects.toThrow(
      new ConflictException('INV-0042 is void.'),
    );
    expect(tx.billingDispute.create).not.toHaveBeenCalled();
  });

  it('accepts the whole subtotal and refuses one paisa more', async () => {
    const { service, prisma, tx } = setup();
    prisma.invoice.findFirst.mockResolvedValue(issued);
    tx.billingDispute.create.mockResolvedValue(row());
    await service.record(as('BOSS'), { ...dto, amountPaise: 100_000 });
    expect(tx.billingDispute.create).toHaveBeenCalledTimes(1);

    tx.billingDispute.create.mockClear();
    const over = service.record(as('BOSS'), { ...dto, amountPaise: 100_001 });
    await expect(over).rejects.toBeInstanceOf(BadRequestException);
    await expect(over).rejects.toThrow(formatRupees(100_000));
    await expect(over).rejects.toThrow('INV-0042');
    expect(tx.billingDispute.create).not.toHaveBeenCalled();
  });

  it('locks the invoice, then writes the dispute and its opening trail row for the caller', async () => {
    const { service, prisma, tx } = setup();
    prisma.invoice.findFirst.mockResolvedValue(issued);
    tx.billingDispute.create.mockResolvedValue(row());
    const result = await service.record(as('MANAGER'), dto);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.billingDispute.create.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.billingDispute.create.mock.calls[0]?.[0].data).toEqual({
      invoiceId: INVOICE,
      kind: 'DISPUTE',
      reason: 'RATE',
      amountPaise: 1_000,
      description: 'Client deducted the fee.',
      raisedById: ME,
      changes: {
        create: {
          fromStatus: null,
          toStatus: 'OPEN',
          note: 'Client deducted the fee.',
          changedById: ME,
        },
      },
    });
    expect(result.outstandingPaise).toBe(65_000);
  });

  it('is 409 when the invoice is voided between the read and the row lock', async () => {
    const { service, prisma, tx } = setup();
    prisma.invoice.findFirst.mockResolvedValue(issued);
    tx.invoice.findFirst.mockResolvedValue(null); // no longer ISSUED once locked
    await expect(service.record(as('BOSS'), dto)).rejects.toThrow(
      new ConflictException('INV-0042 is void.'),
    );
    expect(tx.invoice.findFirst).toHaveBeenCalledWith({
      where: { id: INVOICE, status: 'ISSUED' },
      select: { id: true },
    });
    expect(tx.billingDispute.create).not.toHaveBeenCalled();
  });
});

describe('BillingDisputesService.propose', () => {
  const found = (over: Record<string, unknown> = {}) =>
    visibleRow({ amountPaise: 50_000, ...over });

  it('is 404 outside the scope', async () => {
    const { service, prisma } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(null);
    await expect(
      service.propose(as('MANAGER'), DISPUTE, {
        outcome: 'NO_CHANGE',
        note: 'x',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses an amount on NO_CHANGE', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(found());
    await expect(
      service.propose(as('MANAGER'), DISPUTE, {
        outcome: 'NO_CHANGE',
        amountPaise: 100,
        note: 'x',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'No change to the invoice takes no amount; leave it out.',
      ),
    );
    expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
  });

  it.each(['CREDIT', 'DEBIT'] as const)(
    'needs an amount for %s',
    async (outcome) => {
      const { service, prisma, tx } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(found());
      await expect(
        service.propose(as('MANAGER'), DISPUTE, { outcome, note: 'x' }),
      ).rejects.toThrow(
        new BadRequestException('Enter the amount before tax.'),
      );
      expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['CREDIT', 'credit'],
    ['DEBIT', 'debit'],
  ] as const)(
    'refuses a %s above the disputed amount, naming it',
    async (outcome, label) => {
      const { service, prisma, tx } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(found());
      const call = service.propose(as('MANAGER'), DISPUTE, {
        outcome,
        amountPaise: 50_001,
        note: 'x',
      });
      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toThrow(
        `A ${label} can not be more than the ${formatRupees(50_000)} before tax that is disputed.`,
      );
      expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
    },
  );

  it('accepts exactly the disputed amount and moves to PENDING_APPROVAL', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(found());
    await service.propose(as('MANAGER'), DISPUTE, {
      outcome: 'CREDIT',
      amountPaise: 50_000,
      note: 'agreed',
    });
    const call = tx.billingDispute.updateMany.mock.calls[0]?.[0];
    expect(call.where).toEqual({ id: DISPUTE, status: 'OPEN' });
    expect(call.data).toMatchObject({
      status: 'PENDING_APPROVAL',
      proposedOutcome: 'CREDIT',
      proposedAmountPaise: 50_000,
      proposedNote: 'agreed',
      proposedById: ME,
      decisionNote: null,
    });
    expect(call.data.proposedAt).toBeInstanceOf(Date);
  });

  it('is 409 for a credit or debit on a void invoice, but NO_CHANGE is allowed', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      found({ invoice: { number: 'INV-0042', status: 'VOID' } }),
    );
    await expect(
      service.propose(as('MANAGER'), DISPUTE, {
        outcome: 'CREDIT',
        amountPaise: 100,
        note: 'x',
      }),
    ).rejects.toThrow(
      new ConflictException(
        'INV-0042 is void; a credit or debit can not be raised on it.',
      ),
    );
    expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();

    await service.propose(as('MANAGER'), DISPUTE, {
      outcome: 'NO_CHANGE',
      note: 'x',
    });
    expect(tx.billingDispute.updateMany).toHaveBeenCalledTimes(1);
  });

  it('is 409 when the invoice is voided between the read and the row lock', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(found());
    tx.invoice.findFirst.mockResolvedValue(null);
    await expect(
      service.propose(as('MANAGER'), DISPUTE, {
        outcome: 'DEBIT',
        amountPaise: 100,
        note: 'x',
      }),
    ).rejects.toThrow(
      new ConflictException(
        'INV-0042 is void; a credit or debit can not be raised on it.',
      ),
    );
    expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
  });

  it('is 409 on a lost race and writes no trail row or notice', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(found());
    tx.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.propose(as('MANAGER'), DISPUTE, {
        outcome: 'NO_CHANGE',
        note: 'x',
      }),
    ).rejects.toThrow(
      new ConflictException(
        'Only an open dispute can have a resolution proposed.',
      ),
    );
    expect(tx.billingDisputeChange.create).not.toHaveBeenCalled();
    expect(tx.billingDispute.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('stores no amount for NO_CHANGE, logs the step and tells the Owners and the client Manager but not the caller', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(found());
    tx.user.findMany.mockResolvedValue([
      { id: ME },
      { id: OTHER },
      { id: CLIENT_MANAGER },
    ]);
    await service.propose(as('MANAGER'), DISPUTE, {
      outcome: 'NO_CHANGE',
      note: 'agreed',
    });
    expect(
      tx.billingDispute.updateMany.mock.calls[0]?.[0].data.proposedAmountPaise,
    ).toBeNull();
    expect(tx.billingDisputeChange.create).toHaveBeenCalledWith({
      data: {
        disputeId: DISPUTE,
        fromStatus: 'OPEN',
        toStatus: 'PENDING_APPROVAL',
        note: 'agreed',
        changedById: ME,
      },
    });
    expect(tx.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        archivedAt: null,
        OR: [{ role: 'BOSS' }, { id: CLIENT_MANAGER }],
      },
      select: { id: true },
    });
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      {
        userId: OTHER,
        kind: 'DISPUTE_ASKED',
        clientId: 'client-1',
        message:
          'Deepa proposed a resolution of the dispute on invoice INV-0042 of Acme.',
      },
      {
        userId: CLIENT_MANAGER,
        kind: 'DISPUTE_ASKED',
        clientId: 'client-1',
        message:
          'Deepa proposed a resolution of the dispute on invoice INV-0042 of Acme.',
      },
    ]);
  });
});

describe('BillingDisputesService.approve', () => {
  const pending = (over: Record<string, unknown> = {}) =>
    visibleRow({
      status: 'PENDING_APPROVAL',
      proposedById: OTHER,
      proposedAt: PROPOSED_AT,
      proposedOutcome: 'CREDIT',
      proposedAmountPaise: 20_000,
      proposedNote: 'agreed',
      ...over,
    });
  const updated = (over: Record<string, unknown> = {}) =>
    row({ proposedBy: { id: OTHER, name: 'Asha' }, ...over });

  it('is 404 outside the scope', async () => {
    const { service, prisma } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(null);
    await expect(
      service.approve(as('BOSS'), DISPUTE, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each<Role>(['MANAGER', 'ACCOUNTS'])(
    'blocks a %s from deciding their own proposal',
    async (role) => {
      const { service, prisma, tx } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(
        pending({ proposedById: ME }),
      );
      await expect(service.approve(as(role), DISPUTE, {})).rejects.toThrow(
        new ForbiddenException('You can not decide a resolution you proposed.'),
      );
      expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
    },
  );

  it('lets the Owner decide a resolution the Owner proposed (D-378, as D-204)', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedById: ME, proposedOutcome: 'NO_CHANGE' }),
    );
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(updated());
    await expect(
      service.approve(as('BOSS'), DISPUTE, {}),
    ).resolves.toBeDefined();
    expect(tx.billingDispute.updateMany).toHaveBeenCalledTimes(1);
  });

  it('upholds NO_CHANGE without raising a note and tells the proposer', async () => {
    const { service, prisma, tx, notes } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedOutcome: 'NO_CHANGE', proposedAmountPaise: null }),
    );
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(updated());
    await service.approve(as('BOSS'), DISPUTE, { note: 'ok' });
    expect(notes.raiseIn).not.toHaveBeenCalled();
    const call = tx.billingDispute.updateMany.mock.calls[0]?.[0];
    expect(call.where).toEqual({
      id: DISPUTE,
      status: 'PENDING_APPROVAL',
      proposedAt: PROPOSED_AT,
    });
    expect(call.data).toMatchObject({
      status: 'UPHELD',
      noteId: null,
      decisionNote: 'ok',
      decidedById: ME,
    });
    expect(call.data.decidedAt).toBeInstanceOf(Date);
    expect(tx.billingDisputeChange.create).toHaveBeenCalledWith({
      data: {
        disputeId: DISPUTE,
        fromStatus: 'PENDING_APPROVAL',
        toStatus: 'UPHELD',
        note: 'ok',
        changedById: ME,
      },
    });
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      {
        userId: OTHER,
        kind: 'DISPUTE_DECIDED',
        clientId: 'client-1',
        message:
          'Deepa approved the resolution of the dispute on invoice INV-0042 of Acme.',
      },
    ]);
  });

  it.each(['CREDIT', 'DEBIT'] as const)(
    'raises the %s note in the same transaction, then links it',
    async (outcome) => {
      const { service, prisma, tx, notes } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(
        pending({ proposedOutcome: outcome }),
      );
      tx.billingDispute.findUniqueOrThrow.mockResolvedValue(updated());
      const caller = as('BOSS');
      await service.approve(caller, DISPUTE, {});
      expect(notes.raiseIn).toHaveBeenCalledWith(
        tx,
        caller,
        {
          invoiceId: INVOICE,
          kind: outcome,
          reason: 'CORRECTION',
          amountPaise: 20_000,
          description: 'agreed',
        },
        { withinOwed: true },
      );
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        notes.raiseIn.mock.invocationCallOrder[0] ?? 0,
      );
      expect(
        tx.billingDispute.updateMany.mock.calls[0]?.[0].data,
      ).toMatchObject({ status: 'RESOLVED', noteId: 'note-1' });
    },
  );

  it('stores a null decision note when none is given', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(pending());
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(updated());
    await service.approve(as('BOSS'), DISPUTE, {});
    expect(
      tx.billingDispute.updateMany.mock.calls[0]?.[0].data.decisionNote,
    ).toBeNull();
  });

  it('rolls back with 409 when the proposal changed after it was read', async () => {
    const { service, prisma, tx, notes } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(pending());
    tx.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve(as('BOSS'), DISPUTE, {})).rejects.toThrow(
      new ConflictException('This dispute is not waiting for approval.'),
    );
    expect(notes.raiseIn).toHaveBeenCalledTimes(1); // inside the transaction that rejects
    expect(tx.billingDisputeChange.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it.each(['OPEN', 'RESOLVED', 'UPHELD', 'WITHDRAWN'] as const)(
    'is 409 for a %s dispute, before any note is raised',
    async (status) => {
      const { service, prisma, tx, notes } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(
        pending({ status, proposedById: null, proposedOutcome: null }),
      );
      await expect(service.approve(as('BOSS'), DISPUTE, {})).rejects.toThrow(
        new ConflictException('This dispute is not waiting for approval.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(notes.raiseIn).not.toHaveBeenCalled();
      expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no outcome', { proposedOutcome: null }],
    ['no amount', { proposedAmountPaise: null }],
    ['no note', { proposedNote: null }],
  ])(
    'answers 409 with a sentence when a pending proposal has %s',
    async (_name, over) => {
      const { service, prisma, notes } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(pending(over));
      const call = service.approve(as('BOSS'), DISPUTE, {});
      await expect(call).rejects.toThrow(
        'This dispute has no complete resolution proposal to approve.',
      );
      await expect(call).rejects.toBeInstanceOf(ConflictException);
      expect(notes.raiseIn).not.toHaveBeenCalled();
    },
  );
});

describe('BillingDisputesService.decline', () => {
  const pending = (over: Record<string, unknown> = {}) =>
    visibleRow({
      status: 'PENDING_APPROVAL',
      proposedById: OTHER,
      proposedAt: PROPOSED_AT,
      proposedOutcome: 'CREDIT',
      ...over,
    });

  it('returns the dispute to OPEN with the reason, logs it and tells the proposer', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(pending());
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(
      row({ proposedBy: { id: OTHER, name: 'Asha' } }),
    );
    await service.decline(as('MANAGER'), DISPUTE, { note: 'too high' });
    expect(tx.billingDispute.updateMany).toHaveBeenCalledWith({
      where: {
        id: DISPUTE,
        status: 'PENDING_APPROVAL',
        proposedAt: PROPOSED_AT,
      },
      data: { status: 'OPEN', decisionNote: 'too high' },
    });
    expect(tx.billingDisputeChange.create).toHaveBeenCalledWith({
      data: {
        disputeId: DISPUTE,
        fromStatus: 'PENDING_APPROVAL',
        toStatus: 'OPEN',
        note: 'too high',
        changedById: ME,
      },
    });
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      expect.objectContaining({
        userId: OTHER,
        kind: 'DISPUTE_DECIDED',
        clientId: 'client-1',
        message: expect.stringContaining('declined the resolution'),
      }),
    ]);
  });

  it('blocks a non-Owner proposer but lets the Owner decline their own', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedById: ME }),
    );
    await expect(
      service.decline(as('MANAGER'), DISPUTE, { note: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();

    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(
      row({ proposedBy: { id: ME, name: 'Deepa' } }),
    );
    await service.decline(as('BOSS'), DISPUTE, { note: 'x' });
    expect(tx.billingDispute.updateMany).toHaveBeenCalledTimes(1);
    expect(createNotifications).not.toHaveBeenCalled(); // never tells the caller
  });

  it('is 409 on a lost race and writes no trail row', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(pending());
    tx.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.decline(as('BOSS'), DISPUTE, { note: 'x' }),
    ).rejects.toThrow(
      new ConflictException('This dispute is not waiting for approval.'),
    );
    expect(tx.billingDisputeChange.create).not.toHaveBeenCalled();
  });

  it('is 404 outside the scope', async () => {
    const { service, prisma } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(null);
    await expect(
      service.decline(as('MANAGER'), DISPUTE, { note: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('BillingDisputesService.withdraw', () => {
  it('is 403 for anyone but the recorder or the Owner, even on a decided dispute', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ raisedById: OTHER, status: 'RESOLVED' }),
    );
    await expect(
      service.withdraw(as('MANAGER'), DISPUTE, { note: 'x' }),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the person who recorded a dispute, or the Owner, can withdraw it.',
      ),
    );
    expect(tx.billingDispute.updateMany).not.toHaveBeenCalled();
  });

  it.each(['RESOLVED', 'UPHELD', 'WITHDRAWN'] as const)(
    'is 409 on a %s dispute, before a transaction opens',
    async (status) => {
      const { service, prisma } = setup();
      prisma.billingDispute.findFirst.mockResolvedValue(visibleRow({ status }));
      await expect(
        service.withdraw(as('MANAGER'), DISPUTE, { note: 'x' }),
      ).rejects.toThrow(
        new ConflictException('This dispute is already decided.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('withdraws an OPEN dispute for its recorder and tells nobody', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    await service.withdraw(as('MANAGER'), DISPUTE, { note: 'client agreed' });
    expect(tx.billingDispute.updateMany).toHaveBeenCalledWith({
      where: { id: DISPUTE, status: 'OPEN', proposedAt: null },
      data: { status: 'WITHDRAWN', decisionNote: 'client agreed' },
    });
    expect(tx.billingDisputeChange.create).toHaveBeenCalledWith({
      data: {
        disputeId: DISPUTE,
        fromStatus: 'OPEN',
        toStatus: 'WITHDRAWN',
        note: 'client agreed',
        changedById: ME,
      },
    });
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('lets the Owner withdraw another person’s dispute and tells a waiting proposer', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      visibleRow({
        raisedById: OTHER,
        status: 'PENDING_APPROVAL',
        proposedAt: PROPOSED_AT,
      }),
    );
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(
      row({ proposedBy: { id: 'u-9', name: 'Asha' } }),
    );
    await service.withdraw(as('BOSS'), DISPUTE, { note: 'x' });
    expect(tx.billingDispute.updateMany.mock.calls[0]?.[0].where).toEqual({
      id: DISPUTE,
      status: 'PENDING_APPROVAL',
      proposedAt: PROPOSED_AT,
    });
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      {
        userId: 'u-9',
        kind: 'DISPUTE_DECIDED',
        clientId: 'client-1',
        message:
          'Deepa withdrew the dispute, with your resolution waiting, on invoice INV-0042 of Acme.',
      },
    ]);
  });

  it('does not tell the caller when they proposed the waiting resolution', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ status: 'PENDING_APPROVAL', proposedAt: PROPOSED_AT }),
    );
    tx.billingDispute.findUniqueOrThrow.mockResolvedValue(
      row({ proposedBy: { id: ME, name: 'Deepa' } }),
    );
    await service.withdraw(as('MANAGER'), DISPUTE, { note: 'x' });
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('is 409 on a lost race and writes no trail row', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ status: 'PENDING_APPROVAL', proposedAt: PROPOSED_AT }),
    );
    tx.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.withdraw(as('MANAGER'), DISPUTE, { note: 'x' }),
    ).rejects.toThrow(
      new ConflictException('This dispute is already decided.'),
    );
    expect(tx.billingDisputeChange.create).not.toHaveBeenCalled();
  });
});

describe('BillingDisputesService.attach', () => {
  const stored = {
    id: 'att1',
    fileName: 'deduction.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2_000_000,
    createdAt: new Date('2026-10-10T05:00:00.000Z'),
    uploadedBy: { id: ME, name: 'Deepa' },
  };

  it('is 404 outside the scope before touching storage', async () => {
    const { service, prisma, storage } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(null);
    await expect(
      service.attach(as('MANAGER'), DISPUTE, pdf()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it.each([
    ['no file', undefined, 'Choose a file to upload.'],
    ['an empty file', pdf({ size: 0 }), 'The file is empty.'],
    [
      'a file one byte over the limit',
      pdf({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      DOCUMENT_TOO_LARGE,
    ],
    [
      'an executable',
      pdf({ originalname: 'run.exe' }),
      'The file must be a PDF, JPG or PNG.',
    ],
    [
      'a pdf whose bytes are not a pdf',
      pdf({ buffer: Buffer.from('not a pdf') }),
      'The file must be a PDF, JPG or PNG.',
    ],
  ])('refuses %s before writing anything', async (_name, file, message) => {
    const { service, prisma, storage } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    await expect(service.attach(as('MANAGER'), DISPUTE, file)).rejects.toThrow(
      new BadRequestException(message),
    );
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly the maximum size', async () => {
    const { service, prisma, tx } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    tx.billingDisputeAttachment.create.mockResolvedValue(stored);
    await service.attach(
      as('MANAGER'),
      DISPUTE,
      pdf({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
    );
    expect(tx.billingDisputeAttachment.create).toHaveBeenCalledTimes(1);
  });

  it('stores the file, checks the limit under the lock and records who uploaded it', async () => {
    const { service, prisma, tx, storage, limits } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    tx.billingDisputeAttachment.create.mockResolvedValue(stored);
    const caller = as('MANAGER');
    const result = await service.attach(
      caller,
      DISPUTE,
      pdf({ originalname: 'C:\\docs\\deduction.pdf' }),
    );
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith('key-1.pdf', expect.any(Buffer));
    expect(storage.write.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.$transaction.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.billingDispute.findFirst).toHaveBeenCalledWith({
      where: { id: DISPUTE, status: { in: ['OPEN', 'PENDING_APPROVAL'] } },
      select: { id: true },
    });
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      AGENCY,
      'STORAGE_BYTES',
      2_000_000,
    );
    expect(tx.billingDisputeAttachment.create.mock.calls[0]?.[0].data).toEqual({
      disputeId: DISPUTE,
      key: 'key-1.pdf',
      fileName: 'deduction.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2_000_000,
      uploadedById: ME,
    });
    expect(result.createdAt).toBe('2026-10-10T05:00:00.000Z');
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('refuses a decided dispute and removes the file it wrote', async () => {
    const { service, prisma, tx, storage } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    tx.billingDispute.findFirst.mockResolvedValue(null);
    await expect(service.attach(as('MANAGER'), DISPUTE, pdf())).rejects.toThrow(
      new ConflictException('This dispute is decided; it takes no more files.'),
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
    expect(tx.billingDisputeAttachment.create).not.toHaveBeenCalled();
  });

  it('refuses a file past the cap, but takes the last one that fits', async () => {
    const { service, prisma, tx, storage } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    tx.billingDisputeAttachment.count.mockResolvedValue(
      BILLING_DISPUTE_ATTACHMENT_MAX,
    );
    await expect(service.attach(as('MANAGER'), DISPUTE, pdf())).rejects.toThrow(
      new ConflictException(
        `A dispute holds at most ${BILLING_DISPUTE_ATTACHMENT_MAX} files.`,
      ),
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
    expect(tx.billingDisputeAttachment.count).toHaveBeenCalledWith({
      where: { disputeId: DISPUTE },
    });

    storage.remove.mockClear();
    tx.billingDisputeAttachment.count.mockResolvedValue(
      BILLING_DISPUTE_ATTACHMENT_MAX - 1,
    );
    tx.billingDisputeAttachment.create.mockResolvedValue(stored);
    await service.attach(as('MANAGER'), DISPUTE, pdf());
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes the file and rethrows when the storage limit refuses it', async () => {
    const { service, prisma, tx, storage, limits } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    const refused = new Error('storage full');
    limits.assertWithin.mockRejectedValue(refused);
    await expect(service.attach(as('MANAGER'), DISPUTE, pdf())).rejects.toBe(
      refused,
    );
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
    expect(tx.billingDisputeAttachment.create).not.toHaveBeenCalled();
  });

  it('rethrows the original error when the cleanup itself fails', async () => {
    const { service, prisma, storage, limits } = setup();
    prisma.billingDispute.findFirst.mockResolvedValue(visibleRow());
    const refused = new Error('storage full');
    limits.assertWithin.mockRejectedValue(refused);
    storage.remove.mockRejectedValue(new Error('disk busy'));
    await expect(service.attach(as('MANAGER'), DISPUTE, pdf())).rejects.toBe(
      refused,
    );
  });
});

describe('BillingDisputesService.attachment', () => {
  it('is 404 outside the scope and never reads storage', async () => {
    const { service, prisma, storage } = setup();
    prisma.billingDisputeAttachment.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.attachment(caller, DISPUTE, 'att1')).rejects.toThrow(
      new NotFoundException('This file was not found.'),
    );
    expect(
      prisma.billingDisputeAttachment.findFirst.mock.calls[0]?.[0].where,
    ).toEqual({
      id: 'att1',
      dispute: { AND: [{ id: DISPUTE }, { invoice: invoiceScope(caller) }] },
    });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('is 404 and logs when the blob is gone', async () => {
    const { service, prisma, storage } = setup();
    prisma.billingDisputeAttachment.findFirst.mockResolvedValue({
      id: 'att1',
      key: 'k',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    const error = vi
      .spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    await expect(
      service.attachment(as('BOSS'), DISPUTE, 'att1'),
    ).rejects.toThrow(new NotFoundException('This file was not found.'));
    expect(error).toHaveBeenCalledWith('Dispute file missing for att1.');
  });

  it('streams with the size storage reports', async () => {
    const { service, prisma, storage } = setup();
    prisma.billingDisputeAttachment.findFirst.mockResolvedValue({
      id: 'att1',
      key: 'k',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 9,
    });
    const stream = {};
    storage.read.mockResolvedValue({ stream, size: 1234 });
    await expect(
      service.attachment(as('BOSS'), DISPUTE, 'att1'),
    ).resolves.toEqual({
      stream,
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1234,
    });
    expect(storage.read).toHaveBeenCalledWith('k');
  });
});
