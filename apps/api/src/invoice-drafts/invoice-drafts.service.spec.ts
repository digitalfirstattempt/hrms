import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { InvoicesService } from '../invoices/invoices.service.js';
import type { StaffingInvoicesService } from '../invoices/staffing-invoices.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvoiceDraftDto } from './dto/create-invoice-draft.dto.js';
import type { CreateStaffingInvoiceDraftDto } from './dto/create-staffing-invoice-draft.dto.js';
import type { ListInvoiceDraftsQuery } from './dto/list-invoice-drafts.query.js';
import type { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto.js';
import { InvoiceDraftsService } from './invoice-drafts.service.js';

const CALLER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'ACCOUNTS' as const,
  name: 'Deepa',
  agencyId: '00000000-0000-4000-8000-000000000001',
  reportsToId: null,
};
const DRAFT = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const PAGE = { page: 1, pageSize: 10 };

const found = (over: Record<string, unknown> = {}) => ({
  status: 'DRAFT',
  clientId: CLIENT,
  joiningIds: ['j1'],
  submissionIds: [],
  kind: 'PLACEMENT',
  billingMonth: null,
  site: null,
  adjustments: null,
  extraIds: [],
  invoiceDate: null,
  dueDate: new Date('2026-11-30T00:00:00Z'),
  notes: null,
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: DRAFT,
  code: 7,
  clientId: CLIENT,
  joiningIds: ['j1', 'j2'],
  submissionIds: ['s1'],
  kind: 'PLACEMENT',
  billingMonth: null,
  site: null,
  adjustments: null,
  extraIds: [],
  invoiceDate: new Date('2026-11-01T00:00:00Z'),
  dueDate: null,
  notes: null,
  status: 'PENDING',
  createdAt: new Date('2026-11-01T05:00:00Z'),
  submittedAt: new Date('2026-11-02T05:00:00Z'),
  decisionNote: null,
  decidedAt: null,
  client: { name: 'Deepa Textiles' },
  createdBy: { id: CALLER.id, name: 'Deepa' },
  submittedBy: { id: 'maker', name: 'Maker' },
  decidedBy: null,
  invoice: null,
  ...over,
});

function setup() {
  const db = {
    invoiceDraft: {
      findFirst: vi.fn().mockResolvedValue(found()),
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(row()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
    },
    invoiceDraftChange: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'c',
          fromStatus: null,
          toStatus: 'DRAFT',
          note: null,
          changedBy: { id: CALLER.id, name: 'Deepa' },
          createdAt: new Date('2026-11-01T05:00:00Z'),
        },
      ]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue({}),
    },
    client: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ managerId: 'mgr' }),
    },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: CALLER.id }, { id: 'owner' }, { id: 'mgr' }]),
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
  const invoices = {
    assertDraftable: vi.fn().mockResolvedValue(undefined),
    raise: vi.fn().mockResolvedValue({ id: 'inv' }),
  };
  const staffing = {
    assertDraftable: vi.fn().mockResolvedValue(undefined),
    raise: vi.fn().mockResolvedValue({ id: 'inv' }),
  };
  const service = new InvoiceDraftsService(
    prisma as unknown as PrismaService,
    invoices as unknown as InvoicesService,
    staffing as unknown as StaffingInvoicesService,
  );
  return { service, db, invoices, staffing };
}

