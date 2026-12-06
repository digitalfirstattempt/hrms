import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotifications } from '../common/create-notifications.js';
import { toDbDate } from '../common/date-only.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';
import {
  PlatformInvoiceNoticesService,
  platformInvoiceNoticeKey,
} from './platform-invoice-notices.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const notify = vi.mocked(createNotifications);

const AGENCY = '00000000-0000-4000-8000-0000000000a1';
const INVOICE = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OWNER_1 = { id: 'u1', name: 'Deepa One', email: 'one@deepa.test' };
const OWNER_2 = { id: 'u2', name: 'Deepa Two', email: 'two@deepa.test' };
const ORIGIN = 'https://app.example.test';

const INVOICE_RESPONSE: PlatformInvoiceResponse = {
  id: INVOICE,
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

function build() {
  const prisma = {
    user: { findMany: vi.fn().mockResolvedValue([OWNER_1, OWNER_2]) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = { getOrThrow: vi.fn().mockReturnValue(ORIGIN) };
  const service = new PlatformInvoiceNoticesService(
    prisma as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
  );
  return { prisma, mail, config, service };
}

/** The first argument of a recorded call; fails when the call never happened. */
function argOf<T>(mock: { mock: { calls: unknown[][] } }, call = 0): T {
  const args = mock.mock.calls[call];
  if (!args) throw new Error(`call ${call} was not made`);
  return args[0] as T;
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  notify.mockReset();
  notify.mockResolvedValue(2);
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe('platformInvoiceNoticeKey', () => {
  it('builds the key both paths share', () => {
    expect(platformInvoiceNoticeKey('ISSUED', 'abc')).toBe(
      'platform-invoice:ISSUED:abc',
    );
    expect(platformInvoiceNoticeKey('OVERDUE', 'abc')).toBe(
      'platform-invoice:OVERDUE:abc',
    );
  });
});

describe('PlatformInvoiceNoticesService.issued', () => {
  it('does nothing for the platform’s own invoice', async () => {
    const h = build();

    await h.service.issued({
      ...INVOICE_RESPONSE,
      agencyId: PLATFORM_AGENCY_ID,
    });

    expect(h.prisma.user.findMany).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(h.mail.send).not.toHaveBeenCalled();
  });

  it('looks up the active Owners of the invoice’s agency only', async () => {
    const h = build();

    await h.service.issued(INVOICE_RESPONSE);

    expect(h.prisma.user.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, role: 'BOSS', archivedAt: null },
      select: { id: true, name: true, email: true },
    });
  });

  it('writes one required bell notice per Owner, once per invoice', async () => {
    const h = build();

    await h.service.issued(INVOICE_RESPONSE);

    expect(notify).toHaveBeenCalledTimes(1);
    const [db, rows, options] = notify.mock.calls[0] ?? [];
    expect(db).toBe(h.prisma);
    expect(options).toEqual({ skipDuplicates: true });
    expect(rows).toEqual(
      [OWNER_1, OWNER_2].map((o) => ({
        userId: o.id,
        kind: 'PLATFORM_INVOICE_ISSUED',
        documentKey: `platform-invoice:ISSUED:${INVOICE}`,
        message: expect.stringContaining('SUB/26-27/0001') as string,
      })),
    );
  });

  it('mails each Owner with the plan billing link and the PDF', async () => {
    const h = build();

    await h.service.issued(INVOICE_RESPONSE);

    expect(h.config.getOrThrow).toHaveBeenCalledWith('WEB_ORIGIN');
    expect(h.mail.send).toHaveBeenCalledTimes(2);
    const first = h.mail.send.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
      attachments: { filename: string; contentType: string }[];
    };
    expect(first.to).toBe(OWNER_1.email);
    expect(first.subject).toBe('Invoice SUB/26-27/0001 for Deepa Staffing');
    expect(first.text).toContain(`Hello ${OWNER_1.name},`);
    expect(first.text).toContain(`${ORIGIN}/plan-billing`);
    expect(first.attachments[0]).toMatchObject({
      filename: 'platform-invoice-SUB-26-27-0001.pdf',
      contentType: 'application/pdf',
    });
    expect(argOf<{ to: string }>(h.mail.send, 1).to).toBe(OWNER_2.email);
  });

  it('sends no mail, and reads no config, when every bell row already existed', async () => {
    const h = build();
    notify.mockResolvedValue(0);

    await h.service.issued(INVOICE_RESPONSE);

    expect(h.mail.send).not.toHaveBeenCalled();
    expect(h.config.getOrThrow).not.toHaveBeenCalled();
  });

  it('writes and mails nothing when the agency has no active Owner', async () => {
    const h = build();
    h.prisma.user.findMany.mockResolvedValue([]);
    notify.mockResolvedValue(0);

    await expect(h.service.issued(INVOICE_RESPONSE)).resolves.toBeUndefined();

    expect(notify.mock.calls[0]?.[1]).toEqual([]);
    expect(h.mail.send).not.toHaveBeenCalled();
  });

  it('keeps mailing the other Owners when one mail fails, and logs the error name only', async () => {
    const h = build();
    class MailDown extends Error {}
    h.mail.send
      .mockRejectedValueOnce(new MailDown(`cannot reach ${OWNER_1.email}`))
      .mockResolvedValueOnce(undefined);

    await expect(h.service.issued(INVOICE_RESPONSE)).resolves.toBeUndefined();

    expect(h.mail.send).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toBe(
      'Platform invoice SUB/26-27/0001 was not mailed: MailDown.',
    );
    expect(message).not.toContain(OWNER_1.email);
  });

  it('logs "unknown error" for a rejection that is not an Error', async () => {
    const h = build();
    h.mail.send.mockRejectedValueOnce('boom').mockResolvedValueOnce(undefined);

    await h.service.issued(INVOICE_RESPONSE);

    expect(String(warn.mock.calls[0]?.[0])).toBe(
      'Platform invoice SUB/26-27/0001 was not mailed: unknown error.',
    );
  });

  it('never throws when the notice write fails, and logs the error name', async () => {
    const h = build();
    class DbDown extends Error {}
    notify.mockRejectedValue(new DbDown('connection string leaked'));

    await expect(h.service.issued(INVOICE_RESPONSE)).resolves.toBeUndefined();

    expect(h.mail.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Platform invoice SUB/26-27/0001 notice failed: DbDown.',
    );
  });

  it('never throws when the Owner lookup fails', async () => {
    const h = build();
    h.prisma.user.findMany.mockRejectedValue(new TypeError('x'));

    await expect(h.service.issued(INVOICE_RESPONSE)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      'Platform invoice SUB/26-27/0001 notice failed: TypeError.',
    );
  });

  it('never throws when WEB_ORIGIN is missing, and mails nobody', async () => {
    const h = build();
    h.config.getOrThrow.mockImplementation(() => {
      throw new Error('Config key WEB_ORIGIN does not exist');
    });

    await expect(h.service.issued(INVOICE_RESPONSE)).resolves.toBeUndefined();

    expect(h.mail.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Platform invoice SUB/26-27/0001 notice failed: Error.',
    );
  });
});

describe('PlatformInvoiceNoticesService.overdueDue', () => {
  const row = (id: string, agencyId = AGENCY, dueDate = '2026-11-26') => ({
    id,
    agencyId,
    number: `SUB/26-27/${id}`,
    totalPaise: 118000,
    dueDate: toDbDate(dueDate),
  });
  const sqlOf = (mock: ReturnType<typeof vi.fn>) =>
    argOf<readonly string[]>(mock).join('?');

  it('asks for issued, unpaid, past-due invoices of client agencies with no overdue notice, oldest first, in a batch', async () => {
    const h = build();

    await h.service.overdueDue(new Date('2026-11-26T20:00:00.000Z'));

    const sql = sqlOf(h.prisma.$queryRaw);
    expect(sql).toContain(`i."status" = 'ISSUED'`);
    expect(sql).toContain(`i."agencyId" <> ?`);
    expect(sql).toContain(`i."dueDate" < ?`);
    expect(sql).toContain(`x."reversedAt" IS NULL`);
    expect(sql).toContain(`n."kind" = 'PLATFORM_INVOICE_OVERDUE'`);
    expect(sql).toContain(`'platform-invoice:OVERDUE:' || i."id"`);
    expect(sql).toContain(`ORDER BY i."dueDate" ASC`);
    expect(sql).toContain('LIMIT ?');
    const values = h.prisma.$queryRaw.mock.calls[0]?.slice(1);
    expect(values).toEqual([PLATFORM_AGENCY_ID, toDbDate('2026-11-27'), 100]);
  });

  it('counts a day as overdue only after it has passed in India', async () => {
    const h = build();
    // 01:30 on 27 Nov in India, still 26 Nov in UTC: due 27 Nov is not yet overdue.
    await h.service.overdueDue(new Date('2026-11-26T20:00:00.000Z'));
    // 12:00 UTC on 27 Nov is 17:30 in India, the same day.
    await h.service.overdueDue(new Date('2026-11-27T12:00:00.000Z'));
    // 20:00 UTC on 27 Nov is 01:30 on 28 Nov in India: due 27 Nov is now overdue.
    await h.service.overdueDue(new Date('2026-11-27T20:00:00.000Z'));

    const dayOf = (call: number) => h.prisma.$queryRaw.mock.calls[call]?.[2];
    expect(dayOf(0)).toEqual(toDbDate('2026-11-27'));
    expect(dayOf(1)).toEqual(toDbDate('2026-11-27'));
    expect(dayOf(2)).toEqual(toDbDate('2026-11-28'));
  });

  it('is told 0 and looks up nobody when no invoice is overdue', async () => {
    const h = build();

    expect(await h.service.overdueDue(NOW_FOR_OVERDUE)).toEqual({ told: 0 });
    expect(h.prisma.user.findMany).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('tells the Owners of each invoice’s own agency and sums the count', async () => {
    const h = build();
    const OTHER = '00000000-0000-4000-8000-0000000000a2';
    h.prisma.$queryRaw.mockResolvedValue([row('0001'), row('0002', OTHER)]);
    h.prisma.user.findMany
      .mockResolvedValueOnce([OWNER_1, OWNER_2])
      .mockResolvedValueOnce([OWNER_1]);
    notify.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const out = await h.service.overdueDue(NOW_FOR_OVERDUE);

    expect(out).toEqual({ told: 3 });
    expect(
      h.prisma.user.findMany.mock.calls.map(
        (c) => (c[0] as { where: { agencyId: string } }).where.agencyId,
      ),
    ).toEqual([AGENCY, OTHER]);
    const [db, rows, options] = notify.mock.calls[0] ?? [];
    expect(db).toBe(h.prisma);
    expect(options).toEqual({ skipDuplicates: true });
    expect(rows).toEqual(
      [OWNER_1, OWNER_2].map((o) => ({
        userId: o.id,
        kind: 'PLATFORM_INVOICE_OVERDUE',
        documentKey: 'platform-invoice:OVERDUE:0001',
        message:
          'Invoice SUB/26-27/0001 for ₹1,180 was due on 26 Nov 2026 and is not paid. Pay it to keep the workspace open.',
      })),
    );
    expect(notify.mock.calls[1]?.[1]).toEqual([
      expect.objectContaining({
        userId: OWNER_1.id,
        documentKey: 'platform-invoice:OVERDUE:0002',
      }),
    ]);
  });

  it('counts 0 for an agency whose Owners were all told already', async () => {
    const h = build();
    h.prisma.$queryRaw.mockResolvedValue([row('0001')]);
    notify.mockResolvedValue(0);

    expect(await h.service.overdueDue(NOW_FOR_OVERDUE)).toEqual({ told: 0 });
  });

  it('rejects when one agency lookup fails, after writing the rows before it (known: no per-row guard)', async () => {
    const h = build();
    h.prisma.$queryRaw.mockResolvedValue([
      row('0001'),
      row('0002'),
      row('0003'),
    ]);
    h.prisma.user.findMany
      .mockResolvedValueOnce([OWNER_1])
      .mockRejectedValueOnce(new Error('db'));
    notify.mockResolvedValue(1);

    await expect(h.service.overdueDue(NOW_FOR_OVERDUE)).rejects.toThrow('db');

    expect(notify).toHaveBeenCalledTimes(1);
    expect(h.prisma.user.findMany).toHaveBeenCalledTimes(2);
  });
});

const NOW_FOR_OVERDUE = new Date('2026-11-27T12:00:00.000Z');
