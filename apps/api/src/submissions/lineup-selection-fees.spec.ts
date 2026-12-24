import type { Role } from '@fa/shared';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  BILLABLE_JOINING,
  FEE_TOTAL_CAP,
  joiningMoneyTotal,
} from '../joinings/joinings.service.js';
import { BILLED_FEE_LINE } from '../common/in-force-invoice-line.js';
import { SELECTION_BILLABLE } from '../invoices/selection-fee.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { lineupFeeTotal, selectionFeesOf } from './lineup-selection-fees.js';

vi.mock('../joinings/joinings.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../joinings/joinings.service.js')>()),
  joiningMoneyTotal: vi.fn(),
}));

const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role,
  reportsToId: null,
});
const PER_SELECTION = {
  requirement: { client: { feeModel: 'PER_SELECTION' } },
};
const NOT_PER_SELECTION = {
  requirement: { client: { feeModel: { not: 'PER_SELECTION' } } },
};

const requirement = (
  own: number | null,
  client: number | null,
  commercialStatus = 'APPROVED',
) => ({
  approvalStatus: 'APPROVED',
  commercialStatus,
  feePaise: own,
  client: { id: 'client-1', feePaise: client },
});
const row = (extra: Record<string, unknown> = {}) => ({
  id: 'sub-1',
  stage: 'SELECTED',
  archivedAt: null,
  stageChanges: [{ id: 'move-1' }],
  invoiceLines: [],
  joining: null,
  requirement: requirement(null, 3_600_000),
  ...extra,
});