describe('InvoiceDraftsService reads', () => {
  it('lists with the status, client and a DRAFT-0007 style search', async () => {
    const { service, db } = setup();
    const out = await service.list(CALLER, {
      ...PAGE,
      clientId: CLIENT,
      q: 'DRAFT-0007',
      status: 'PENDING',
    } as ListInvoiceDraftsQuery);
    expect(out).toMatchObject({ total: 1, pendingCount: 1 });
    expect(out.items[0]).toMatchObject({
      lineCount: 3,
      clientName: 'Deepa Textiles',
      invoiceDate: '2026-11-01',
      dueDate: null,
      adjustments: [],
    });
    const where = JSON.stringify(db.invoiceDraft.findMany.mock.calls[0]?.[0].where);
    expect(where).toContain('"code":7');
  });

  it('searches by client name only when q is not a code, and with no filters', async () => {
    const named = setup();
    await named.service.list(CALLER, { ...PAGE, q: 'textiles' } as ListInvoiceDraftsQuery);
    expect(
      JSON.stringify(named.db.invoiceDraft.findMany.mock.calls[0]?.[0].where),
    ).not.toContain('"code"');
    const plain = setup();
    await plain.service.list(CALLER, PAGE as ListInvoiceDraftsQuery);
    expect(plain.db.invoiceDraft.count).toHaveBeenCalledTimes(2);
  });

  it('finds one draft and 404s outside the scope', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValueOnce(row());
    expect((await service.findOne(CALLER, DRAFT)).id).toBe(DRAFT);
    db.invoiceDraft.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(CALLER, DRAFT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists the change log, 404 outside the scope', async () => {
    const { service, db } = setup();
    const out = await service.changes(CALLER, DRAFT, PAGE);
    expect(out.items[0]?.createdAt).toBe('2026-11-01T05:00:00.000Z');
    db.invoiceDraft.findFirst.mockResolvedValueOnce(null);
    await expect(service.changes(CALLER, DRAFT, PAGE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('InvoiceDraftsService create', () => {
  it('checks a placement draft can be issued and stores its ids', async () => {
    const { service, db, invoices } = setup();
    await service.create(CALLER, {
      clientId: CLIENT,
      joiningIds: ['j1'],
      invoiceDate: '2026-11-01',
      dueDate: '2026-11-30',
      notes: 'n',
    } as CreateInvoiceDraftDto);
    expect(invoices.assertDraftable).toHaveBeenCalled();
    const data = db.invoiceDraft.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      joiningIds: ['j1'],
      submissionIds: [],
      notes: 'n',
    });
    expect(data.invoiceDate).toBeInstanceOf(Date);
  });

  it('defaults the optional fields', async () => {
    const { service, db } = setup();
    await service.create(CALLER, { clientId: CLIENT } as CreateInvoiceDraftDto);
    expect(db.invoiceDraft.create.mock.calls[0]?.[0].data).toMatchObject({
      invoiceDate: null,
      dueDate: null,
      notes: null,
    });
  });

  it('does not write when the check refuses', async () => {
    const { service, db, invoices } = setup();
    invoices.assertDraftable.mockRejectedValue(new BadRequestException('no'));
    await expect(
      service.create(CALLER, { clientId: CLIENT } as CreateInvoiceDraftDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.invoiceDraft.create).not.toHaveBeenCalled();
  });

  it('keeps a staffing month with adjustments and extras', async () => {
    const { service, db, staffing } = setup();
    await service.createStaffing(CALLER, {
      clientId: CLIENT,
      month: '2026-10',
      site: 'Pune',
      adjustments: [{ description: 'Credit', amountPaise: -100 }],
      extraIds: ['x1'],
      invoiceDate: '2026-11-01',
      dueDate: '2026-11-30',
      notes: 'n',
    } as CreateStaffingInvoiceDraftDto);
    expect(staffing.assertDraftable).toHaveBeenCalled();
    expect(db.invoiceDraft.create.mock.calls[0]?.[0].data).toMatchObject({
      kind: 'STAFFING',
      billingMonth: '2026-10',
      site: 'Pune',
      extraIds: ['x1'],
    });
  });

  it('defaults a staffing draft’s optional fields', async () => {
    const { service, db } = setup();
    await service.createStaffing(CALLER, {
      clientId: CLIENT,
      month: '2026-10',
    } as CreateStaffingInvoiceDraftDto);
    expect(db.invoiceDraft.create.mock.calls[0]?.[0].data).toMatchObject({
      site: null,
      adjustments: [],
      extraIds: [],
      invoiceDate: null,
      dueDate: null,
      notes: null,
    });
  });
});

describe('InvoiceDraftsService.update', () => {
  const edit = (over: Partial<UpdateInvoiceDraftDto>) =>
    over as UpdateInvoiceDraftDto;

  it('refuses a draft that is waiting or issued', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    await expect(service.update(CALLER, DRAFT, edit({}))).rejects.toThrow(
      'waiting for a decision',
    );
  });

  it('keeps candidates off a staffing draft and amounts off a placement draft', async () => {
    const staffing = setup();
    staffing.db.invoiceDraft.findFirst.mockResolvedValue(
      found({ kind: 'STAFFING', billingMonth: '2026-10' }),
    );
    await expect(
      staffing.service.update(CALLER, DRAFT, edit({ joiningIds: ['j'] })),
    ).rejects.toThrow('bills a month');
    await expect(
      staffing.service.update(CALLER, DRAFT, edit({ submissionIds: ['s'] })),
    ).rejects.toThrow('bills a month');
    const placement = setup();
    await expect(
      placement.service.update(CALLER, DRAFT, edit({ adjustments: [] })),
    ).rejects.toThrow('belong to a staffing draft');
    await expect(
      placement.service.update(CALLER, DRAFT, edit({ extraIds: [] })),
    ).rejects.toThrow('belong to a staffing draft');
  });

  it('re-checks and edits a placement draft', async () => {
    const { service, db, invoices } = setup();
    await service.update(
      CALLER,
      DRAFT,
      edit({
        joiningIds: ['j9'],
        submissionIds: ['s9'],
        invoiceDate: '2026-11-05',
        dueDate: '2026-12-05',
        notes: 'new',
      }),
    );
    expect(invoices.assertDraftable.mock.calls[0]?.[1]).toMatchObject({
      joiningIds: ['j9'],
      submissionIds: ['s9'],
    });
    const data = db.invoiceDraft.updateMany.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({ notes: 'new', joiningIds: ['j9'] });
    expect(db.invoiceDraftChange.create.mock.calls[0]?.[0].data.note).toBe(
      'Edited',
    );
  });

  it('clears dates and notes when sent as null, and leaves the rest', async () => {
    const { service, db } = setup();
    await service.update(
      CALLER,
      DRAFT,
      edit({ invoiceDate: null, dueDate: null, notes: null, joiningIds: [] }),
    );
    const data = db.invoiceDraft.updateMany.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      invoiceDate: null,
      dueDate: null,
      notes: null,
      joiningIds: [],
    });
  });

  it('writes only what was named when the body is empty', async () => {
    const { service, db } = setup();
    await service.update(CALLER, DRAFT, edit({}));
    const data = db.invoiceDraft.updateMany.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('notes');
    expect(data).not.toHaveProperty('adjustments');
  });

  it('edits a staffing draft through the staffing check', async () => {
    const { service, db, staffing } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(
      found({
        kind: 'STAFFING',
        billingMonth: '2026-10',
        site: 'Pune',
        adjustments: [{ description: 'A', amountPaise: 5 }],
        extraIds: ['x1'],
      }),
    );
    await service.update(
      CALLER,
      DRAFT,
      edit({
        adjustments: [{ description: 'B', amountPaise: 9 }],
        extraIds: ['x2'],
        invoiceDate: '2026-11-05',
      }),
    );
    expect(staffing.assertDraftable.mock.calls[0]?.[1]).toMatchObject({
      month: '2026-10',
      site: 'Pune',
      extraIds: ['x2'],
      adjustments: [{ description: 'B', amountPaise: 9 }],
    });
    expect(db.invoiceDraft.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      extraIds: ['x2'],
    });
  });

  it('keeps stored adjustments when a staffing edit names none', async () => {
    const { service, db, staffing } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(
      found({
        kind: 'STAFFING',
        billingMonth: null,
        adjustments: [{ description: 'A', amountPaise: 5 }],
      }),
    );
    await service.update(CALLER, DRAFT, edit({ notes: 'x' }));
    expect(staffing.assertDraftable.mock.calls[0]?.[1]).toMatchObject({
      month: '',
      adjustments: [{ description: 'A', amountPaise: 5 }],
    });
  });

  it('409s when the status moved under it', async () => {
    const { service, db } = setup();
    db.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update(CALLER, DRAFT, edit({}))).rejects.toThrow(
      'Someone else just changed this draft',
    );
  });
});

