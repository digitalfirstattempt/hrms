import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListWriteOffsQuery } from './dto/list-write-offs.query.js';
import { WriteOffsService } from './write-offs.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const MANAGER = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';
const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const WRITE_OFF = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({
  agencyId: AGENCY,
  id: ME,
  name: 'Deepa Me',
  role,
});
const query = (extra: Partial<ListWriteOffsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ListWriteOffsQuery;
const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });

type Fn = ReturnType<typeof vi.fn>;

const lockedInvoice = (extra: Record<string, unknown> = {}) => ({
  number: 'INV-0009',
  clientName: 'Deepa Textiles',
  status: 'ISSUED',
  totalPaise: 100000,
  settledPaise: 40000,
  ...extra,
});

const writeOffRow = (extra: Record<string, unknown> = {}) => ({
  id: WRITE_OFF,
  invoiceId: INVOICE,
  amountPaise: 60000,
  reason: 'Client dispute',
  status: 'PENDING',
  createdAt: new Date('2026-12-01T05:00:00Z'),
  decisionNote: null,
  decidedAt: null,
  requestedBy: { id: OTHER, name: 'Deepa Asker' },
  decidedBy: null,
  invoice: {
    number: 'INV-0009',
    clientId: 'client-1',
    clientName: 'Deepa Textiles',
    status: 'ISSUED',
    totalPaise: 100000,
    settledPaise: 40000,
  },
  ...extra,
});

