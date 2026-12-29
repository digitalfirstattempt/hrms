import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { InvoiceDraftStatus, Role } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceDraftScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { InvoicesService } from '../invoices/invoices.service.js';
import type { StaffingInvoicesService } from '../invoices/staffing-invoices.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListInvoiceDraftsQuery } from './dto/list-invoice-drafts.query.js';
import { InvoiceDraftsService } from './invoice-drafts.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(async () => undefined),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const CLIENT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DRAFT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

const as = (role: Role = 'BOSS', id = ME) => ({
  id,
  role,
  name: 'Deepa',
  agencyId: AGENCY,
  reportsToId: null,
});
const caller = as('BOSS');

/** `@IsOptional()` lets a client send `null` for a list; the DTO type does not show it. */
const NULL_IDS = null as unknown as string[];

const MOVED = 'Someone else just changed this draft. Refresh to see it.';
const NOT_FOUND = 'This invoice draft was not found.';

/** A full `SELECT` row, with `over` applied. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: DRAFT,
    code: 2,
    clientId: CLIENT,
    joiningIds: ['j1', 'j2'],
    submissionIds: ['s1'],
    kind: 'PLACEMENT',
    billingMonth: null,
    site: null,
    adjustments: null,
    extraIds: [],
    invoiceDate: new Date('2026-12-01T00:00:00.000Z'),
    dueDate: null,
    notes: null,
    status: 'DRAFT',
    createdAt: new Date('2026-12-02T05:30:00.000Z'),
    submittedAt: null,
    decisionNote: null,
    decidedAt: null,
    client: { name: 'Acme' },
    createdBy: { id: ME, name: 'Deepa' },
    submittedBy: null,
    decidedBy: null,
    invoice: null,
    ...over,
  };
}

/** What `visible()` selects. */
function visibleRow(over: Record<string, unknown> = {}) {
  return {
    status: 'DRAFT',
    submittedById: null,
    clientId: CLIENT,
    joiningIds: ['j1'],
    submissionIds: ['s1'],
    kind: 'PLACEMENT',
    billingMonth: null,
    site: null,
    adjustments: null,
    extraIds: [],
    invoiceDate: new Date('2026-12-01T00:00:00.000Z'),
    dueDate: null,
    notes: null,
    ...over,
  };
}