describe('InvoiceDraftsService.submit and decisions', () => {
  it('submits a placement draft and asks the Owner and Manager, not the caller', async () => {
    const { service, db, invoices } = setup();
    await service.submit(CALLER, DRAFT);
    expect(invoices.assertDraftable).toHaveBeenCalled();
    expect(db.invoiceDraft.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'PENDING',
      decisionNote: null,
    });
    const rows: { userId: string; message: string }[] =
      db.notification.createMany.mock.calls[0]?.[0].data;
    expect(rows.map((r) => r.userId).sort()).toEqual(['mgr', 'owner']);
    expect(rows[0]?.message).toContain('(3 candidates)');
  });

  it('words a staffing ask by month and a single candidate by singular', async () => {
    const staffing = setup();
    staffing.db.invoiceDraft.findFirst.mockResolvedValue(
      found({ kind: 'STAFFING' }),
    );
    staffing.db.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
      row({ kind: 'STAFFING', billingMonth: '2026-10' }),
    );
    await staffing.service.submit(CALLER, DRAFT);
    expect(staffing.staffing.assertDraftable).toHaveBeenCalled();
    expect(
      staffing.db.notification.createMany.mock.calls[0]?.[0].data[0].message,
    ).toContain('staffing invoice draft DRAFT-0007 of Deepa Textiles for 2026-10');
    const one = setup();
    one.db.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
      row({ joiningIds: ['j'], submissionIds: [] }),
    );
    await one.service.submit(CALLER, DRAFT);
    expect(
      one.db.notification.createMany.mock.calls[0]?.[0].data[0].message,
    ).toContain('(1 candidate)');
  });

  it('refuses to submit a draft already waiting', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'APPROVED' }));
    await expect(service.submit(CALLER, DRAFT)).rejects.toThrow(
      'already approved',
    );
  });

  it('approves a pending draft and tells the maker', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    await service.approve(CALLER, DRAFT, {});
    expect(db.invoiceDraft.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'APPROVED',
      decisionNote: null,
    });
    expect(db.notification.createMany.mock.calls[0]?.[0].data[0].message).toBe(
      'Deepa approved the invoice draft DRAFT-0007 of Deepa Textiles.',
    );
  });

  it('rejects with the note in the message', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    await service.reject(CALLER, DRAFT, { note: 'Wrong month' });
    expect(db.notification.createMany.mock.calls[0]?.[0].data[0].message).toBe(
      'Deepa rejected the invoice draft DRAFT-0007 of Deepa Textiles: Wrong month',
    );
  });

  it('does not notify when the maker decides their own draft or none submitted it', async () => {
    const own = setup();
    own.db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    own.db.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
      row({ submittedBy: { id: CALLER.id, name: 'Deepa' } }),
    );
    await own.service.approve(CALLER, DRAFT, { note: 'ok' });
    expect(own.db.notification.createMany).not.toHaveBeenCalled();
    const none = setup();
    none.db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    none.db.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
      row({ submittedBy: null }),
    );
    await none.service.approve(CALLER, DRAFT, {});
    expect(none.db.notification.createMany).not.toHaveBeenCalled();
  });

  it('refuses to decide a draft that is not pending', async () => {
    const { service } = setup();
    await expect(service.approve(CALLER, DRAFT, {})).rejects.toThrow(
      'has not been submitted',
    );
  });

  it('409s a decision lost to a race', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    db.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.reject(CALLER, DRAFT, { note: 'x' })).rejects.toThrow(
      'Someone else just changed',
    );
  });
});

