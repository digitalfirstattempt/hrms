import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';
import {
  PlatformInvoiceNoticesService,
  platformInvoiceNoticeKey,
} from './platform-invoice-notices.service.js';
import {
  platformInvoiceIssuedMessage,
  platformInvoiceMail,
  platformInvoiceOverdueMessage,
} from './platform-invoice-mail.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');

const INVOICE: PlatformInvoiceResponse = {
  id: 'inv-1',
  code: 1,
  number: 'SUB/26-27/0001',
  agencyId: AGENCY,
  agencyName: 'Deepa Staffing',
  planName: 'Growth',
  interval: 'MONTHLY',
  periodStart: '2026-11-01T00:00:00.000Z',
  periodEnd: '2026-12-01T00:00:00.000Z',
  invoiceDate: '2026-11-11',
  dueDate: '2026-11-26',
  sellerName: 'First Attempt',
  sellerGstin: '27AAPFU0939F1ZV',
  sellerAddress: '12 Test Road, Pune',
  sellerPan: 'AAPFU0939F',
  sacCode: '998431',
  placeOfSupply: 'Maharashtra (27)',
  buyerName: 'Deepa Staffing',
  buyerGstin: null,
  buyerAddress: null,
  interState: false,
  subtotalPaise: 100000,
  gstRatePercent: 18,
  cgstPaise: 9000,
  sgstPaise: 9000,
  igstPaise: 0,
  totalPaise: 118000,
  totalInWords: 'Rupees One Thousand One Hundred Eighty Only',
  status: 'ISSUED',
  standing: 'OPEN',
  paidPaise: 0,
  outstandingPaise: 118000,
  voidedAt: null,
  voidReason: null,
  issuedAt: '2026-11-11T05:00:00.000Z',
  issuedByName: 'Deepa',
};

const OWNERS = [
  { id: 'o1', name: 'Deepa', email: 'deepa@example.com' },
  { id: 'o2', name: 'Meera', email: 'meera@example.com' },
];

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { findMany: vi.fn().mockResolvedValue(OWNERS) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('https://app.example.com'),
  };
  const service = new PlatformInvoiceNoticesService(
    db as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
  );
  return { db, mail, service };
}

describe('platform invoice wording', () => {
  it('words the bell notices with the number, the amount and the due day', () => {
    expect(platformInvoiceIssuedMessage(INVOICE)).toContain('SUB/26-27/0001');
    expect(platformInvoiceIssuedMessage(INVOICE)).toContain('26 Nov 2026');
    expect(
      platformInvoiceOverdueMessage({
        number: 'N',
        totalPaise: 5000,
        dueDate: '2026-11-10',
      }),
    ).toMatch(/was due on 10 Nov 2026 and is not paid/);
  });

  it('mails the Owner with the invoice PDF attached and a link to the billing page', () => {
    const mail = platformInvoiceMail({
      to: 'deepa@example.com',
      ownerName: 'Deepa',
      invoice: INVOICE,
      link: 'https://app.example.com/plan-billing',
    });
    expect(mail.subject).toBe('Invoice SUB/26-27/0001 for Deepa Staffing');
    expect(mail.text).toContain('Hello Deepa,');
    expect(mail.text).toContain('https://app.example.com/plan-billing');
    expect(mail.attachments?.[0]).toMatchObject({
      contentType: 'application/pdf',
    });
    expect(Buffer.isBuffer(mail.attachments?.[0]?.content)).toBe(true);
  });

  it('keys a notice by kind and invoice so each is told once', () => {
    expect(platformInvoiceNoticeKey('ISSUED', 'inv-1')).toBe(
      'platform-invoice:ISSUED:inv-1',
    );
    expect(platformInvoiceNoticeKey('OVERDUE', 'inv-1')).not.toBe(
      platformInvoiceNoticeKey('ISSUED', 'inv-1'),
    );
  });
});

describe('PlatformInvoiceNoticesService.issued', () => {
  it('writes a bell row per Owner and mails each Owner once', async () => {
    const { db, mail, service } = setup();
    await service.issued(INVOICE);
    const rows = (
      db.notification.createMany.mock.calls[0]![0] as {
        data: { userId: string; kind: string; documentKey: string }[];
      }
    ).data;
    expect(rows.map((r) => r.userId)).toEqual(['o1', 'o2']);
    expect(rows[0]).toMatchObject({
      kind: 'PLATFORM_INVOICE_ISSUED',
      documentKey: 'platform-invoice:ISSUED:inv-1',
    });
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, role: 'BOSS', archivedAt: null },
      }),
    );
  });

  it('never tells the platform agency about its own invoice', async () => {
    const { db, mail, service } = setup();
    await service.issued({ ...INVOICE, agencyId: PLATFORM_AGENCY_ID });
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('mails nothing when every bell row already existed (a repeat issue call)', async () => {
    const { db, mail, service } = setup();
    db.notification.createMany.mockResolvedValue({ count: 0 });
    await service.issued(INVOICE);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('keeps going when one mail fails, and never throws when everything fails', async () => {
    const one = setup();
    one.mail.send.mockRejectedValueOnce(new Error('smtp down'));
    await one.service.issued(INVOICE);
    expect(one.mail.send).toHaveBeenCalledTimes(2);

    const all = setup();
    all.db.user.findMany.mockRejectedValue(new TypeError('db down'));
    await expect(all.service.issued(INVOICE)).resolves.toBeUndefined();
  });
});

describe('PlatformInvoiceNoticesService.overdueDue', () => {
  it('tells nobody when no invoice is overdue', async () => {
    const { db, service } = setup();
    await expect(service.overdueDue(NOW)).resolves.toEqual({ told: 0 });
    expect(db.notification.createMany).not.toHaveBeenCalled();
  });

  it('tells the Owners of each overdue invoice once, with the amount and due day, and sums who was told', async () => {
    const { db, service } = setup();
    db.$queryRaw.mockResolvedValue([
      {
        id: 'inv-1',
        agencyId: AGENCY,
        number: 'SUB/26-27/0001',
        totalPaise: 118000,
        dueDate: new Date('2026-11-10T00:00:00Z'),
      },
      {
        id: 'inv-2',
        agencyId: AGENCY,
        number: 'SUB/26-27/0002',
        totalPaise: 5000,
        dueDate: new Date('2026-11-01T00:00:00Z'),
      },
    ]);
    await expect(service.overdueDue(NOW)).resolves.toEqual({ told: 4 });
    const first = (
      db.notification.createMany.mock.calls[0]![0] as {
        data: { kind: string; documentKey: string; message: string }[];
      }
    ).data[0]!;
    expect(first).toMatchObject({
      kind: 'PLATFORM_INVOICE_OVERDUE',
      documentKey: 'platform-invoice:OVERDUE:inv-1',
    });
    expect(first.message).toContain('10 Nov 2026');
  });
});
