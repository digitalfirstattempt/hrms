import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { BILLING_DISPUTE_ATTACHMENT_MAX } from '@fa/shared';
import type { UploadedDocument } from '../employees/document-file.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { InvoiceNotesService } from '../invoice-notes/invoice-notes.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { BillingDisputesService } from './billing-disputes.service.js';
import type { CreateBillingDisputeDto } from './dto/create-billing-dispute.dto.js';
import type { ProposeBillingDisputeDto } from './dto/decide-billing-dispute.dto.js';
import type { ListBillingDisputesQuery } from './dto/list-billing-disputes.query.js';

vi.mock('./dispute-totals.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./dispute-totals.js')>()),
  disputeTotals: vi.fn().mockResolvedValue({
    contestedPaise: 1,
    openCount: 2,
    openPaise: 3,
    pendingApprovalCount: 4,
    creditedPaise: 5,
    debitedPaise: 6,
    upheldPaise: 7,
  }),
}));

const caller = (role: 'ACCOUNTS' | 'BOSS' | 'MANAGER', id = 'me') => ({
  id,
  role,
  name: 'Deepa',
  agencyId: '00000000-0000-4000-8000-000000000001',
});
const ACCOUNTS = caller('ACCOUNTS');
const OWNER = caller('BOSS');
const MANAGER = caller('MANAGER', 'mgr1');
const DISPUTE = '11111111-1111-4111-8111-111111111111';
const INVOICE = '33333333-3333-4333-8333-333333333333';
const PAGE = { page: 1, pageSize: 10 };

const visibleRow = (over: Record<string, unknown> = {}) => ({
  id: DISPUTE,
  invoiceId: INVOICE,
  status: 'OPEN',
  amountPaise: 5_000,
  raisedById: 'me',
  proposedById: null,
  proposedAt: null,
  proposedOutcome: null,
  proposedAmountPaise: null,
  proposedNote: null,
  invoice: { number: 'FA/26-27/0001', status: 'ISSUED' },
  ...over,
});

const fullRow = (over: Record<string, unknown> = {}) => ({
  id: DISPUTE,
  invoiceId: INVOICE,
  kind: 'RATE',
  reason: 'RATE',
  amountPaise: 5_000,
  description: 'Rate disagreed',
  status: 'OPEN',
  createdAt: new Date('2026-10-01T05:00:00Z'),
  raisedBy: { id: 'me', name: 'Deepa' },
  proposedOutcome: null,
  proposedAmountPaise: null,
  proposedNote: null,
  proposedBy: { id: 'prop', name: 'Prop' },
  proposedAt: new Date('2026-10-02T05:00:00Z'),
  decisionNote: null,
  decidedBy: null,
  decidedAt: null,
  noteId: null,
  note: null,
  invoice: {
    number: 'FA/26-27/0001',
    clientId: 'c',
    clientName: 'Deepa Textiles',
    status: 'ISSUED',
    totalPaise: 118_000,
    settledPaise: 18_000,
  },
  ...over,
});

const pdf = (over: Partial<UploadedDocument> = {}): UploadedDocument =>
  ({
    originalname: 'statement.pdf',
    buffer: Buffer.from('%PDF-1.4 hello'),
    size: 14,
    mimetype: 'application/pdf',
    ...over,
  }) as UploadedDocument;

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    invoice: {
      findFirst: vi.fn().mockResolvedValue({
        number: 'FA/26-27/0001',
        status: 'ISSUED',
        subtotalPaise: 100_000,
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        number: 'FA/26-27/0001',
        clientName: 'Deepa Textiles',
        client: { managerId: 'mgr1' },
      }),
    },
    billingDispute: {
      findFirst: vi.fn().mockResolvedValue(visibleRow()),
      findMany: vi.fn().mockResolvedValue([fullRow()]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(fullRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(fullRow()),
    },
    billingDisputeChange: { create: vi.fn().mockResolvedValue({}) },
    billingDisputeAttachment: {
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({
        id: 'a1',
        fileName: 'statement.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 14,
        createdAt: new Date('2026-10-03T05:00:00Z'),
        uploadedBy: { id: 'me', name: 'Deepa' },
      }),
    },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'me' }, { id: 'owner' }, { id: 'mgr1' }]),
    },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof db) => Promise<unknown>)(db)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const notes = { raiseIn: vi.fn().mockResolvedValue('note-1') };
  const storage = {
    newKey: vi.fn().mockReturnValue('key-1'),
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
  return { service, db, notes, storage, limits };
}