describe('InvoiceDraftsService.cancel', () => {
  it('cancels a pending draft', async () => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'PENDING' }));
    await service.cancel(CALLER, DRAFT);
    expect(db.invoiceDraftChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'PENDING',
      toStatus: 'CANCELLED',
    });
  });

  it.each(['ISSUED', 'CANCELLED'])('refuses a %s draft', async (status) => {
    const { service, db } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status }));
    await expect(service.cancel(CALLER, DRAFT)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('InvoiceDraftsService.issue', () => {
  it('refuses a draft that is not approved', async () => {
    const { service } = setup();
    await expect(service.issue(CALLER, DRAFT, {})).rejects.toThrow(
      'has not been submitted',
    );
  });

  it('raises a placement invoice with the draft hook', async () => {
    const { service, db, invoices } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(
      found({ status: 'APPROVED', submissionIds: ['s1'], joiningIds: [] }),
    );
    await service.issue(CALLER, DRAFT, { overrideReason: 'ok' });
    const [, dto, , hook] = invoices.raise.mock.calls[0] ?? [];
    expect(dto).toMatchObject({
      joiningIds: undefined,
      submissionIds: ['s1'],
      overrideReason: 'ok',
      dueDate: '2026-11-30',
      invoiceDate: null,
    });
    await hook(db, 'inv-1');
    expect(db.invoiceDraft.updateMany).toHaveBeenCalledWith({
      where: { id: DRAFT, status: 'APPROVED' },
      data: { status: 'ISSUED', invoiceId: 'inv-1' },
    });
    expect(db.invoiceDraftChange.create).toHaveBeenCalled();
  });

  it('passes joining ids when the draft has them', async () => {
    const { service, db, invoices } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(
      found({ status: 'APPROVED', joiningIds: ['j1'], submissionIds: [] }),
    );
    await service.issue(CALLER, DRAFT, {});
    expect(invoices.raise.mock.calls[0]?.[1]).toMatchObject({
      joiningIds: ['j1'],
      submissionIds: undefined,
    });
  });

  it('409s in the hook when the draft moved', async () => {
    const { service, db, invoices } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(found({ status: 'APPROVED' }));
    await service.issue(CALLER, DRAFT, {});
    const hook = invoices.raise.mock.calls[0]?.[3];
    db.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(hook(db, 'inv-1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('raises a staffing draft and turns a refusal into a conflict', async () => {
    const { service, db, staffing } = setup();
    db.invoiceDraft.findFirst.mockResolvedValue(
      found({ status: 'APPROVED', kind: 'STAFFING', billingMonth: '2026-10' }),
    );
    await service.issue(CALLER, DRAFT, {});
    expect(staffing.raise.mock.calls[0]?.[1]).toMatchObject({ month: '2026-10' });
    staffing.raise.mockRejectedValue(new BadRequestException('Gone'));
    await expect(service.issue(CALLER, DRAFT, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    const boom = new Error('boom');
    staffing.raise.mockRejectedValue(boom);
    await expect(service.issue(CALLER, DRAFT, {})).rejects.toBe(boom);
  });
});