function setup() {
  const tx = {
    invoiceDraft: {
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    invoiceDraftChange: { create: vi.fn() },
    client: { findUniqueOrThrow: vi.fn() },
    user: { findMany: vi.fn() },
  };
  const prisma = {
    invoiceDraft: { findFirst: vi.fn(), create: vi.fn() },
    invoiceDraftChange: { findMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(
      async (arg: unknown, _options?: unknown): Promise<unknown> =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  const invoices = { assertDraftable: vi.fn(), raise: vi.fn() };
  const staffing = { assertDraftable: vi.fn(), raise: vi.fn() };
  const service = new InvoiceDraftsService(
    prisma as unknown as PrismaService,
    invoices as unknown as InvoicesService,
    staffing as unknown as StaffingInvoicesService,
  );
  tx.invoiceDraft.updateMany.mockResolvedValue({ count: 1 });
  tx.invoiceDraft.findUniqueOrThrow.mockResolvedValue(row());
  tx.client.findUniqueOrThrow.mockResolvedValue({ managerId: 'm1' });
  tx.user.findMany.mockResolvedValue([]);
  return { service, prisma, tx, invoices, staffing };
}

const query = (over: Partial<ListInvoiceDraftsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListInvoiceDraftsQuery;

beforeEach(() => {
  vi.mocked(createNotifications).mockClear();
});

describe('InvoiceDraftsService.list', () => {
  function listSetup(
    rows: unknown[] = [],
    total = 0,
    pending = 0,
  ): ReturnType<typeof setup> {
    const s = setup();
    s.tx.invoiceDraft.findMany.mockResolvedValue(rows);
    s.tx.invoiceDraft.count
      .mockResolvedValueOnce(total)
      .mockResolvedValueOnce(pending);
    return s;
  }
  const findWhere = (s: ReturnType<typeof setup>) =>
    s.tx.invoiceDraft.findMany.mock.calls[0]?.[0].where;

  it.each<Role>(['BOSS', 'ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'])(
    'applies the invoice draft scope of a %s and uses the read transaction',
    async (role) => {
      const s = listSetup();
      const user = as(role);
      const page = await s.service.list(user, query());
      const base = { AND: [invoiceDraftScope(user)] };
      expect(findWhere(s)).toEqual(base);
      expect(s.tx.invoiceDraft.count.mock.calls[0]?.[0].where).toEqual(base);
      expect(s.prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
      expect(page).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        pendingCount: 0,
      });
    },
  );

  it('scopes a Manager to their own clients and the Owner to the agency', async () => {
    const s = listSetup();
    await s.service.list(as('MANAGER', OTHER), query());
    expect(findWhere(s)).toEqual({
      AND: [{ client: { managerId: OTHER } }],
    });
    const o = listSetup();
    await o.service.list(as('BOSS'), query());
    expect(findWhere(o)).toEqual({
      AND: [{ client: { agencyId: AGENCY } }],
    });
  });

  it('orders newest first with a stable tie-break and pages with skip and take', async () => {
    const s = listSetup();
    await s.service.list(caller, query({ page: 3, pageSize: 10 }));
    const args = s.tx.invoiceDraft.findMany.mock.calls[0]?.[0];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
  });

  it('adds the client filter', async () => {
    const s = listSetup();
    await s.service.list(caller, query({ clientId: CLIENT }));
    expect(findWhere(s)).toEqual({
      AND: [invoiceDraftScope(caller), { clientId: CLIENT }],
    });
  });

  it('q "DRAFT-0007" matches the client name and code 7', async () => {
    const s = listSetup();
    await s.service.list(caller, query({ q: 'DRAFT-0007' }));
    expect(findWhere(s)).toEqual({
      AND: [
        invoiceDraftScope(caller),
        {
          OR: [
            {
              client: {
                name: { contains: 'DRAFT-0007', mode: 'insensitive' },
              },
            },
            { code: 7 },
          ],
        },
      ],
    });
  });

  it.each([
    ['12', 12],
    ['draft12', 12],
    ['Draft-12', 12],
    ['123456789', 123456789],
  ])('q %j matches code %i', async (q, code) => {
    const s = listSetup();
    await s.service.list(caller, query({ q }));
    expect(findWhere(s).AND[1].OR).toContainEqual({ code });
  });

  it.each(['1234567890', 'Acme', 'DRAFT-', 'draft 7', '12a'])(
    'q %j has no code clause',
    async (q) => {
      const s = listSetup();
      await s.service.list(caller, query({ q }));
      expect(findWhere(s).AND[1].OR).toEqual([
        { client: { name: { contains: q, mode: 'insensitive' } } },
      ]);
    },
  );

  it('an empty q adds no search', async () => {
    const s = listSetup();
    await s.service.list(caller, query({ q: '' }));
    expect(findWhere(s)).toEqual({ AND: [invoiceDraftScope(caller)] });
  });

  it('a status filter wraps the base where; the pending count ignores it', async () => {
    const s = listSetup([], 5, 3);
    const page = await s.service.list(caller, query({ status: 'APPROVED' }));
    const base = { AND: [invoiceDraftScope(caller)] };
    expect(findWhere(s)).toEqual({ AND: [base, { status: 'APPROVED' }] });
    expect(s.tx.invoiceDraft.count.mock.calls[0]?.[0].where).toEqual({
      AND: [base, { status: 'APPROVED' }],
    });
    expect(s.tx.invoiceDraft.count.mock.calls[1]?.[0].where).toEqual({
      AND: [base, { status: 'PENDING' }],
    });
    expect(page.total).toBe(5);
    expect(page.pendingCount).toBe(3);
  });

  it('a page past the end is empty but keeps the total', async () => {
    const s = listSetup([], 42, 1);
    const page = await s.service.list(caller, query({ page: 9 }));
    expect(page).toMatchObject({
      items: [],
      total: 42,
      page: 9,
      pageSize: 20,
    });
    expect(s.tx.invoiceDraft.findMany.mock.calls[0]?.[0].skip).toBe(160);
  });

  it('maps the client name, line count, dates and an empty adjustment list', async () => {
    const s = listSetup(
      [
        row({
          submittedAt: new Date('2026-12-03T00:00:00.000Z'),
          decidedAt: new Date('2026-12-04T00:00:00.000Z'),
          dueDate: new Date('2026-12-31T00:00:00.000Z'),
          adjustments: { not: 'a list' },
        }),
      ],
      1,
    );
    const { items } = await s.service.list(caller, query());
    expect(items[0]).toMatchObject({
      clientName: 'Acme',
      lineCount: 3,
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      createdAt: '2026-12-02T05:30:00.000Z',
      submittedAt: '2026-12-03T00:00:00.000Z',
      decidedAt: '2026-12-04T00:00:00.000Z',
      adjustments: [],
    });
    expect(items[0]).not.toHaveProperty('client');
  });

  it('keeps null dates null and stored staffing adjustments', async () => {
    const adjustments = [{ description: 'Credit', amountPaise: -500 }];
    const s = listSetup([row({ invoiceDate: null, adjustments })], 1);
    const { items } = await s.service.list(caller, query());
    expect(items[0]).toMatchObject({
      invoiceDate: null,
      dueDate: null,
      submittedAt: null,
      decidedAt: null,
      adjustments,
    });
  });
});

describe('InvoiceDraftsService.findOne', () => {
  it('reads one draft inside the caller scope', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.findFirst.mockResolvedValue(row());
    const found = await service.findOne(caller, DRAFT);
    expect(prisma.invoiceDraft.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: DRAFT }, invoiceDraftScope(caller)],
    });
    expect(found.id).toBe(DRAFT);
    expect(found.clientName).toBe('Acme');
  });

  it('answers 404 for a missing or out-of-scope draft', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(service.findOne(as('MANAGER', OTHER), DRAFT)).rejects.toThrow(
      new NotFoundException(NOT_FOUND),
    );
    expect(prisma.invoiceDraft.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: DRAFT }, { client: { managerId: OTHER } }],
    });
  });
});