describe('Lineups selection fees (T-2505, D-22505)', () => {
  const findMany = vi.fn();
  const count = vi.fn();
  const applyInForce = vi.fn();
  const prisma = {
    submission: { findMany },
    joining: { count },
  } as unknown as PrismaService;
  const revisions = { applyInForce } as unknown as FeeRevisionsService;
  const joined = (clientFeePaise: number) => ({
    clientFeePaise,
    vendorPayoutPaise: 0,
    recruiterPayoutPaise: 0,
    capped: false as const,
  });

  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([row()]);
    count.mockReset().mockResolvedValue(0);
    applyInForce.mockReset().mockResolvedValue(new Map());
    vi.mocked(joiningMoneyTotal).mockReset().mockResolvedValue(joined(0));
  });

  it('counts a live selection at Selected or Joined with a move to Selected, for a per-selection client only', () => {
    expect(SELECTION_BILLABLE).toEqual({
      AND: [
        { archivedAt: null, stage: { in: ['SELECTED', 'JOINED'] } },
        PER_SELECTION,
        { stageChanges: { some: { toStage: 'SELECTED' } } },
      ],
    });
  });

  describe('selectionFeesOf', () => {
    const feeOf = async (extra: Record<string, unknown>) => {
      findMany.mockResolvedValue([row(extra)]);
      return (await selectionFeesOf(prisma, revisions, ['sub-1'])).get('sub-1');
    };

    it('reads nothing for an empty page', async () => {
      expect((await selectionFeesOf(prisma, revisions, [])).size).toBe(0);
      expect(findMany).not.toHaveBeenCalled();
      expect(applyInForce).not.toHaveBeenCalled();
    });

    it('reads only the page’s per-selection rows with a billable selection or a joining', async () => {
      await selectionFeesOf(prisma, revisions, ['sub-1', 'sub-2']);
      expect(findMany.mock.calls[0][0].where).toEqual({
        AND: [
          { id: { in: ['sub-1', 'sub-2'] } },
          PER_SELECTION,
          { OR: [SELECTION_BILLABLE, { joining: { isNot: null } }] },
        ],
      });
    });

    it('prices with the approved job fee, else the client fee in force today', async () => {
      applyInForce.mockImplementation(
        (clients: { feePaise: number | null }[]) => {
          for (const client of clients) client.feePaise = 3_900_000;
          return Promise.resolve(new Map());
        },
      );
      expect(
        await feeOf({ requirement: requirement(4_200_000, 3_600_000) }),
      ).toEqual({ feePaise: 4_200_000, billable: true });
      expect(
        await feeOf({ requirement: requirement(null, 3_600_000) }),
      ).toEqual({ feePaise: 3_900_000, billable: true });
      expect(
        await feeOf({
          requirement: requirement(4_200_000, 3_600_000, 'PENDING'),
        }),
      ).toEqual({ feePaise: 3_900_000, billable: true });
      expect(applyInForce.mock.calls[0][1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('keeps no agreed fee as null and a zero fee as 0', async () => {
      expect(
        (await feeOf({ requirement: requirement(null, null) }))?.feePaise,
      ).toBeNull();
      expect(
        (await feeOf({ requirement: requirement(0, 100) }))?.feePaise,
      ).toBe(0);
    });

    it('keeps the invoiced fee once billed, from the selection or its joining (T-2522)', async () => {
      const line = { invoiceLines: [{ feePaise: 3_000_000 }] };
      expect((await feeOf(line))?.feePaise).toBe(3_000_000);
      expect((await feeOf({ joining: line }))?.feePaise).toBe(3_000_000);
      expect((await feeOf({ joining: { invoiceLines: [] } }))?.feePaise).toBe(
        3_600_000,
      );
      expect((await feeOf({ invoiceLines: [{ feePaise: 0 }] }))?.feePaise).toBe(
        0,
      );
      // Only a line on an invoice that is not void counts.
      expect(findMany.mock.calls[0][0].select).toMatchObject({
        invoiceLines: BILLED_FEE_LINE,
        joining: { select: { invoiceLines: BILLED_FEE_LINE } },
      });
      expect(BILLED_FEE_LINE.where).toEqual({
        archivedAt: null,
        invoice: { status: { not: 'VOID' } },
      });
    });

    it.each([
      ['Selected', {}, true],
      ['Joined', { stage: 'JOINED' }, true],
      ['Dropped', { stage: 'DROPPED' }, false],
      ['Selected with no move in the log', { stageChanges: [] }, false],
      ['archived', { archivedAt: new Date() }, false],
    ])('flags %s', async (_name, extra, billable) => {
      expect(await feeOf(extra)).toEqual({ feePaise: 3_600_000, billable });
    });
  });

  describe('lineupFeeTotal', () => {
    const where = { ownerId: 'x' };
    const totalOf = () =>
      lineupFeeTotal(prisma, revisions, as('MANAGER'), where);

    it('adds selections to the joinings of the other clients, so no placement counts twice', async () => {
      findMany.mockResolvedValue([
        row(),
        row({ requirement: requirement(4_200_000, 1) }),
        row({ requirement: requirement(null, null) }),
        row({ invoiceLines: [{ feePaise: 1_000_000 }] }),
      ]);
      vi.mocked(joiningMoneyTotal).mockResolvedValue(joined(5_000_000));
      expect(await totalOf()).toEqual({
        clientFeePaise: 3_600_000 + 4_200_000 + 0 + 1_000_000 + 5_000_000,
        capped: false,
      });
      expect(findMany.mock.calls[0][0]).toMatchObject({
        where: { AND: [where, SELECTION_BILLABLE] },
        take: FEE_TOTAL_CAP + 1,
      });
      const joinings = { submission: { AND: [where, NOT_PER_SELECTION] } };
      expect(joiningMoneyTotal).toHaveBeenCalledWith(
        prisma,
        revisions,
        as('MANAGER'),
        joinings,
      );
      expect(count).toHaveBeenCalledWith({
        where: { AND: [joinings, BILLABLE_JOINING] },
      });
    });

    it('is 0 with nothing billable', async () => {
      findMany.mockResolvedValue([]);
      expect(await totalOf()).toEqual({ clientFeePaise: 0, capped: false });
    });

    it('caps on both sides together: 2,000 is totalled, 2,001 is not priced at all', async () => {
      count.mockResolvedValue(FEE_TOTAL_CAP - 1);
      expect((await totalOf())?.capped).toBe(false);
      vi.mocked(joiningMoneyTotal).mockClear();
      applyInForce.mockClear();
      count.mockResolvedValue(FEE_TOTAL_CAP);
      expect(await totalOf()).toEqual({ clientFeePaise: null, capped: true });
      expect(joiningMoneyTotal).not.toHaveBeenCalled();
      expect(applyInForce).not.toHaveBeenCalled();
    });

    it('stays capped when the joinings pass the cap between the two reads', async () => {
      vi.mocked(joiningMoneyTotal).mockResolvedValue({
        clientFeePaise: null,
        vendorPayoutPaise: null,
        recruiterPayoutPaise: null,
        capped: true,
      });
      expect(await totalOf()).toEqual({ clientFeePaise: null, capped: true });
    });

    it('answers null when the caller may not see the money', async () => {
      vi.mocked(joiningMoneyTotal).mockResolvedValue(null);
      expect(
        await lineupFeeTotal(prisma, revisions, as('TL'), where),
      ).toBeNull();
    });
  });
});