const propose = (
  over: Partial<ProposeBillingDisputeDto>,
): ProposeBillingDisputeDto =>
  ({ outcome: 'CREDIT', amountPaise: 1_000, note: 'Agreed', ...over }) as ProposeBillingDisputeDto;

describe('BillingDisputesService reads', () => {
  it('lists with totals and filters', async () => {
    const { service } = setup();
    const out = await service.list(ACCOUNTS, {
      ...PAGE,
      status: 'OPEN',
      kind: 'DISPUTE',
    } as ListBillingDisputesQuery);
    expect(out).toMatchObject({
      total: 1,
      contestedPaise: 1,
      openCount: 2,
      upheldPaise: 7,
    });
    expect(out.items[0]).toMatchObject({
      number: 'FA/26-27/0001',
      outstandingPaise: 100_000,
      noteNumber: null,
      noteKind: null,
      noteSubtotalPaise: null,
      noteTotalPaise: null,
      decidedAt: null,
    });
  });

  it('lists without status or kind and shows a raised note', async () => {
    const { service, db } = setup();
    db.billingDispute.findMany.mockResolvedValue([
      fullRow({
        note: {
          number: 'CN/26-27/0001',
          kind: 'CREDIT',
          subtotalPaise: 10,
          totalPaise: 12,
        },
        decidedAt: new Date('2026-10-04T05:00:00Z'),
      }),
    ]);
    const out = await service.list(ACCOUNTS, PAGE as ListBillingDisputesQuery);
    expect(out.items[0]).toMatchObject({
      noteNumber: 'CN/26-27/0001',
      noteTotalPaise: 12,
      decidedAt: '2026-10-04T05:00:00.000Z',
    });
  });

  it('gets one with its trail and files, and 404s outside the scope', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValueOnce({
      ...fullRow(),
      changes: [
        {
          id: 'c',
          fromStatus: null,
          toStatus: 'OPEN',
          note: 'x',
          createdAt: new Date('2026-10-01T05:00:00Z'),
          changedBy: { id: 'me', name: 'Deepa' },
        },
      ],
      attachments: [
        {
          id: 'a',
          fileName: 'f.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1,
          createdAt: new Date('2026-10-02T05:00:00Z'),
          uploadedBy: { id: 'me', name: 'Deepa' },
        },
      ],
    });
    const out = await service.get(ACCOUNTS, DISPUTE);
    expect(out.trail[0]?.createdAt).toBe('2026-10-01T05:00:00.000Z');
    expect(out.attachments[0]?.createdAt).toBe('2026-10-02T05:00:00.000Z');
    db.billingDispute.findFirst.mockResolvedValueOnce(null);
    await expect(service.get(ACCOUNTS, DISPUTE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('BillingDisputesService.record', () => {
  const dto = (over: Partial<CreateBillingDisputeDto> = {}) =>
    ({
      invoiceId: INVOICE,
      kind: 'RATE',
      reason: 'RATE',
      amountPaise: 5_000,
      description: 'Rate disagreed',
      ...over,
    }) as unknown as CreateBillingDisputeDto;

  it('404s an invoice outside the scope', async () => {
    const { service, db } = setup();
    db.invoice.findFirst.mockResolvedValue(null);
    await expect(service.record(ACCOUNTS, dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('409s a void invoice', async () => {
    const { service, db } = setup();
    db.invoice.findFirst.mockResolvedValue({
      number: 'N',
      status: 'VOID',
      subtotalPaise: 1,
    });
    await expect(service.record(ACCOUNTS, dto())).rejects.toThrow('is void.');
  });

  it('refuses more than the invoice billed before tax', async () => {
    const { service } = setup();
    await expect(
      service.record(ACCOUNTS, dto({ amountPaise: 100_001 })),
    ).rejects.toThrow('before tax');
  });

  it('records the dispute with its first log row', async () => {
    const { service, db } = setup();
    const out = await service.record(ACCOUNTS, dto());
    expect(out.id).toBe(DISPUTE);
    expect(db.billingDispute.create.mock.calls[0]?.[0].data.changes.create).toMatchObject(
      { fromStatus: null, toStatus: 'OPEN' },
    );
  });
});

describe('BillingDisputesService.propose', () => {
  it('404s a dispute outside the scope', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(null);
    await expect(
      service.propose(ACCOUNTS, DISPUTE, propose({})),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('takes no amount for no change, and needs one otherwise', async () => {
    const { service } = setup();
    await expect(
      service.propose(
        ACCOUNTS,
        DISPUTE,
        propose({ outcome: 'NO_CHANGE', amountPaise: 1 }),
      ),
    ).rejects.toThrow('takes no amount');
    await expect(
      service.propose(ACCOUNTS, DISPUTE, propose({ amountPaise: undefined })),
    ).rejects.toThrow('Enter the amount before tax.');
  });

  it('caps a credit or debit at the disputed amount', async () => {
    const { service } = setup();
    await expect(
      service.propose(ACCOUNTS, DISPUTE, propose({ amountPaise: 5_001 })),
    ).rejects.toThrow('A credit can not be more');
    await expect(
      service.propose(
        ACCOUNTS,
        DISPUTE,
        propose({ outcome: 'DEBIT', amountPaise: 5_001 }),
      ),
    ).rejects.toThrow('A debit can not be more');
  });

  it('refuses a credit on a void invoice but allows no change', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ invoice: { number: 'N', status: 'VOID' } }),
    );
    await expect(
      service.propose(ACCOUNTS, DISPUTE, propose({})),
    ).rejects.toThrow('is void');
    await service.propose(
      ACCOUNTS,
      DISPUTE,
      propose({ outcome: 'NO_CHANGE', amountPaise: undefined }),
    );
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      proposedAmountPaise: null,
    });
  });

  it('puts a credit up for approval and asks the Owner and Manager', async () => {
    const { service, db } = setup();
    await service.propose(ACCOUNTS, DISPUTE, propose({}));
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'PENDING_APPROVAL',
      proposedAmountPaise: 1_000,
      proposedById: 'me',
    });
    const rows: { userId: string }[] =
      db.notification.createMany.mock.calls[0]?.[0].data;
    expect(rows.map((r) => r.userId).sort()).toEqual(['mgr1', 'owner']);
  });

  it('409s when it is no longer open', async () => {
    const { service, db } = setup();
    db.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.propose(ACCOUNTS, DISPUTE, propose({})),
    ).rejects.toThrow('Only an open dispute');
  });
});

describe('BillingDisputesService.approve and decline', () => {
  const pending = (over: Record<string, unknown> = {}) =>
    visibleRow({
      status: 'PENDING_APPROVAL',
      proposedById: 'prop',
      proposedAt: new Date('2026-10-02T05:00:00Z'),
      proposedOutcome: 'CREDIT',
      proposedAmountPaise: 1_000,
      proposedNote: 'Agreed',
      ...over,
    });

  it('refuses the proposer, but lets the Owner decide their own', async () => {
    const own = setup();
    own.db.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedById: ACCOUNTS.id }),
    );
    await expect(
      own.service.approve(ACCOUNTS, DISPUTE, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      own.service.decline(ACCOUNTS, DISPUTE, { note: 'no' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const owner = setup();
    owner.db.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedById: OWNER.id }),
    );
    await owner.service.approve(OWNER, DISPUTE, { note: 'ok' });
    expect(owner.notes.raiseIn).toHaveBeenCalled();
  });

  it('approving a credit raises the note and links it', async () => {
    const { service, db, notes } = setup();
    db.billingDispute.findFirst.mockResolvedValue(pending());
    await service.approve(MANAGER, DISPUTE, {});
    expect(notes.raiseIn.mock.calls[0]?.[2]).toMatchObject({
      kind: 'CREDIT',
      reason: 'CORRECTION',
      amountPaise: 1_000,
    });
    expect(notes.raiseIn.mock.calls[0]?.[3]).toEqual({ withinOwed: true });
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'RESOLVED',
      noteId: 'note-1',
      decisionNote: null,
    });
    expect(db.notification.createMany.mock.calls[0]?.[0].data[0].message).toContain(
      'approved the resolution of the dispute',
    );
  });

  it('approving no change upholds the invoice without a note', async () => {
    const { service, db, notes } = setup();
    db.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedOutcome: 'NO_CHANGE', proposedAmountPaise: null }),
    );
    await service.approve(MANAGER, DISPUTE, { note: 'fine' });
    expect(notes.raiseIn).not.toHaveBeenCalled();
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'UPHELD',
      noteId: null,
    });
  });

  it.each([
    ['no outcome', { proposedOutcome: null }],
    ['no amount', { proposedAmountPaise: null }],
    ['no note', { proposedNote: null }],
  ])('refuses to raise a note for a proposal with %s', async (_n, over) => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(pending(over));
    await expect(service.approve(MANAGER, DISPUTE, {})).rejects.toThrow(
      'must carry a proposal',
    );
  });

  it('409s an approval or decline lost to a change', async () => {
    const a = setup();
    a.db.billingDispute.findFirst.mockResolvedValue(pending());
    a.db.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(a.service.approve(MANAGER, DISPUTE, {})).rejects.toThrow(
      'not waiting for approval',
    );
    const d = setup();
    d.db.billingDispute.findFirst.mockResolvedValue(pending());
    d.db.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      d.service.decline(MANAGER, DISPUTE, { note: 'no' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('declining sends it back to open and tells the proposer', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(pending());
    await service.decline(MANAGER, DISPUTE, { note: 'Not agreed' });
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toEqual({
      status: 'OPEN',
      decisionNote: 'Not agreed',
    });
    expect(db.notification.createMany.mock.calls[0]?.[0].data[0].message).toContain(
      'declined',
    );
  });

  it('tells nobody when the proposer is the decider or unknown', async () => {
    const same = setup();
    same.db.billingDispute.findFirst.mockResolvedValue(
      pending({ proposedById: OWNER.id }),
    );
    same.db.billingDispute.findUniqueOrThrow.mockResolvedValue(
      fullRow({ proposedBy: { id: OWNER.id, name: 'Deepa' } }),
    );
    await same.service.approve(OWNER, DISPUTE, {});
    expect(same.db.notification.createMany).not.toHaveBeenCalled();
    const none = setup();
    none.db.billingDispute.findFirst.mockResolvedValue(pending());
    none.db.billingDispute.findUniqueOrThrow.mockResolvedValue(
      fullRow({ proposedBy: null }),
    );
    await none.service.decline(MANAGER, DISPUTE, { note: 'x' });
    expect(none.db.notification.createMany).not.toHaveBeenCalled();
  });
});

describe('BillingDisputesService.withdraw', () => {
  it('lets only the recorder or the Owner withdraw', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ raisedById: 'someone' }),
    );
    await expect(
      service.withdraw(ACCOUNTS, DISPUTE, { note: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await service.withdraw(OWNER, DISPUTE, { note: 'x' });
    expect(db.billingDispute.updateMany.mock.calls[0]?.[0].data).toEqual({
      status: 'WITHDRAWN',
      decisionNote: 'x',
    });
  });

  it('refuses a dispute already decided', async () => {
    const { service, db } = setup();
    db.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ status: 'RESOLVED' }),
    );
    await expect(
      service.withdraw(ACCOUNTS, DISPUTE, { note: 'x' }),
    ).rejects.toThrow('already decided');
  });

  it('409s a withdrawal that lost a race', async () => {
    const { service, db } = setup();
    db.billingDispute.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.withdraw(ACCOUNTS, DISPUTE, { note: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('tells the proposer only when a resolution was waiting', async () => {
    const waiting = setup();
    waiting.db.billingDispute.findFirst.mockResolvedValue(
      visibleRow({ status: 'PENDING_APPROVAL' }),
    );
    await waiting.service.withdraw(ACCOUNTS, DISPUTE, { note: 'x' });
    expect(
      waiting.db.notification.createMany.mock.calls[0]?.[0].data[0].message,
    ).toContain('with your resolution waiting');
    const open = setup();
    await open.service.withdraw(ACCOUNTS, DISPUTE, { note: 'x' });
    expect(open.db.notification.createMany).not.toHaveBeenCalled();
  });
});

describe('BillingDisputesService.attach', () => {
  it('needs a non-empty, small enough PDF, JPG or PNG', async () => {
    const { service, storage } = setup();
    await expect(service.attach(ACCOUNTS, DISPUTE, undefined)).rejects.toThrow(
      'Choose a file',
    );
    await expect(
      service.attach(ACCOUNTS, DISPUTE, pdf({ size: 0 })),
    ).rejects.toThrow('is empty');
    await expect(
      service.attach(ACCOUNTS, DISPUTE, pdf({ size: 50_000_000 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.attach(ACCOUNTS, DISPUTE, pdf({ originalname: 'x.exe' })),
    ).rejects.toThrow('PDF, JPG or PNG');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores the file and the row', async () => {
    const { service, storage, limits } = setup();
    const out = await service.attach(ACCOUNTS, DISPUTE, pdf());
    expect(out).toMatchObject({ id: 'a1', createdAt: '2026-10-03T05:00:00.000Z' });
    expect(storage.write).toHaveBeenCalledWith('key-1', expect.any(Buffer));
    expect(limits.assertWithin).toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes the file when the dispute is decided, full, or over the plan', async () => {
    const decided = setup();
    decided.db.billingDispute.findFirst
      .mockResolvedValueOnce(visibleRow())
      .mockResolvedValueOnce(null);
    await expect(
      decided.service.attach(ACCOUNTS, DISPUTE, pdf()),
    ).rejects.toThrow('takes no more files');
    expect(decided.storage.remove).toHaveBeenCalledWith('key-1');
    const full = setup();
    full.db.billingDispute.findFirst
      .mockResolvedValueOnce(visibleRow())
      .mockResolvedValueOnce({ id: DISPUTE });
    full.db.billingDisputeAttachment.count.mockResolvedValue(
      BILLING_DISPUTE_ATTACHMENT_MAX,
    );
    await expect(
      full.service.attach(ACCOUNTS, DISPUTE, pdf()),
    ).rejects.toThrow('holds at most');
    expect(full.storage.remove).toHaveBeenCalled();
    const over = setup();
    over.db.billingDispute.findFirst
      .mockResolvedValueOnce(visibleRow())
      .mockResolvedValueOnce({ id: DISPUTE });
    over.limits.assertWithin.mockRejectedValue(new Error('plan'));
    await expect(
      over.service.attach(ACCOUNTS, DISPUTE, pdf()),
    ).rejects.toThrow('plan');
    expect(over.storage.remove).toHaveBeenCalled();
  });
});

describe('BillingDisputesService.attachment', () => {
  it('404s a file outside the scope or missing on disk', async () => {
    const { service, db, storage } = setup();
    db.billingDisputeAttachment.findFirst.mockResolvedValue(null);
    await expect(
      service.attachment(ACCOUNTS, DISPUTE, 'a1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    db.billingDisputeAttachment.findFirst.mockResolvedValue({
      id: 'a1',
      key: 'k',
      fileName: 'f.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(
      service.attachment(ACCOUNTS, DISPUTE, 'a1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('opens the stored file', async () => {
    const { service, db, storage } = setup();
    db.billingDisputeAttachment.findFirst.mockResolvedValue({
      id: 'a1',
      key: 'k',
      fileName: 'f.pdf',
      mimeType: 'application/pdf',
    });
    const stream = {};
    storage.read.mockResolvedValue({ stream, size: 9 });
    expect(await service.attachment(ACCOUNTS, DISPUTE, 'a1')).toEqual({
      stream,
      fileName: 'f.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 9,
    });
  });
});