describe('InvoiceDraftsService.changes', () => {
  it('answers 404 before reading the log of an out-of-scope draft', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(
      service.changes(caller, DRAFT, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.invoiceDraftChange.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('pages the log newest first with the same where for rows and total', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
    prisma.invoiceDraftChange.findMany.mockResolvedValue([
      {
        id: 'c2',
        fromStatus: 'DRAFT',
        toStatus: 'PENDING',
        note: null,
        changedBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-12-03T10:00:00.000Z'),
      },
      {
        id: 'c1',
        fromStatus: null,
        toStatus: 'DRAFT',
        note: null,
        changedBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-12-02T10:00:00.000Z'),
      },
    ]);
    prisma.invoiceDraftChange.count.mockResolvedValue(12);
    const page = await service.changes(caller, DRAFT, {
      page: 2,
      pageSize: 2,
    });
    const find = prisma.invoiceDraftChange.findMany.mock.calls[0]?.[0];
    expect(find.where).toEqual({ draftId: DRAFT });
    expect(find.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(find.skip).toBe(2);
    expect(find.take).toBe(2);
    expect(prisma.invoiceDraftChange.count).toHaveBeenCalledWith({
      where: { draftId: DRAFT },
    });
    expect(page.total).toBe(12);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(2);
    expect(page.items.map((i) => i.createdAt)).toEqual([
      '2026-12-03T10:00:00.000Z',
      '2026-12-02T10:00:00.000Z',
    ]);
  });
});

describe('InvoiceDraftsService.create', () => {
  it('writes the first DRAFT change row and defaults the id lists to empty', async () => {
    const { service, prisma, invoices } = setup();
    prisma.invoiceDraft.create.mockResolvedValue(row());
    const dto = {
      clientId: CLIENT,
      invoiceDate: '2026-12-01',
      dueDate: null,
      notes: null,
    };
    await service.create(caller, dto);
    expect(invoices.assertDraftable).toHaveBeenCalledWith(caller, dto);
    expect(prisma.invoiceDraft.create.mock.calls[0]?.[0].data).toEqual({
      clientId: CLIENT,
      joiningIds: [],
      submissionIds: [],
      invoiceDate: toDbDate('2026-12-01'),
      dueDate: null,
      notes: null,
      createdById: ME,
      changes: {
        create: { fromStatus: null, toStatus: 'DRAFT', changedById: ME },
      },
    });
  });

  it('keeps the given lists, dates and notes; an empty date string is none', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.create.mockResolvedValue(row());
    await service.create(caller, {
      clientId: CLIENT,
      joiningIds: ['j1'],
      submissionIds: ['s1', 's2'],
      invoiceDate: '',
      dueDate: '2026-12-31',
      notes: 'Net 30',
    });
    expect(prisma.invoiceDraft.create.mock.calls[0]?.[0].data).toMatchObject({
      joiningIds: ['j1'],
      submissionIds: ['s1', 's2'],
      invoiceDate: null,
      dueDate: toDbDate('2026-12-31'),
      notes: 'Net 30',
    });
  });

  it('takes the creator from the caller, never the request', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.create.mockResolvedValue(row());
    await service.create(as('ACCOUNTS', OTHER), { clientId: CLIENT });
    const data = prisma.invoiceDraft.create.mock.calls[0]?.[0].data;
    expect(data.createdById).toBe(OTHER);
    expect(data.changes.create.changedById).toBe(OTHER);
  });

  it('writes nothing when the draftable check refuses', async () => {
    const { service, prisma, invoices } = setup();
    invoices.assertDraftable.mockRejectedValue(
      new BadRequestException('Not billable.'),
    );
    await expect(service.create(caller, { clientId: CLIENT })).rejects.toThrow(
      new BadRequestException('Not billable.'),
    );
    expect(prisma.invoiceDraft.create).not.toHaveBeenCalled();
  });
});

describe('InvoiceDraftsService.createStaffing', () => {
  it('defaults adjustments, extras and site and keeps the month', async () => {
    const { service, prisma, staffing } = setup();
    prisma.invoiceDraft.create.mockResolvedValue(row({ kind: 'STAFFING' }));
    const dto = { clientId: CLIENT, month: '2026-11' };
    await service.createStaffing(caller, dto);
    expect(staffing.assertDraftable).toHaveBeenCalledWith(caller, dto);
    expect(prisma.invoiceDraft.create.mock.calls[0]?.[0].data).toEqual({
      kind: 'STAFFING',
      clientId: CLIENT,
      billingMonth: '2026-11',
      site: null,
      adjustments: [],
      extraIds: [],
      invoiceDate: null,
      dueDate: null,
      notes: null,
      createdById: ME,
      changes: {
        create: { fromStatus: null, toStatus: 'DRAFT', changedById: ME },
      },
    });
  });

  it('stores the given adjustments, extras, site and dates', async () => {
    const { service, prisma } = setup();
    prisma.invoiceDraft.create.mockResolvedValue(row({ kind: 'STAFFING' }));
    const adjustments = [{ description: 'Penalty', amountPaise: -1000 }];
    await service.createStaffing(caller, {
      clientId: CLIENT,
      month: '2026-11',
      site: 'Pune',
      adjustments,
      extraIds: ['e1'],
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-15',
      notes: 'n',
    });
    expect(prisma.invoiceDraft.create.mock.calls[0]?.[0].data).toMatchObject({
      site: 'Pune',
      adjustments,
      extraIds: ['e1'],
      invoiceDate: toDbDate('2026-12-01'),
      dueDate: toDbDate('2026-12-15'),
      notes: 'n',
    });
  });

  it('writes nothing when the month is already billed', async () => {
    const { service, prisma, staffing } = setup();
    staffing.assertDraftable.mockRejectedValue(
      new ConflictException('Already billed.'),
    );
    await expect(
      service.createStaffing(caller, { clientId: CLIENT, month: '2026-11' }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.invoiceDraft.create).not.toHaveBeenCalled();
  });
});

describe('InvoiceDraftsService.update', () => {
  const edit = (
    s: ReturnType<typeof setup>,
    found: Record<string, unknown>,
    dto: Parameters<InvoiceDraftsService['update']>[2],
  ) => {
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow(found));
    return s.service.update(caller, DRAFT, dto);
  };
  const written = (s: ReturnType<typeof setup>) =>
    s.tx.invoiceDraft.updateMany.mock.calls[0]?.[0];

  it('answers 404 for an out-of-scope draft and writes nothing', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(
      s.service.update(caller, DRAFT, { notes: 'x' }),
    ).rejects.toThrow(new NotFoundException(NOT_FOUND));
    expect(s.prisma.invoiceDraft.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: DRAFT }, invoiceDraftScope(caller)],
    });
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each<[InvoiceDraftStatus, string]>([
    ['PENDING', 'This draft is waiting for a decision.'],
    ['APPROVED', 'This draft is already approved.'],
    ['ISSUED', 'This draft is already issued.'],
    ['CANCELLED', 'This draft was cancelled.'],
  ])('refuses a %s draft with 409', async (status, message) => {
    const s = setup();
    await expect(edit(s, { status }, { notes: 'x' })).rejects.toThrow(
      new ConflictException(message),
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(s.invoices.assertDraftable).not.toHaveBeenCalled();
  });

  it.each<InvoiceDraftStatus>(['DRAFT', 'REJECTED'])(
    'allows a %s draft and guards the write on that status',
    async (status) => {
      const s = setup();
      await edit(s, { status }, { notes: 'changed' });
      expect(written(s).where).toEqual({ id: DRAFT, status });
      expect(s.tx.invoiceDraftChange.create).toHaveBeenCalledWith({
        data: {
          draftId: DRAFT,
          fromStatus: status,
          toStatus: status,
          note: 'Edited',
          changedById: ME,
        },
      });
    },
  );

  it('a rejected draft stays REJECTED: the status is never in the data', async () => {
    const s = setup();
    await edit(s, { status: 'REJECTED' }, { notes: 'x' });
    expect(written(s).data).not.toHaveProperty('status');
  });

  it('refuses a candidate list on a staffing draft', async () => {
    const s = setup();
    await expect(
      edit(s, { kind: 'STAFFING' }, { joiningIds: ['x'] }),
    ).rejects.toThrow(
      new BadRequestException(
        'A staffing draft bills a month, not candidates.',
      ),
    );
    await expect(
      edit(s, { kind: 'STAFFING' }, { submissionIds: [] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      edit(s, { kind: 'STAFFING' }, { joiningIds: NULL_IDS }),
    ).rejects.toThrow(BadRequestException);
    expect(s.tx.invoiceDraft.updateMany).not.toHaveBeenCalled();
  });

  it('refuses adjustments or extras on a placement draft', async () => {
    const s = setup();
    const message = 'Adjustments and amounts belong to a staffing draft.';
    await expect(edit(s, {}, { adjustments: [] })).rejects.toThrow(
      new BadRequestException(message),
    );
    await expect(edit(s, {}, { extraIds: ['e'] })).rejects.toThrow(
      new BadRequestException(message),
    );
    expect(s.tx.invoiceDraft.updateMany).not.toHaveBeenCalled();
  });

  it('a null candidate list clears it; a missing one keeps the stored list', async () => {
    const s = setup();
    await edit(s, {}, { joiningIds: NULL_IDS });
    expect(written(s).data).toMatchObject({
      joiningIds: [],
      submissionIds: ['s1'],
    });
    expect(s.invoices.assertDraftable).toHaveBeenLastCalledWith(caller, {
      clientId: CLIENT,
      joiningIds: [],
      submissionIds: ['s1'],
    });
    const t = setup();
    await edit(t, {}, { submissionIds: NULL_IDS });
    expect(written(t).data).toMatchObject({
      joiningIds: ['j1'],
      submissionIds: [],
    });
  });

  it('replaces candidate lists and checks them again', async () => {
    const s = setup();
    await edit(s, {}, { joiningIds: ['j9'], submissionIds: ['s9'] });
    expect(s.invoices.assertDraftable).toHaveBeenCalledWith(caller, {
      clientId: CLIENT,
      joiningIds: ['j9'],
      submissionIds: ['s9'],
    });
    expect(written(s).data).toMatchObject({
      joiningIds: ['j9'],
      submissionIds: ['s9'],
    });
  });

  it('an invalid candidate list writes nothing', async () => {
    const s = setup();
    s.invoices.assertDraftable.mockRejectedValue(
      new ConflictException('Already billed.'),
    );
    await expect(edit(s, {}, { joiningIds: ['j9'] })).rejects.toThrow(
      ConflictException,
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a null date clears it, a date sets it, a missing date leaves it', async () => {
    const s = setup();
    await edit(s, {}, { invoiceDate: null, dueDate: '2026-12-31' });
    expect(written(s).data.invoiceDate).toBeNull();
    expect(written(s).data.dueDate).toEqual(toDbDate('2026-12-31'));
    const t = setup();
    await edit(t, {}, {});
    expect(t.tx.invoiceDraft.updateMany.mock.calls[0]?.[0].data).toEqual({
      joiningIds: ['j1'],
      submissionIds: ['s1'],
    });
  });

  it('notes: null clears, a string sets, undefined leaves', async () => {
    const s = setup();
    await edit(s, { notes: 'old' }, { notes: null });
    expect(written(s).data.notes).toBeNull();
    const t = setup();
    await edit(t, { notes: 'old' }, { notes: 'new' });
    expect(written(t).data.notes).toBe('new');
    const u = setup();
    await edit(u, { notes: 'old' }, { dueDate: null });
    expect(written(u).data).not.toHaveProperty('notes');
  });

  it('a lost race (count 0) is a 409 and writes no change row', async () => {
    const s = setup();
    s.tx.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(edit(s, {}, { notes: 'x' })).rejects.toThrow(
      new ConflictException(MOVED),
    );
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
    expect(s.tx.invoiceDraft.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('returns the re-read draft', async () => {
    const s = setup();
    s.tx.invoiceDraft.findUniqueOrThrow.mockResolvedValue(row({ notes: 'z' }));
    const out = await edit(s, {}, { notes: 'z' });
    expect(out.notes).toBe('z');
    expect(
      s.tx.invoiceDraft.findUniqueOrThrow.mock.calls[0]?.[0].where,
    ).toEqual({ id: DRAFT });
  });

  describe('a staffing draft', () => {
    const stored = [{ description: 'Old', amountPaise: 100 }];
    const found = {
      kind: 'STAFFING',
      billingMonth: '2026-11',
      site: 'Pune',
      adjustments: stored,
      extraIds: ['e1'],
      joiningIds: [],
      submissionIds: [],
    };

    it('writes the new adjustments and extras and checks the month as edited', async () => {
      const s = setup();
      const adjustments = [{ description: 'New', amountPaise: -50 }];
      await edit(s, found, { adjustments, extraIds: ['e2'], notes: 'n' });
      expect(written(s).data).toMatchObject({
        adjustments,
        extraIds: ['e2'],
        notes: 'n',
      });
      expect(s.staffing.assertDraftable).toHaveBeenCalledWith(caller, {
        clientId: CLIENT,
        month: '2026-11',
        site: 'Pune',
        invoiceDate: '2026-12-01',
        dueDate: null,
        notes: 'n',
        adjustments,
        extraIds: ['e2'],
      });
      expect(s.invoices.assertDraftable).not.toHaveBeenCalled();
    });

    it('keeps the stored adjustments and extras when left out', async () => {
      const s = setup();
      await edit(s, found, { notes: 'n' });
      expect(written(s).data).toMatchObject({
        adjustments: stored,
        extraIds: ['e1'],
      });
    });

    it('a null date clears the date in the staffing check as well', async () => {
      const s = setup();
      await edit(s, found, { invoiceDate: null });
      expect(s.staffing.assertDraftable.mock.calls[0]?.[1]).toMatchObject({
        invoiceDate: null,
      });
    });

    it('a placement edit never writes adjustments or extras', async () => {
      const s = setup();
      await edit(s, {}, { notes: 'n' });
      expect(written(s).data).not.toHaveProperty('adjustments');
      expect(written(s).data).not.toHaveProperty('extraIds');
      expect(s.staffing.assertDraftable).not.toHaveBeenCalled();
    });

    it('a refused staffing check writes nothing', async () => {
      const s = setup();
      s.staffing.assertDraftable.mockRejectedValue(
        new ConflictException('Already billed.'),
      );
      await expect(edit(s, found, { notes: 'n' })).rejects.toThrow(
        ConflictException,
      );
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('InvoiceDraftsService.submit', () => {
  it('answers 404 for an out-of-scope draft', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(s.service.submit(caller, DRAFT)).rejects.toThrow(
      NotFoundException,
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each<InvoiceDraftStatus>(['PENDING', 'APPROVED', 'ISSUED', 'CANCELLED'])(
    'refuses a %s draft with 409',
    async (status) => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow({ status }));
      await expect(s.service.submit(caller, DRAFT)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('moves DRAFT to PENDING and records who submitted', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
    await s.service.submit(caller, DRAFT);
    expect(s.invoices.assertDraftable).toHaveBeenCalled();
    expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalledWith({
      where: { id: DRAFT, status: 'DRAFT' },
      data: {
        submittedById: ME,
        submittedAt: expect.any(Date),
        decisionNote: null,
        decidedById: null,
        decidedAt: null,
        status: 'PENDING',
      },
    });
    expect(s.tx.invoiceDraftChange.create).toHaveBeenCalledWith({
      data: {
        draftId: DRAFT,
        fromStatus: 'DRAFT',
        toStatus: 'PENDING',
        note: null,
        changedById: ME,
      },
    });
  });

  it('a resubmitted REJECTED draft clears the old decision', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'REJECTED' }),
    );
    await s.service.submit(caller, DRAFT);
    const call = s.tx.invoiceDraft.updateMany.mock.calls[0]?.[0];
    expect(call.where).toEqual({ id: DRAFT, status: 'REJECTED' });
    expect(call.data).toMatchObject({
      decisionNote: null,
      decidedById: null,
      decidedAt: null,
    });
    expect(
      s.tx.invoiceDraftChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      fromStatus: 'REJECTED',
      toStatus: 'PENDING',
      note: null,
    });
  });

  it('checks a placement draft with the invoices service and a staffing draft with the staffing service', async () => {
    const p = setup();
    const placement = visibleRow();
    p.prisma.invoiceDraft.findFirst.mockResolvedValue(placement);
    await p.service.submit(caller, DRAFT);
    expect(p.invoices.assertDraftable).toHaveBeenCalledWith(caller, placement);
    expect(p.staffing.assertDraftable).not.toHaveBeenCalled();

    const t = setup();
    t.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({
        kind: 'STAFFING',
        billingMonth: '2026-11',
        joiningIds: [],
        submissionIds: [],
      }),
    );
    await t.service.submit(caller, DRAFT);
    expect(t.staffing.assertDraftable).toHaveBeenCalledWith(
      caller,
      expect.objectContaining({ clientId: CLIENT, month: '2026-11' }),
    );
    expect(t.invoices.assertDraftable).not.toHaveBeenCalled();
  });

  it('a refused check leaves the draft untouched', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
    s.invoices.assertDraftable.mockRejectedValue(
      new BadRequestException('Not billable.'),
    );
    await expect(s.service.submit(caller, DRAFT)).rejects.toThrow(
      BadRequestException,
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a lost race (count 0) is a 409 with no change row and no notice', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
    s.tx.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.submit(caller, DRAFT)).rejects.toThrow(
      new ConflictException(MOVED),
    );
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  describe('the notice to approvers', () => {
    const submitWith = async (
      s: ReturnType<typeof setup>,
      updated: Record<string, unknown> = {},
    ) => {
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
      s.tx.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
        row({ status: 'PENDING', ...updated }),
      );
      await s.service.submit(caller, DRAFT);
    };
    const sent = () => vi.mocked(createNotifications).mock.calls[0]?.[1];

    it('goes to the Owners and the client Manager, never the caller', async () => {
      const s = setup();
      s.tx.user.findMany.mockResolvedValue([
        { id: 'owner' },
        { id: 'm1' },
        { id: ME },
      ]);
      await submitWith(s, { code: 4, joiningIds: ['a'], submissionIds: [] });
      expect(s.tx.client.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: CLIENT },
        select: { managerId: true },
      });
      expect(s.tx.user.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          OR: [{ role: 'BOSS' }, { id: 'm1' }],
        },
        select: { id: true },
      });
      expect(sent()).toEqual([
        {
          userId: 'owner',
          kind: 'INVOICE_APPROVAL_ASKED',
          clientId: CLIENT,
          message:
            'Deepa asked you to approve the invoice draft DRAFT-0004 of Acme (1 candidate).',
        },
        {
          userId: 'm1',
          kind: 'INVOICE_APPROVAL_ASKED',
          clientId: CLIENT,
          message:
            'Deepa asked you to approve the invoice draft DRAFT-0004 of Acme (1 candidate).',
        },
      ]);
    });

    it('says "0 candidates" and "3 candidates" in the plural', async () => {
      const s = setup();
      s.tx.user.findMany.mockResolvedValue([{ id: 'owner' }]);
      await submitWith(s, { joiningIds: [], submissionIds: [] });
      expect(sent()?.[0]?.message).toContain('(0 candidates)');
      vi.mocked(createNotifications).mockClear();
      const t = setup();
      t.tx.user.findMany.mockResolvedValue([{ id: 'owner' }]);
      await submitWith(t, { joiningIds: ['a', 'b'], submissionIds: ['c'] });
      expect(sent()?.[0]?.message).toContain('(3 candidates)');
    });

    it('a staffing draft names its billing month', async () => {
      const s = setup();
      s.tx.user.findMany.mockResolvedValue([{ id: 'owner' }]);
      await submitWith(s, {
        kind: 'STAFFING',
        code: 9,
        billingMonth: '2026-11',
        joiningIds: [],
        submissionIds: [],
      });
      expect(sent()?.[0]?.message).toBe(
        'Deepa asked you to approve the staffing invoice draft DRAFT-0009 of Acme for 2026-11.',
      );
    });

    it('sends nothing to a caller who is the only approver', async () => {
      const s = setup();
      s.tx.user.findMany.mockResolvedValue([{ id: ME }]);
      await submitWith(s);
      expect(sent()).toEqual([]);
    });
  });
});

describe('InvoiceDraftsService.approve and reject', () => {
  const decide = async (
    action: 'approve' | 'reject',
    over: {
      status?: InvoiceDraftStatus;
      note?: string | null;
      submittedBy?: { id: string; name: string } | null;
      submittedById?: string | null;
      who?: ReturnType<typeof as>;
    } = {},
  ) => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({
        status: over.status ?? 'PENDING',
        submittedById: over.submittedById ?? null,
      }),
    );
    s.tx.invoiceDraft.findUniqueOrThrow.mockResolvedValue(
      row({
        status: 'PENDING',
        submittedBy:
          over.submittedBy === undefined
            ? { id: OTHER, name: 'Asha' }
            : over.submittedBy,
      }),
    );
    const who = over.who ?? caller;
    const result =
      action === 'approve'
        ? s.service.approve(who, DRAFT, { note: over.note })
        : s.service.reject(who, DRAFT, { note: over.note ?? '' });
    return { s, result };
  };
  const sent = () => vi.mocked(createNotifications).mock.calls[0]?.[1];

  it('approve moves PENDING to APPROVED with the decision recorded', async () => {
    const { s, result } = await decide('approve', { note: 'OK' });
    await result;
    expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalledWith({
      where: { id: DRAFT, status: 'PENDING' },
      data: {
        decisionNote: 'OK',
        decidedById: ME,
        decidedAt: expect.any(Date),
        status: 'APPROVED',
      },
    });
    expect(s.tx.invoiceDraftChange.create).toHaveBeenCalledWith({
      data: {
        draftId: DRAFT,
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        note: 'OK',
        changedById: ME,
      },
    });
  });

  it('approve without a note stores null', async () => {
    const { s, result } = await decide('approve');
    await result;
    expect(s.tx.invoiceDraft.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      decisionNote: null,
    });
  });

  it('approve tells the submitter in plain words, without the note', async () => {
    const { result } = await decide('approve', { note: 'Fine' });
    await result;
    expect(sent()).toEqual([
      {
        userId: OTHER,
        kind: 'INVOICE_APPROVAL_DECIDED',
        clientId: CLIENT,
        message: 'Deepa approved the invoice draft DRAFT-0002 of Acme.',
      },
    ]);
  });

  it('reject with a note puts the note in the message', async () => {
    const { s, result } = await decide('reject', { note: 'Wrong GST' });
    await result;
    expect(
      s.tx.invoiceDraftChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      fromStatus: 'PENDING',
      toStatus: 'REJECTED',
      note: 'Wrong GST',
    });
    expect(sent()?.[0]?.message).toBe(
      'Deepa rejected the invoice draft DRAFT-0002 of Acme: Wrong GST',
    );
  });

  it('reject with an empty note ends the message with a period', async () => {
    const { result } = await decide('reject', { note: '' });
    await result;
    expect(sent()?.[0]?.message).toBe(
      'Deepa rejected the invoice draft DRAFT-0002 of Acme.',
    );
  });

  it('sends nothing when the submitter decides their own draft or is unknown', async () => {
    const own = await decide('reject', {
      note: 'x',
      submittedBy: { id: ME, name: 'Deepa' },
      submittedById: ME,
    });
    await own.result;
    expect(sent()).toEqual([]);
    vi.mocked(createNotifications).mockClear();
    const none = await decide('approve', { submittedBy: null });
    await none.result;
    expect(sent()).toEqual([]);
  });

  it('blocks the submitter from approving their own draft with 403', async () => {
    const { s, result } = await decide('approve', { submittedById: ME });
    await expect(result).rejects.toThrow(
      new ForbiddenException(
        'You cannot approve an invoice draft you submitted yourself.',
      ),
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks an Owner who submitted the draft too', async () => {
    const { result } = await decide('approve', {
      submittedById: ME,
      who: as('BOSS', ME),
    });
    await expect(result).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets another approver approve a draft someone else submitted', async () => {
    const { s, result } = await decide('approve', { submittedById: OTHER });
    await result;
    expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalled();
  });

  it('lets the submitter reject their own draft', async () => {
    const { s, result } = await decide('reject', {
      note: 'Changed my mind',
      submittedById: ME,
    });
    await result;
    expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalled();
  });

  it.each<InvoiceDraftStatus>([
    'DRAFT',
    'REJECTED',
    'APPROVED',
    'ISSUED',
    'CANCELLED',
  ])('refuses a %s draft with 409', async (status) => {
    const { s, result } = await decide('approve', { status });
    await expect(result).rejects.toBeInstanceOf(ConflictException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses the status sentence of the draft', async () => {
    const { result } = await decide('reject', {
      status: 'APPROVED',
      note: 'x',
    });
    await expect(result).rejects.toThrow(
      new ConflictException('This draft is already approved.'),
    );
  });

  it('answers 404 for an out-of-scope draft', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(
      s.service.approve(as('MANAGER', OTHER), DRAFT, {}),
    ).rejects.toThrow(NotFoundException);
    expect(s.prisma.invoiceDraft.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: DRAFT }, { client: { managerId: OTHER } }],
    });
  });

  it('a lost race is a 409 with no change row and no notice', async () => {
    const { s, result } = await decide('approve');
    s.tx.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(result).rejects.toThrow(new ConflictException(MOVED));
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });
});