describe('WriteOffsService', () => {
  let tx: {
    $queryRaw: Fn;
    invoice: { findFirst: Fn; findUniqueOrThrow: Fn; update: Fn; count: Fn };
    user: { findMany: Fn };
    invoiceWriteOff: {
      findMany: Fn;
      count: Fn;
      aggregate: Fn;
      findFirst: Fn;
      create: Fn;
      updateMany: Fn;
      findUniqueOrThrow: Fn;
    };
    invoiceWriteOffChange: { create: Fn };
    $transaction: Fn;
  };
  let service: WriteOffsService;

  beforeEach(() => {
    vi.mocked(createNotifications).mockReset().mockResolvedValue(0);
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([lockedInvoice()]),
      invoice: {
        findFirst: vi.fn().mockResolvedValue({ id: INVOICE }),
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({
            clientId: 'client-1',
            client: { managerId: MANAGER },
          }),
        update: vi.fn().mockResolvedValue({}),
        count: vi.fn().mockResolvedValue(0),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      invoiceWriteOff: {
        findMany: vi.fn().mockResolvedValue([writeOffRow()]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({
          _count: { _all: 2 },
          _sum: { amountPaise: 250000 },
        }),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(writeOffRow()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(writeOffRow()),
      },
      invoiceWriteOffChange: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(),
    };
    tx.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    service = new WriteOffsService(tx as unknown as PrismaService);
  });

  describe('list', () => {
    it('scopes rows through the invoice and reads inside a repeatable-read transaction', async () => {
      await service.list(as('MANAGER'), query());
      expect(tx.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        READ_TRANSACTION,
      );
      const base = { AND: [{ invoice: invoiceScope(as('MANAGER')) }] };
      expect(tx.invoiceWriteOff.findMany.mock.calls[0][0].where).toEqual(base);
      expect(tx.invoiceWriteOff.count).toHaveBeenCalledWith({ where: base });
      expect(invoiceScope(as('MANAGER'))).toEqual({
        client: { managerId: ME },
      });
    });

    it('computes the pending and approved totals over the base filter, not the status filter', async () => {
      await service.list(as('BOSS'), query({ status: 'PENDING' }));
      const base = { AND: [{ invoice: invoiceScope(as('BOSS')) }] };
      expect(tx.invoiceWriteOff.findMany.mock.calls[0][0].where).toEqual({
        AND: [base, { status: 'PENDING' }],
      });
      expect(tx.invoiceWriteOff.aggregate).toHaveBeenNthCalledWith(1, {
        where: { AND: [base, { status: 'PENDING' }] },
        _count: { _all: true },
        _sum: { amountPaise: true },
      });
      expect(tx.invoiceWriteOff.aggregate).toHaveBeenNthCalledWith(2, {
        where: { AND: [base, { status: 'APPROVED' }] },
        _sum: { amountPaise: true },
      });
    });

    it('filters by invoice and by client name or number', async () => {
      await service.list(as('BOSS'), query({ invoiceId: INVOICE, q: 'Acme' }));
      const contains = { contains: 'Acme', mode: 'insensitive' };
      expect(tx.invoiceWriteOff.findMany.mock.calls[0][0].where.AND).toEqual([
        { invoice: invoiceScope(as('BOSS')) },
        { invoiceId: INVOICE },
        { invoice: { OR: [{ clientName: contains }, { number: contains }] } },
      ]);
    });

    it('pages, orders newest first and shapes rows with the outstanding amount', async () => {
      const page = await service.list(
        as('BOSS'),
        query({ page: 2, pageSize: 5 }),
      );
      expect(tx.invoiceWriteOff.findMany.mock.calls[0][0]).toMatchObject({
        skip: 5,
        take: 5,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
      expect(page).toMatchObject({
        total: 1,
        page: 2,
        pageSize: 5,
        pendingCount: 2,
        pendingPaise: 250000,
        approvedPaise: 250000,
      });
      expect(page.items[0]).toMatchObject({
        id: WRITE_OFF,
        number: 'INV-0009',
        clientId: 'client-1',
        clientName: 'Deepa Textiles',
        outstandingPaise: 60000,
        createdAt: '2026-12-01T05:00:00.000Z',
        decidedAt: null,
      });
      expect(page.items[0]).not.toHaveProperty('invoice');
    });

    it('defaults every total to zero with no rows, and shows a void invoice owing nothing', async () => {
      tx.invoiceWriteOff.findMany.mockResolvedValue([
        writeOffRow({
          decidedAt: new Date('2026-12-02T05:00:00Z'),
          invoice: { ...writeOffRow().invoice, status: 'VOID' },
        }),
      ]);
      tx.invoiceWriteOff.aggregate.mockResolvedValue({
        _count: { _all: 0 },
        _sum: { amountPaise: null },
      });
      const page = await service.list(as('BOSS'), query());
      expect(page).toMatchObject({
        pendingCount: 0,
        pendingPaise: 0,
        approvedPaise: 0,
      });
      expect(page.items[0].outstandingPaise).toBe(0);
      expect(page.items[0].decidedAt).toBe('2026-12-02T05:00:00.000Z');
    });
  });

  describe('request', () => {
    const dto = {
      invoiceId: INVOICE,
      amountPaise: 60000,
      reason: 'Client dispute',
    } as never;

    it('is a 404 for an invoice outside the scope, before any lock', async () => {
      tx.invoice.findFirst.mockResolvedValue(null);
      await expect(service.request(as('MANAGER'), dto)).rejects.toThrow(
        new NotFoundException('This invoice was not found.'),
      );
      expect(tx.invoice.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: INVOICE }, invoiceScope(as('MANAGER'))] },
        select: { id: true },
      });
      expect(tx.$transaction).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('is a 404 when the invoice vanished before the lock', async () => {
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.request(as('BOSS'), dto)).rejects.toThrow(
        new NotFoundException('This invoice was not found.'),
      );
    });

    it('re-checks scope under the lock and is a 404 when it no longer holds', async () => {
      tx.invoice.findFirst
        .mockResolvedValueOnce({ id: INVOICE })
        .mockResolvedValueOnce(null);
      await expect(service.request(as('MANAGER'), dto)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.invoiceWriteOff.create).not.toHaveBeenCalled();
    });

    it('refuses a void invoice (409)', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ status: 'VOID' })]);
      await expect(service.request(as('BOSS'), dto)).rejects.toThrow(
        new ConflictException('INV-0009 is void.'),
      );
      expect(tx.invoiceWriteOff.create).not.toHaveBeenCalled();
    });

    it('refuses a fully paid invoice (409)', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ settledPaise: 100000 })]);
      await expect(service.request(as('BOSS'), dto)).rejects.toThrow(
        new ConflictException('INV-0009 is paid in full.'),
      );
    });

    it('refuses one paisa more than is owed (400) with the owed amount in rupees', async () => {
      await expect(
        service.request(as('BOSS'), {
          ...(dto as object),
          amountPaise: 60001,
        } as never),
      ).rejects.toThrow(
        new BadRequestException(
          `The write-off can not be more than the ${formatRupees(60000)} INV-0009 still owes.`,
        ),
      );
      expect(tx.invoiceWriteOff.create).not.toHaveBeenCalled();
    });

    it('accepts exactly what is owed', async () => {
      await expect(service.request(as('BOSS'), dto)).resolves.toMatchObject({
        id: WRITE_OFF,
      });
    });

    it('refuses an invoice with a live dispute (409) before any write', async () => {
      tx.invoice.count.mockResolvedValue(1);
      await expect(service.request(as('MANAGER'), dto)).rejects.toThrow(
        new ConflictException(
          'INV-0009 is disputed. It can not be written off until the dispute ends.',
        ),
      );
      expect(tx.invoice.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: INVOICE },
            expect.objectContaining({ billingDisputes: expect.anything() }),
          ],
        },
      });
      expect(tx.invoiceWriteOff.create).not.toHaveBeenCalled();
    });

    it('refuses a second pending write-off on the invoice (409)', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue({ id: 'other' });
      await expect(service.request(as('BOSS'), dto)).rejects.toThrow(
        new ConflictException(
          'INV-0009 already has a write-off waiting for a decision.',
        ),
      );
      expect(tx.invoiceWriteOff.findFirst).toHaveBeenCalledWith({
        where: { invoiceId: INVOICE, status: 'PENDING' },
        select: { id: true },
      });
    });

    it('answers a racing unique violation with the same 409 sentence', async () => {
      tx.invoiceWriteOff.create.mockRejectedValue(uniqueViolation());
      await expect(service.request(as('BOSS'), dto)).rejects.toThrow(
        new ConflictException(
          'This invoice already has a write-off waiting for a decision.',
        ),
      );
    });

    it('rethrows any other error unchanged', async () => {
      const failure = new Error('connection lost');
      tx.invoiceWriteOff.create.mockRejectedValue(failure);
      await expect(service.request(as('BOSS'), dto)).rejects.toBe(failure);
    });

    it('creates the record with the caller as requester and its first change row', async () => {
      await service.request(as('MANAGER'), dto);
      expect(tx.invoiceWriteOff.create.mock.calls[0][0].data).toEqual({
        invoiceId: INVOICE,
        amountPaise: 60000,
        reason: 'Client dispute',
        requestedById: ME,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'PENDING',
            note: 'Client dispute',
            changedById: ME,
          },
        },
      });
    });

    it('tells the Owners and the client’s Manager, never the caller', async () => {
      tx.user.findMany.mockResolvedValue([
        { id: ME },
        { id: OTHER },
        { id: MANAGER },
      ]);
      await service.request(as('BOSS'), dto);
      expect(tx.user.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          OR: [{ role: 'BOSS' }, { id: MANAGER }],
        },
        select: { id: true },
      });
      const message = `Deepa Me asked to write off ${formatRupees(60000)} on invoice INV-0009 of Deepa Textiles.`;
      expect(createNotifications).toHaveBeenCalledWith(tx, [
        {
          userId: OTHER,
          kind: 'WRITE_OFF_ASKED',
          clientId: 'client-1',
          message,
        },
        {
          userId: MANAGER,
          kind: 'WRITE_OFF_ASKED',
          clientId: 'client-1',
          message,
        },
      ]);
    });
  });

  describe('deciding', () => {
    const found = (extra: Record<string, unknown> = {}) => ({
      id: WRITE_OFF,
      invoiceId: INVOICE,
      amountPaise: 60000,
      requestedById: OTHER,
      ...extra,
    });
    beforeEach(() => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue(found());
    });

    it('is a 404 for a write-off whose invoice is outside the scope', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue(null);
      await expect(
        service.approve(as('MANAGER'), WRITE_OFF, {} as never),
      ).rejects.toThrow(new NotFoundException('This write-off was not found.'));
      expect(tx.invoiceWriteOff.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: WRITE_OFF }, { invoice: invoiceScope(as('MANAGER')) }],
        },
        select: {
          id: true,
          invoiceId: true,
          amountPaise: true,
          requestedById: true,
        },
      });
      expect(tx.$transaction).not.toHaveBeenCalled();
    });

    it.each<Role>(['MANAGER', 'ACCOUNTS', 'TL'])(
      'refuses a %s deciding a write-off they asked for (403)',
      async (role) => {
        tx.invoiceWriteOff.findFirst.mockResolvedValue(
          found({ requestedById: ME }),
        );
        await expect(
          service.approve(as(role), WRITE_OFF, {} as never),
        ).rejects.toThrow(
          new ForbiddenException(
            'You can not decide a write-off you asked for.',
          ),
        );
        await expect(
          service.reject(as(role), WRITE_OFF, { note: 'no' } as never),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(tx.$transaction).not.toHaveBeenCalled();
      },
    );

    it('lets the Owner approve their own request', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue(
        found({ requestedById: ME }),
      );
      tx.invoiceWriteOff.findUniqueOrThrow.mockResolvedValue(
        writeOffRow({
          status: 'APPROVED',
          requestedBy: { id: ME, name: 'Deepa Me' },
        }),
      );
      await service.approve(as('BOSS'), WRITE_OFF, {} as never);
      expect(tx.invoiceWriteOff.updateMany).toHaveBeenCalled();
      // No self-notification: the list is empty.
      expect(createNotifications).toHaveBeenCalledWith(tx, []);
    });

    it('approves: guarded update, invoice settled and offset, change row, requester told', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ settledPaise: 20000 })]);
      await service.approve(as('MANAGER'), WRITE_OFF, {
        note: 'Agreed',
      } as never);
      expect(tx.invoiceWriteOff.updateMany).toHaveBeenCalledWith({
        where: { id: WRITE_OFF, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          decisionNote: 'Agreed',
          decidedById: ME,
          decidedAt: expect.any(Date),
        },
      });
      expect(tx.invoice.update).toHaveBeenCalledWith({
        where: { id: INVOICE },
        data: {
          settledPaise: { increment: 60000 },
          offsetPaise: { increment: 60000 },
        },
      });
      expect(tx.invoiceWriteOffChange.create).toHaveBeenCalledWith({
        data: {
          writeOffId: WRITE_OFF,
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          note: 'Agreed',
          changedById: ME,
        },
      });
      expect(createNotifications).toHaveBeenCalledWith(tx, [
        {
          userId: OTHER,
          kind: 'WRITE_OFF_DECIDED',
          clientId: 'client-1',
          message: `Deepa Me approved the write-off of ${formatRupees(60000)} on invoice INV-0009 of Deepa Textiles.`,
        },
      ]);
    });

    it('stores a missing approval note as null', async () => {
      await service.approve(as('BOSS'), WRITE_OFF, {} as never);
      expect(
        tx.invoiceWriteOff.updateMany.mock.calls[0][0].data.decisionNote,
      ).toBeNull();
    });

    it('approves exactly what is still owed', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ settledPaise: 40000 })]);
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).resolves.toBeDefined();
    });

    it('refuses when the invoice now owes less than the write-off (409), writing no invoice change', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ settledPaise: 50000 })]);
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).rejects.toThrow(
        new ConflictException(
          `INV-0009 owes only ${formatRupees(50000)} now, less than this write-off. Reject it and ask again.`,
        ),
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
      expect(tx.invoiceWriteOffChange.create).not.toHaveBeenCalled();
    });

    it('refuses to approve while a dispute is live (409), writing no invoice change', async () => {
      tx.invoice.count.mockResolvedValue(1);
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).rejects.toThrow(
        new ConflictException(
          'INV-0009 is disputed. It can not be written off until the dispute ends.',
        ),
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
      expect(tx.invoiceWriteOffChange.create).not.toHaveBeenCalled();
    });

    it('rejects despite a live dispute', async () => {
      tx.invoice.count.mockResolvedValue(1);
      await service.reject(as('BOSS'), WRITE_OFF, { note: 'No' } as never);
      expect(tx.invoice.count).not.toHaveBeenCalled();
    });

    it('reports already decided, not void, when approve loses the race on a void invoice', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ status: 'VOID' })]);
      tx.invoiceWriteOff.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).rejects.toThrow(
        new ConflictException('This write-off is already decided.'),
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
    });

    it('refuses to approve against a void invoice and says to reject (409)', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ status: 'VOID' })]);
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).rejects.toThrow(
        new ConflictException('INV-0009 is void; reject this write-off.'),
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
    });

    it('is a 409 and writes nothing when it was decided meanwhile', async () => {
      tx.invoiceWriteOff.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.approve(as('BOSS'), WRITE_OFF, {} as never),
      ).rejects.toThrow(
        new ConflictException('This write-off is already decided.'),
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
      expect(tx.invoiceWriteOffChange.create).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    });

    it('rejects with the note, no settlement, and a rejected notice', async () => {
      await service.reject(as('MANAGER'), WRITE_OFF, {
        note: 'Not agreed',
      } as never);
      expect(tx.invoiceWriteOff.updateMany.mock.calls[0][0].data).toMatchObject(
        {
          status: 'REJECTED',
          decisionNote: 'Not agreed',
        },
      );
      expect(tx.invoice.update).not.toHaveBeenCalled();
      expect(
        tx.invoiceWriteOffChange.create.mock.calls[0][0].data,
      ).toMatchObject({
        toStatus: 'REJECTED',
        note: 'Not agreed',
      });
      const [, notices] = vi.mocked(createNotifications).mock
        .calls[0] as unknown as [
        unknown,
        { userId: string; message: string }[],
      ];
      expect(notices).toHaveLength(1);
      expect(notices[0].userId).toBe(OTHER);
      expect(notices[0].message).toContain('rejected');
    });

    it('rejects a void invoice’s write-off without the void check', async () => {
      tx.$queryRaw.mockResolvedValue([lockedInvoice({ status: 'VOID' })]);
      await expect(
        service.reject(as('BOSS'), WRITE_OFF, { note: 'void' } as never),
      ).resolves.toBeDefined();
    });
  });

  describe('cancel', () => {
    it('is a 404 outside the scope, not a 403', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue(null);
      await expect(service.cancel(as('MANAGER'), WRITE_OFF)).rejects.toThrow(
        new NotFoundException('This write-off was not found.'),
      );
    });

    it('is a 403 for anyone but the requester, the Owner included', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue({
        id: WRITE_OFF,
        invoiceId: INVOICE,
        amountPaise: 60000,
        requestedById: OTHER,
      });
      await expect(service.cancel(as('BOSS'), WRITE_OFF)).rejects.toThrow(
        new ForbiddenException(
          'Only the person who asked can cancel a write-off.',
        ),
      );
      expect(tx.$transaction).not.toHaveBeenCalled();
    });

    it('cancels for the requester: no settlement and no notification', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue({
        id: WRITE_OFF,
        invoiceId: INVOICE,
        amountPaise: 60000,
        requestedById: ME,
      });
      await service.cancel(as('MANAGER'), WRITE_OFF);
      expect(tx.invoiceWriteOff.updateMany).toHaveBeenCalledWith({
        where: { id: WRITE_OFF, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          decisionNote: null,
          decidedById: ME,
          decidedAt: expect.any(Date),
        },
      });
      expect(tx.invoice.update).not.toHaveBeenCalled();
      expect(
        tx.invoiceWriteOffChange.create.mock.calls[0][0].data,
      ).toMatchObject({
        fromStatus: 'PENDING',
        toStatus: 'CANCELLED',
        note: null,
      });
      expect(createNotifications).not.toHaveBeenCalled();
    });

    it('is a 409 when it was already decided', async () => {
      tx.invoiceWriteOff.findFirst.mockResolvedValue({
        id: WRITE_OFF,
        invoiceId: INVOICE,
        amountPaise: 60000,
        requestedById: ME,
      });
      tx.invoiceWriteOff.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.cancel(as('MANAGER'), WRITE_OFF)).rejects.toThrow(
        new ConflictException('This write-off is already decided.'),
      );
    });
  });
});
