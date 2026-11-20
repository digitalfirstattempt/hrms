import type { PrismaService } from '../prisma/prisma.service.js';
import {
  OverdueInvoiceNoticesService,
  overdueMessage,
  unnoticedOverdue,
} from './overdue-invoice-notices.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 10:00 India time.
const NOW = new Date('2026-11-10T04:30:00Z');
const fields = {} as never;

describe('overdueMessage', () => {
  it('counts the days since the due date', () => {
    expect(
      overdueMessage(
        'FA/26-27/0001',
        'Deepa Textiles',
        '2026-11-07',
        '2026-11-10',
      ),
    ).toBe('Invoice FA/26-27/0001 of Deepa Textiles is 3 days overdue.');
  });

  it('says day for one', () => {
    expect(
      overdueMessage(
        'FA/26-27/0001',
        'Deepa Textiles',
        '2026-11-09',
        '2026-11-10',
      ),
    ).toContain('is 1 day overdue');
  });
});

describe('unnoticedOverdue', () => {
  it('tells Accounts and a Manager only', () => {
    expect(
      unnoticedOverdue(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'ACCOUNTS',
        },
        '2026-11-10',
        fields,
      ),
    ).not.toBeNull();
    expect(
      unnoticedOverdue(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'MANAGER',
        },
        '2026-11-10',
        fields,
      ),
    ).not.toBeNull();
    for (const role of ['BOSS', 'TL', 'RECRUITER'] as const) {
      expect(
        unnoticedOverdue(
          { agencyId: '00000000-0000-4000-8000-000000000001', id: id(1), role },
          '2026-11-10',
          fields,
        ),
      ).toBeNull();
    }
  });

  it('asks for issued, unsettled invoices due before today that the caller has no notice for', () => {
    const where = JSON.stringify(
      unnoticedOverdue(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'ACCOUNTS',
        },
        '2026-11-10',
        fields,
      ),
    );
    expect(where).toContain('"status":"ISSUED"');
    expect(where).toContain('"dueDate":{"lt":"2026-11-10T00:00:00.000Z"}');
    expect(where).toContain(
      `"none":{"userId":"${id(1)}","kind":"INVOICE_OVERDUE"}`,
    );
  });
});

describe('OverdueInvoiceNoticesService.raiseFor', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let createMany: ReturnType<typeof vi.fn>;
  let muted: string[];
  let service: OverdueInvoiceNoticesService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    muted = [];
    findMany = vi.fn().mockResolvedValue([
      {
        id: id(10),
        number: 'FA/26-27/0001',
        clientName: 'Deepa Textiles',
        dueDate: new Date('2026-11-07T00:00:00Z'),
      },
    ]);
    createMany = vi.fn().mockResolvedValue({ count: 1 });
    service = new OverdueInvoiceNoticesService({
      invoice: { findMany, fields: {} },
      notification: { createMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findUnique: vi
          .fn()
          .mockImplementation(() => ({ mutedNotificationKinds: muted })),
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: id(1), mutedNotificationKinds: muted }]),
      },
    } as unknown as PrismaService);
  });

  afterEach(() => vi.useRealTimers());

  it('writes one notice per overdue invoice, once', async () => {
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'ACCOUNTS',
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: id(1),
          kind: 'INVOICE_OVERDUE',
          invoiceId: id(10),
          message: 'Invoice FA/26-27/0001 of Deepa Textiles is 3 days overdue.',
        },
      ],
      skipDuplicates: true,
    });
  });

  it('does nothing for a role that is not told', async () => {
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('does not read invoices when the person muted the kind', async () => {
    muted = ['INVOICE_OVERDUE'];
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'MANAGER',
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('writes nothing when nothing is overdue', async () => {
    findMany.mockResolvedValueOnce([]);
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'MANAGER',
    });
    expect(createMany).not.toHaveBeenCalled();
  });
});