describe('InvoiceDraftsService.cancel', () => {
  it.each<InvoiceDraftStatus>(['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'])(
    'cancels a %s draft, guarded on that status',
    async (status) => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow({ status }));
      await s.service.cancel(caller, DRAFT);
      expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalledWith({
        where: { id: DRAFT, status },
        data: { status: 'CANCELLED' },
      });
      expect(s.tx.invoiceDraftChange.create).toHaveBeenCalledWith({
        data: {
          draftId: DRAFT,
          fromStatus: status,
          toStatus: 'CANCELLED',
          note: null,
          changedById: ME,
        },
      });
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it.each<[InvoiceDraftStatus, string]>([
    ['ISSUED', 'This draft is already issued.'],
    ['CANCELLED', 'This draft was cancelled.'],
  ])('refuses a %s draft with 409', async (status, message) => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow({ status }));
    await expect(s.service.cancel(caller, DRAFT)).rejects.toThrow(
      new ConflictException(message),
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for an out-of-scope draft and takes no step', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(s.service.cancel(caller, DRAFT)).rejects.toThrow(
      NotFoundException,
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a lost race is a 409', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow());
    s.tx.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.cancel(caller, DRAFT)).rejects.toThrow(
      new ConflictException(MOVED),
    );
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
  });
});

