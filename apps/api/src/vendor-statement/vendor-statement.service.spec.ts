import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  VENDOR_LIABILITY_REASON_LABEL,
  VENDOR_STATEMENT_EXPORT_MAX_ROWS,
  VENDOR_TICKET_STATUS_LABEL,
  type Role,
} from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  vendorPayoutScope,
  vendorScope,
  vendorTicketScope,
} from '../common/data-scope.js';
import { indiaDayStart, toDbDate } from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PayoutForecastService } from '../vendor-payouts/payout-forecast.service.js';
import type { VendorStatementQuery } from './dto/vendor-statement.query.js';
import { buildLedger, type LedgerLine } from './statement-ledger.js';
import { statementCsv } from './statement-csv.js';
import { VendorStatementService } from './vendor-statement.service.js';

vi.mock('./statement-ledger.js', () => ({ buildLedger: vi.fn() }));
vi.mock('./statement-csv.js', () => ({ statementCsv: vi.fn() }));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const TOTALS = {
  submissionsCount: 0,
  joiningsCount: 0,
  ticketsCount: 0,
  openingPaise: 0,
  earningsPaise: 0,
  deductionsPaise: 0,
  paidPaise: 0,
  closingPaise: 0,
  openClawbackPaise: 0,
};
const query = (extra: Partial<VendorStatementQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...extra }) as VendorStatementQuery;
const candidate = { id: 'c1', code: 5, name: 'Deepa' };
const fakeLines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `K${i}` }));

type Reader = ReturnType<typeof vi.fn>;