describe('InvoiceDraftsService.issue', () => {
  const INVOICE = { id: 'inv-1', number: 'INV-1' };

  /** Makes `raise` run the draft's step the way the real raise does, then answer. */
  const raising = (
    s: ReturnType<typeof setup>,
    which: 'invoices' | 'staffing',
  ) =>
    s[which].raise.mockImplementation(
      async (
        _caller: unknown,
        _body: unknown,
        _now: unknown,
        step: (t: typeof s.tx, id: string) => Promise<void>,
      ) => {
        await step(s.tx, 'inv-1');
        return INVOICE;
      },
    );

  it('answers 404 for an out-of-scope draft', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(null);
    await expect(s.service.issue(caller, DRAFT, {})).rejects.toThrow(
      NotFoundException,
    );
    expect(s.invoices.raise).not.toHaveBeenCalled();
  });

  it.each<InvoiceDraftStatus>([
    'DRAFT',
    'PENDING',
    'REJECTED',
    'ISSUED',
    'CANCELLED',
  ])('refuses a %s draft with 409 and raises nothing', async (status) => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(visibleRow({ status }));
    await expect(s.service.issue(caller, DRAFT, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(s.invoices.raise).not.toHaveBeenCalled();
    expect(s.staffing.raise).not.toHaveBeenCalled();
  });

  it('raises a placement invoice with undefined for empty lists and the stored date', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({
        status: 'APPROVED',
        joiningIds: [],
        submissionIds: ['s1'],
        dueDate: new Date('2026-12-31T00:00:00.000Z'),
        notes: 'n',
      }),
    );
    raising(s, 'invoices');
    const out = await s.service.issue(caller, DRAFT, {
      overrideReason: 'Client asked',
    });
    expect(out).toBe(INVOICE);
    expect(s.invoices.raise).toHaveBeenCalledWith(
      caller,
      {
        clientId: CLIENT,
        joiningIds: undefined,
        submissionIds: ['s1'],
        invoiceDate: '2026-12-01',
        dueDate: '2026-12-31',
        notes: 'n',
        overrideReason: 'Client asked',
      },
      expect.any(Date),
      expect.any(Function),
    );
    expect(s.staffing.raise).not.toHaveBeenCalled();
  });

  it('passes candidates through and no dates when the draft has none', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({
        status: 'APPROVED',
        invoiceDate: null,
        joiningIds: ['j1', 'j2'],
        submissionIds: [],
      }),
    );
    raising(s, 'invoices');
    await s.service.issue(caller, DRAFT, {});
    expect(s.invoices.raise.mock.calls[0]?.[1]).toMatchObject({
      joiningIds: ['j1', 'j2'],
      submissionIds: undefined,
      invoiceDate: null,
      dueDate: null,
      overrideReason: undefined,
    });
  });

  it('moves the draft to ISSUED and links the invoice inside the raise', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'APPROVED' }),
    );
    raising(s, 'invoices');
    await s.service.issue(caller, DRAFT, {});
    expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalledWith({
      where: { id: DRAFT, status: 'APPROVED' },
      data: { status: 'ISSUED', invoiceId: 'inv-1' },
    });
    expect(s.tx.invoiceDraftChange.create).toHaveBeenCalledWith({
      data: {
        draftId: DRAFT,
        fromStatus: 'APPROVED',
        toStatus: 'ISSUED',
        changedById: ME,
      },
    });
  });

  it('a draft that moved meanwhile is a 409 inside the raise and writes no change row', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'APPROVED' }),
    );
    s.tx.invoiceDraft.updateMany.mockResolvedValue({ count: 0 });
    raising(s, 'invoices');
    await expect(s.service.issue(caller, DRAFT, {})).rejects.toThrow(
      new ConflictException(MOVED),
    );
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
  });

  it('passes the confirmation to bill a replacement on to the raise (T-2506)', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'APPROVED' }),
    );
    raising(s, 'invoices');
    await s.service.issue(caller, DRAFT, { confirmReplacementBilling: true });
    expect(s.invoices.raise.mock.calls[0]?.[1]).toMatchObject({
      confirmReplacementBilling: true,
    });
  });

  it('a replacement not confirmed is the raise 409 unchanged, and the draft stays APPROVED (T-2506)', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'APPROVED' }),
    );
    const refusal = new ConflictException({
      message: 'Deepa 2 is a replacement.',
      code: 'REPLACEMENT_ALREADY_BILLED',
    });
    s.invoices.raise.mockRejectedValue(refusal);
    await expect(s.service.issue(caller, DRAFT, {})).rejects.toBe(refusal);
    expect(s.invoices.raise.mock.calls[0]?.[1]).toMatchObject({
      confirmReplacementBilling: undefined,
    });
    expect(s.tx.invoiceDraft.updateMany).not.toHaveBeenCalled();
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
  });

  it('a refused placement raise leaves the draft alone', async () => {
    const s = setup();
    s.prisma.invoiceDraft.findFirst.mockResolvedValue(
      visibleRow({ status: 'APPROVED' }),
    );
    const refusal = new BadRequestException('Not eligible.');
    s.invoices.raise.mockRejectedValue(refusal);
    await expect(s.service.issue(caller, DRAFT, {})).rejects.toBe(refusal);
    expect(s.tx.invoiceDraft.updateMany).not.toHaveBeenCalled();
    expect(s.tx.invoiceDraftChange.create).not.toHaveBeenCalled();
  });

  describe('a staffing draft', () => {
    const approved = (over: Record<string, unknown> = {}) =>
      visibleRow({
        status: 'APPROVED',
        kind: 'STAFFING',
        billingMonth: '2026-11',
        site: 'Pune',
        adjustments: [{ description: 'Credit', amountPaise: -100 }],
        extraIds: ['e1'],
        joiningIds: [],
        submissionIds: [],
        ...over,
      });

    it('raises the month with the stored adjustments and extras', async () => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(approved());
      raising(s, 'staffing');
      const out = await s.service.issue(caller, DRAFT, {});
      expect(out).toBe(INVOICE);
      expect(s.staffing.raise).toHaveBeenCalledWith(
        caller,
        {
          clientId: CLIENT,
          month: '2026-11',
          site: 'Pune',
          invoiceDate: '2026-12-01',
          dueDate: null,
          notes: null,
          adjustments: [{ description: 'Credit', amountPaise: -100 }],
          extraIds: ['e1'],
        },
        expect.any(Date),
        expect.any(Function),
      );
      expect(s.invoices.raise).not.toHaveBeenCalled();
      expect(s.tx.invoiceDraft.updateMany).toHaveBeenCalledWith({
        where: { id: DRAFT, status: 'APPROVED' },
        data: { status: 'ISSUED', invoiceId: 'inv-1' },
      });
    });

    it('turns a refusal of the raise into a 409 with the same sentence', async () => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(approved());
      s.staffing.raise.mockRejectedValue(
        new BadRequestException('Amount already billed.'),
      );
      const error: unknown = await s.service
        .issue(caller, DRAFT, {})
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        'Amount already billed.',
      );
    });

    it('lets a 404 and any other error through unchanged', async () => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(approved());
      const notFound = new NotFoundException('Client gone.');
      s.staffing.raise.mockRejectedValue(notFound);
      await expect(s.service.issue(caller, DRAFT, {})).rejects.toBe(notFound);
      const boom = new Error('db down');
      s.staffing.raise.mockRejectedValue(boom);
      await expect(s.service.issue(caller, DRAFT, {})).rejects.toBe(boom);
    });

    it('tolerates a missing month and non-list adjustments', async () => {
      const s = setup();
      s.prisma.invoiceDraft.findFirst.mockResolvedValue(
        approved({ billingMonth: null, adjustments: null }),
      );
      raising(s, 'staffing');
      await s.service.issue(caller, DRAFT, {});
      expect(s.staffing.raise.mock.calls[0]?.[1]).toMatchObject({
        month: '',
        adjustments: [],
      });
    });
  });
});