describe('VendorStatementService', () => {
  let tx: {
    vendorPayout: { findMany: Reader };
    submission: { findMany: Reader };
    joining: { findMany: Reader };
    vendorTicket: { findMany: Reader };
  };
  let prisma: {
    vendor: { findFirst: Reader };
    $transaction: Reader;
  };
  let forecasts: { forecast: Reader };
  let service: VendorStatementService;

  const gathered = (): LedgerLine[] =>
    vi.mocked(buildLedger).mock.calls[0][0] as LedgerLine[];
  const payout = (extra: Record<string, unknown> = {}) => ({
    id: 'p1',
    code: 11,
    amountPaise: 300000,
    adjustmentPaise: 0,
    status: 'PAID',
    cancelledReason: null,
    createdAt: new Date('2026-04-11T04:00:00Z'),
    updatedAt: new Date('2026-04-12T04:00:00Z'),
    payments: [],
    adjustments: [],
    liabilities: [],
    joining: {
      joiningDate: toDbDate('2026-04-10'),
      submission: {
        candidate,
        requirement: { showClientName: true, client: { name: 'Acme' } },
      },
    },
    events: [],
    ...extra,
  });

  beforeEach(() => {
    vi.mocked(buildLedger).mockReset();
    vi.mocked(statementCsv).mockReset().mockReturnValue('csv-body');
    vi.mocked(buildLedger).mockImplementation(((lines: LedgerLine[]) => ({
      lines,
      totals: TOTALS,
    })) as never);
    tx = {
      vendorPayout: { findMany: vi.fn().mockResolvedValue([]) },
      submission: { findMany: vi.fn().mockResolvedValue([]) },
      joining: { findMany: vi.fn().mockResolvedValue([]) },
      vendorTicket: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      vendor: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: VENDOR, code: 7, name: 'Deepa Staffing' }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    forecasts = {
      forecast: vi.fn().mockResolvedValue({
        totals: { count: 4, expectedPaise: 90000, unpricedCount: 1, other: 9 },
      }),
    };
    service = new VendorStatementService(
      prisma as unknown as PrismaService,
      forecasts as unknown as PayoutForecastService,
    );
  });

  describe('scope and range checks', () => {
    it('refuses a to date before the from date before any read', async () => {
      await expect(
        service.statement(
          as('BOSS'),
          VENDOR,
          query({ from: '2026-05-10', to: '2026-05-09' }),
        ),
      ).rejects.toThrow(
        new BadRequestException('The to date cannot be before the from date.'),
      );
      expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('accepts from equal to to', async () => {
      await expect(
        service.statement(
          as('BOSS'),
          VENDOR,
          query({ from: '2026-05-10', to: '2026-05-10' }),
        ),
      ).resolves.toMatchObject({ from: '2026-05-10', to: '2026-05-10' });
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'BOSS', 'ACCOUNTS'])(
      'looks the vendor up with the %s scope and is a 404 outside it',
      async (role) => {
        prisma.vendor.findFirst.mockResolvedValue(null);
        await expect(
          service.statement(as(role), VENDOR, query()),
        ).rejects.toThrow(new NotFoundException('This vendor was not found.'));
        expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
          where: { AND: [{ id: VENDOR }, vendorScope(as(role))] },
          select: { id: true, code: true, name: true },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('uses the Manager’s own vendors and gives a TL nothing', () => {
      expect(vendorScope(as('MANAGER'))).toEqual({ ownerId: ME });
      expect(vendorScope(as('TL'))).toEqual({ id: { in: [] } });
    });

    it('reads inside one repeatable-read transaction', async () => {
      await service.statement(as('BOSS'), VENDOR, query());
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        READ_TRANSACTION,
      );
    });
  });

  describe('statement paging', () => {
    it('pages the lines and keeps totals and forecast over the whole range', async () => {
      const lines = fakeLines(25);
      vi.mocked(buildLedger).mockReturnValue({
        lines: lines as never,
        totals: { ...TOTALS, closingPaise: 5 },
      });
      const page = await service.statement(
        as('BOSS'),
        VENDOR,
        query({ page: 2, pageSize: 10, from: '2026-04-01' }),
      );
      expect(page.items).toEqual(lines.slice(10, 20));
      expect(page).toMatchObject({
        total: 25,
        page: 2,
        pageSize: 10,
        vendor: { id: VENDOR, code: 7, name: 'Deepa Staffing' },
        from: '2026-04-01',
        to: null,
        totals: { ...TOTALS, closingPaise: 5 },
        forecast: { count: 4, expectedPaise: 90000, unpricedCount: 1 },
      });
      expect(forecasts.forecast).toHaveBeenCalledWith(as('BOSS'), {
        vendorId: VENDOR,
        page: 1,
        pageSize: 1,
      });
    });

    it('returns no items past the end with the real total', async () => {
      vi.mocked(buildLedger).mockReturnValue({
        lines: fakeLines(25) as never,
        totals: TOTALS,
      });
      const page = await service.statement(
        as('BOSS'),
        VENDOR,
        query({ page: 4, pageSize: 10 }),
      );
      expect(page.items).toEqual([]);
      expect(page.total).toBe(25);
    });

    it('hands the ledger the open range markers as null', async () => {
      await service.statement(as('BOSS'), VENDOR, query());
      expect(buildLedger).toHaveBeenCalledWith([], null, null);
    });
  });

  describe('exportCsv', () => {
    it('refuses one line over the maximum with the number in the sentence', async () => {
      vi.mocked(buildLedger).mockReturnValue({
        lines: fakeLines(VENDOR_STATEMENT_EXPORT_MAX_ROWS + 1) as never,
        totals: TOTALS,
      });
      await expect(
        service.exportCsv(as('BOSS'), VENDOR, query()),
      ).rejects.toThrow(
        new BadRequestException(
          `This range has more than ${VENDOR_STATEMENT_EXPORT_MAX_ROWS} lines and an export holds at most that many. Choose a shorter range, then export again.`,
        ),
      );
      expect(statementCsv).not.toHaveBeenCalled();
    });

    it('exports exactly the maximum', async () => {
      const lines = fakeLines(VENDOR_STATEMENT_EXPORT_MAX_ROWS);
      vi.mocked(buildLedger).mockReturnValue({
        lines: lines as never,
        totals: TOTALS,
      });
      await expect(
        service.exportCsv(as('BOSS'), VENDOR, query()),
      ).resolves.toMatchObject({ csv: 'csv-body' });
      expect(statementCsv).toHaveBeenCalledWith(lines, TOTALS, null);
    });

    it('names the file with the padded vendor code and open range markers', async () => {
      await expect(
        service.exportCsv(as('BOSS'), VENDOR, query()),
      ).resolves.toEqual({
        fileName: 'vendor-statement-VEN-0007-start-to-today.csv',
        csv: 'csv-body',
      });
      expect(
        (
          await service.exportCsv(
            as('BOSS'),
            VENDOR,
            query({ from: '2026-04-01', to: '2026-04-30' }),
          )
        ).fileName,
      ).toBe('vendor-statement-VEN-0007-2026-04-01-to-2026-04-30.csv');
    });

    it('is held to the same range check and vendor scope', async () => {
      await expect(
        service.exportCsv(
          as('BOSS'),
          VENDOR,
          query({ from: '2026-05-10', to: '2026-05-01' }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      prisma.vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.exportCsv(as('MANAGER'), VENDOR, query()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('gathering the rows', () => {
    it('applies no date filter to any query without a range', async () => {
      await service.statement(as('BOSS'), VENDOR, query());
      expect(tx.submission.findMany.mock.calls[0][0].where).toEqual({
        AND: [LIVE_SUBMISSION, { candidate: { vendorId: VENDOR } }],
      });
      expect(tx.joining.findMany.mock.calls[0][0].where).toEqual({
        AND: [
          JOINED_JOINING,
          { submission: { candidate: { vendorId: VENDOR } } },
        ],
      });
      expect(tx.vendorTicket.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ vendorId: VENDOR }, vendorTicketScope(as('BOSS'))],
      });
    });

    it('bounds day-timed rows by India day starts and joining dates by the date itself', async () => {
      await service.statement(
        as('BOSS'),
        VENDOR,
        query({ from: '2026-04-01', to: '2026-04-30' }),
      );
      const createdAt = {
        gte: indiaDayStart('2026-04-01'),
        lt: indiaDayStart('2026-05-01'),
      };
      expect(tx.submission.findMany.mock.calls[0][0].where.AND).toContainEqual({
        createdAt,
      });
      expect(
        tx.vendorTicket.findMany.mock.calls[0][0].where.AND,
      ).toContainEqual({ createdAt });
      expect(tx.joining.findMany.mock.calls[0][0].where.AND).toContainEqual({
        joiningDate: {
          gte: toDbDate('2026-04-01'),
          lte: toDbDate('2026-04-30'),
        },
      });
    });

    it('bounds only the open end that is given', async () => {
      await service.statement(as('BOSS'), VENDOR, query({ to: '2026-04-30' }));
      expect(tx.submission.findMany.mock.calls[0][0].where.AND).toContainEqual({
        createdAt: { lt: indiaDayStart('2026-05-01') },
      });
      expect(tx.joining.findMany.mock.calls[0][0].where.AND).toContainEqual({
        joiningDate: { lte: toDbDate('2026-04-30') },
      });
    });

    it('reads payouts in full whatever the from date is, within the payout scope', async () => {
      await service.statement(
        as('MANAGER'),
        VENDOR,
        query({ from: '2026-04-01', to: '2026-04-30' }),
      );
      expect(tx.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ vendorId: VENDOR }, vendorPayoutScope(as('MANAGER'))],
      });
      expect(vendorPayoutScope(as('MANAGER'))).toEqual({
        vendor: { ownerId: ME },
      });
    });

    it('limits Accounts tickets to payout tickets and gives a TL none', () => {
      expect(vendorTicketScope(as('ACCOUNTS'))).toEqual({
        vendor: { agencyId: AGENCY },
        kind: 'PAYOUT',
      });
      expect(vendorTicketScope(as('TL'))).toEqual({ id: { in: [] } });
    });

    it('reads every query in id order with a bounded batch', async () => {
      await service.statement(as('BOSS'), VENDOR, query());
      for (const reader of [
        tx.vendorPayout,
        tx.submission,
        tx.joining,
        tx.vendorTicket,
      ]) {
        expect(reader.findMany.mock.calls[0][0]).toMatchObject({
          orderBy: { id: 'asc' },
          take: 500,
        });
        expect(reader.findMany.mock.calls[0][0]).not.toHaveProperty('cursor');
      }
    });

    it('reads the next batch only when the previous one was full', async () => {
      const rows = (n: number, from = 0) =>
        Array.from({ length: n }, (_, i) => ({
          id: `s${from + i}`,
          createdAt: new Date('2026-04-02T05:00:00Z'),
          candidate,
          requirement: {
            title: 'Telecaller',
            showClientName: true,
            client: { name: 'Acme' },
          },
        }));
      tx.submission.findMany
        .mockResolvedValueOnce(rows(500))
        .mockResolvedValueOnce(rows(500, 500))
        .mockResolvedValueOnce(rows(3, 1000));
      await service.statement(as('BOSS'), VENDOR, query());
      expect(tx.submission.findMany).toHaveBeenCalledTimes(3);
      expect(tx.submission.findMany.mock.calls[1][0]).toMatchObject({
        cursor: { id: 's499' },
        skip: 1,
        take: 500,
      });
      expect(tx.submission.findMany.mock.calls[2][0]).toMatchObject({
        cursor: { id: 's999' },
        skip: 1,
      });
      expect(gathered()).toHaveLength(1003);
    });

    it('stops after a short batch and after an empty one following a full batch', async () => {
      tx.submission.findMany.mockResolvedValueOnce(
        Array.from({ length: 499 }, (_, i) => ({
          id: `s${i}`,
          createdAt: new Date('2026-04-02T05:00:00Z'),
          candidate,
          requirement: {
            title: 'T',
            showClientName: true,
            client: { name: 'A' },
          },
        })),
      );
      await service.statement(as('BOSS'), VENDOR, query());
      expect(tx.submission.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('lines', () => {
    it('dates an earning by the joining date, positive, with the candidate', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([payout()]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered()).toEqual([
        {
          key: 'EARNING:p1',
          date: '2026-04-10',
          kind: 'EARNING',
          amountPaise: 300000,
          candidate,
          code: 11,
          detail: null,
          at: new Date('2026-04-11T04:00:00Z').getTime(),
        },
      ]);
    });

    it('adds an adjustment with its reason and sign, dated by the India day', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          adjustments: [
            {
              id: 'a1',
              amountPaise: -5000,
              reason: 'Late',
              // 19:00 UTC is already the next day in India.
              createdAt: new Date('2026-04-14T19:00:00Z'),
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered()[1]).toMatchObject({
        key: 'ADJUSTMENT:a1',
        kind: 'ADJUSTMENT',
        detail: 'Late',
        amountPaise: -5000,
        date: '2026-04-15',
        code: 11,
      });
    });

    it('adds an approved liability as a negative clawback with the vendor-safe reason', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          liabilities: [
            {
              id: 'l1',
              clawbackPaise: 20000,
              decidedAt: new Date('2026-05-01T08:00:00Z'),
              recoveredAt: null,
              reason: 'DROPOUT',
              offsets: [],
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      const liability = gathered().find((l) => l.kind === 'LIABILITY');
      expect(liability).toMatchObject({
        key: 'LIABILITY:l1',
        date: '2026-05-01',
        amountPaise: -20000,
        detail: VENDOR_LIABILITY_REASON_LABEL.DROPOUT,
      });
      expect(gathered().filter((l) => l.kind === 'RECOVERY')).toEqual([]);
    });

    it('adds each offset as a recovery, plus the by-hand remainder only once recovered', async () => {
      const liability = (recoveredAt: Date | null, offsets: number[]) =>
        payout({
          liabilities: [
            {
              id: 'l1',
              clawbackPaise: 20000,
              decidedAt: new Date('2026-05-01T08:00:00Z'),
              recoveredAt,
              reason: 'REPLACED',
              offsets: offsets.map((offsetPaise, i) => ({
                id: `o${i}`,
                offsetPaise,
                createdAt: new Date('2026-05-03T08:00:00Z'),
              })),
            },
          ],
        });
      const recoveries = () =>
        gathered()
          .filter((l) => l.kind === 'RECOVERY')
          .map((l) => [l.key, l.amountPaise, l.date]);

      tx.vendorPayout.findMany.mockResolvedValue([
        liability(new Date('2026-05-09T08:00:00Z'), [5000, 3000]),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(recoveries()).toEqual([
        ['RECOVERY:o0', 5000, '2026-05-03'],
        ['RECOVERY:o1', 3000, '2026-05-03'],
        ['RECOVERY:l1', 12000, '2026-05-09'],
      ]);

      vi.mocked(buildLedger).mockClear();
      tx.vendorPayout.findMany.mockResolvedValue([
        liability(null, [5000, 3000]),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(recoveries().map((r) => r[0])).toEqual([
        'RECOVERY:o0',
        'RECOVERY:o1',
      ]);
    });

    it('adds no by-hand remainder when the offsets cover the whole clawback', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          liabilities: [
            {
              id: 'l1',
              clawbackPaise: 8000,
              decidedAt: new Date('2026-05-01T08:00:00Z'),
              recoveredAt: new Date('2026-05-09T08:00:00Z'),
              reason: 'DROPOUT',
              offsets: [
                {
                  id: 'o0',
                  offsetPaise: 8000,
                  createdAt: new Date('2026-05-03T08:00:00Z'),
                },
              ],
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(
        gathered()
          .filter((l) => l.kind === 'RECOVERY')
          .map((l) => l.key),
      ).toEqual(['RECOVERY:o0']);
    });

    it('treats a missing clawback amount as zero for a liability line', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          liabilities: [
            {
              id: 'l1',
              clawbackPaise: null,
              decidedAt: new Date('2026-05-01T08:00:00Z'),
              recoveredAt: null,
              reason: 'DROPOUT',
              offsets: [],
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered().find((l) => l.kind === 'LIABILITY')?.amountPaise).toBe(
        -0,
      );
    });

    it('cancels a payout at its earning plus adjustments, dated by the latest cancel event', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          status: 'CANCELLED',
          adjustmentPaise: -10000,
          cancelledReason: 'Candidate left',
          events: [{ createdAt: new Date('2026-05-20T10:00:00Z') }],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered().find((l) => l.kind === 'CANCELLATION')).toMatchObject({
        key: 'CANCELLATION:p1',
        amountPaise: -290000,
        date: '2026-05-20',
        detail: 'Candidate left',
      });
    });

    it('never names a client the job hides from vendors (T-2507)', async () => {
      const hidden = {
        title: 'Telecaller',
        showClientName: false,
        client: { name: 'Acme Pvt Ltd' },
      };
      tx.submission.findMany.mockResolvedValue([
        {
          id: 's1',
          createdAt: new Date('2026-04-05T04:00:00Z'),
          candidate,
          requirement: hidden,
        },
      ]);
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          status: 'CANCELLED',
          cancelledReason: 'Acme refused the invoice',
          adjustments: [
            {
              id: 'a1',
              amountPaise: 100,
              reason: 'Bonus from ACME',
              createdAt: new Date('2026-04-14T04:00:00Z'),
            },
          ],
          joining: {
            joiningDate: new Date('2026-04-10T00:00:00Z'),
            submission: { candidate, requirement: hidden },
          },
        }),
      ]);
      await service.statement(as('ACCOUNTS'), VENDOR, query());
      const detail = (kind: string) =>
        gathered().find((l) => l.kind === kind)?.detail;
      expect(detail('SUBMISSION')).toBe('Telecaller, Confidential Client');
      expect(detail('CANCELLATION')).toBe(
        'Confidential Client refused the invoice',
      );
      expect(detail('ADJUSTMENT')).toBe('Bonus from Confidential Client');
    });

    it('dates a cancellation by updatedAt when no cancel event exists', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({ status: 'CANCELLED', events: [] }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered().find((l) => l.kind === 'CANCELLATION')).toMatchObject({
        date: '2026-04-12',
        at: new Date('2026-04-12T04:00:00Z').getTime(),
        amountPaise: -300000,
      });
    });

    it('adds no cancellation line for a payout that is not cancelled', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([payout({ status: 'PAID' })]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered().some((l) => l.kind === 'CANCELLATION')).toBe(false);
    });

    it('splits a payment into TDS and net cash, so both together equal the gross', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          payments: [
            {
              id: 'pm1',
              amountPaise: 100000,
              tdsPaise: 10000,
              paidOn: toDbDate('2026-05-05'),
              reference: 'UTR1',
              createdAt: new Date('2026-05-05T06:00:00Z'),
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      const tds = gathered().find((l) => l.kind === 'TDS');
      const pay = gathered().find((l) => l.kind === 'PAYMENT');
      expect(tds).toMatchObject({
        key: 'TDS:pm1',
        amountPaise: -10000,
        date: '2026-05-05',
      });
      expect(pay).toMatchObject({
        key: 'PAYMENT:pm1',
        amountPaise: -90000,
        detail: 'UTR1',
        date: '2026-05-05',
      });
      expect((tds?.amountPaise ?? 0) + (pay?.amountPaise ?? 0)).toBe(-100000);
    });

    it('adds no TDS line for a payment without TDS', async () => {
      tx.vendorPayout.findMany.mockResolvedValue([
        payout({
          payments: [
            {
              id: 'pm1',
              amountPaise: 100000,
              tdsPaise: 0,
              paidOn: toDbDate('2026-05-05'),
              reference: null,
              createdAt: new Date('2026-05-05T06:00:00Z'),
            },
          ],
        }),
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered().some((l) => l.kind === 'TDS')).toBe(false);
      expect(gathered().find((l) => l.kind === 'PAYMENT')).toMatchObject({
        amountPaise: -100000,
        detail: null,
      });
    });

    it('turns submissions, joinings and tickets into lines with no amount', async () => {
      tx.submission.findMany.mockResolvedValue([
        {
          id: 's1',
          // 19:30 UTC on the 30th is 1 May in India.
          createdAt: new Date('2026-04-30T19:30:00Z'),
          candidate,
          requirement: {
            title: 'Telecaller',
            showClientName: true,
            client: { name: 'Acme' },
          },
        },
      ]);
      tx.joining.findMany.mockResolvedValue([
        {
          id: 'j1',
          joiningDate: toDbDate('2026-05-10'),
          createdAt: new Date('2026-05-09T05:00:00Z'),
          submission: { candidate },
        },
      ]);
      tx.vendorTicket.findMany.mockResolvedValue([
        {
          id: 't1',
          code: 21,
          subject: 'Payout missing',
          status: 'IN_REVIEW',
          createdAt: new Date('2026-05-12T05:00:00Z'),
          candidate,
        },
      ]);
      await service.statement(as('BOSS'), VENDOR, query());
      expect(gathered()).toEqual([
        {
          key: 'SUBMISSION:s1',
          date: '2026-05-01',
          kind: 'SUBMISSION',
          candidate,
          code: null,
          detail: 'Telecaller, Acme',
          amountPaise: null,
          at: new Date('2026-04-30T19:30:00Z').getTime(),
        },
        {
          key: 'JOINING:j1',
          date: '2026-05-10',
          kind: 'JOINING',
          candidate,
          code: null,
          detail: null,
          amountPaise: null,
          at: new Date('2026-05-09T05:00:00Z').getTime(),
        },
        {
          key: 'TICKET:t1',
          date: '2026-05-12',
          kind: 'TICKET',
          candidate,
          code: 21,
          detail: `Payout missing (${VENDOR_TICKET_STATUS_LABEL.IN_REVIEW})`,
          amountPaise: null,
          at: new Date('2026-05-12T05:00:00Z').getTime(),
        },
      ]);
    });
  });
});
