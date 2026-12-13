import { VENDOR_PAYOUT_FORECAST_NOTE } from '@fa/shared';
import { vendorScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PayoutForecastService } from './payout-forecast.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OWNER = { id: ME, role: 'BOSS' as const, agencyId: AGENCY };
const QUERY = { page: 1, pageSize: 20 };

const VENDOR = {
  id: 'v-1',
  code: 'VEN-1',
  name: 'Deepa Staffing',
  payoutKind: 'FLAT' as 'FLAT' | 'PERCENT_OF_CTC' | null,
  payoutBasisPoints: null as number | null,
  payoutFlatPaise: 100_000 as number | null,
  payoutDays: 10 as number | null,
  replacementDays: null,
  commercialAgreements: [] as object[],
};

type Line = { feePaise: number; createdAt: Date };

/** A Selected submission as `FORECAST_SELECT` reads it. */
function sub(
  id: string,
  over: {
    name?: string;
    requirementId?: string;
    vendor?: typeof VENDOR | null;
    joining?: {
      joiningDate: Date;
      annualCtcPaise: number | null;
      invoiceLines: Line[];
    } | null;
    invoiceLines?: Line[];
  } = {},
) {
  return {
    id,
    requirementId: over.requirementId ?? 'r-1',
    invoiceLines: over.invoiceLines ?? [],
    candidate: {
      id: `c-${id}`,
      code: `CAND-${id}`,
      name: over.name ?? 'Deepa',
      vendor: over.vendor === undefined ? VENDOR : over.vendor,
    },
    joining: over.joining === undefined ? null : over.joining,
  };
}

const joiningOn = (
  day: string,
  ctc: number | null = null,
  lines: Line[] = [],
) => ({
  joiningDate: new Date(`${day}T00:00:00.000Z`),
  annualCtcPaise: ctc,
  invoiceLines: lines,
});

function setup(
  batches: object[][],
  terms: object[] = [],
  slabCount = 0,
  selectedCount = 1,
) {
  const findMany = vi.fn();
  for (const b of batches) findMany.mockResolvedValueOnce(b);
  const tx = {
    // `count`: the Selected placements expected in a slab's month (the payout audit); 1 = only this one.
    submission: { findMany, count: vi.fn().mockResolvedValue(selectedCount) },
    requirementPayoutTerm: { findMany: vi.fn().mockResolvedValue(terms) },
    joining: { count: vi.fn().mockResolvedValue(slabCount) },
  };
  const prisma = {
    $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
  };
  return {
    tx,
    service: new PayoutForecastService(prisma as unknown as PrismaService),
  };
}

describe('PayoutForecastService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T06:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  describe('scope and filters', () => {
    it('reads live Selected submissions of in-scope, live vendors with no payout yet', async () => {
      const { tx, service } = setup([[]]);
      const page = await service.forecast(OWNER, QUERY);
      const call = tx.submission.findMany.mock.calls[0][0];
      expect(call.where.AND).toEqual([
        LIVE_SUBMISSION,
        { stage: 'SELECTED' },
        {
          candidate: {
            vendor: { AND: [{ agencyId: AGENCY }, { archivedAt: null }] },
          },
        },
        {
          OR: [
            {
              candidate: {
                vendor: {
                  OR: [
                    { payoutKind: { not: null } },
                    { commercialAgreements: { some: { voidedAt: null } } },
                  ],
                },
              },
            },
            {
              requirement: {
                payoutTerms: { some: { vendorId: { not: null } } },
              },
            },
          ],
        },
        {
          NOT: {
            joining: {
              vendorPayouts: { some: { status: { not: 'CANCELLED' } } },
            },
          },
        },
      ]);
      expect(call.orderBy).toEqual({ id: 'asc' });
      expect(call.take).toBe(500);
      expect(page).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        totals: {
          count: 0,
          expectedPaise: 0,
          unpricedCount: 0,
          nextDueOn: null,
        },
        note: VENDOR_PAYOUT_FORECAST_NOTE,
      });
    });

    it('limits a Manager to the vendors they own and a TL or Recruiter to none', async () => {
      const manager = setup([[]]);
      await manager.service.forecast({ ...OWNER, role: 'MANAGER' }, QUERY);
      expect(
        manager.tx.submission.findMany.mock.calls[0][0].where.AND[2],
      ).toEqual({
        candidate: {
          vendor: { AND: [{ ownerId: ME }, { archivedAt: null }] },
        },
      });
      for (const role of ['TL', 'RECRUITER'] as const) {
        const none = setup([[]]);
        const caller = { ...OWNER, role };
        const page = await none.service.forecast(caller, QUERY);
        expect(vendorScope(caller)).toEqual({ id: { in: [] } });
        expect(
          none.tx.submission.findMany.mock.calls[0][0].where.AND[2],
        ).toEqual({
          candidate: {
            vendor: {
              AND: [{ id: { in: [] } }, { archivedAt: null }],
            },
          },
        });
        expect(page.items).toEqual([]);
        expect(page.total).toBe(0);
      }
    });

    it('adds the vendor and search filters only when given', async () => {
      const { tx, service } = setup([[]]);
      await service.forecast(OWNER, { ...QUERY, vendorId: 'v-1', q: 'dee' });
      const and = tx.submission.findMany.mock.calls[0][0].where.AND;
      expect(and).toHaveLength(7);
      expect(and[5]).toEqual({ candidate: { vendorId: 'v-1' } });
      const contains = { contains: 'dee', mode: 'insensitive' };
      expect(and[6]).toEqual({
        OR: [
          { candidate: { name: contains } },
          { candidate: { vendor: { name: contains } } },
        ],
      });
    });
  });

  describe('which placements show', () => {
    it('drops a submission whose candidate has no vendor and queries no job term for it', async () => {
      const { tx, service } = setup([[sub('s1', { vendor: null })]]);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(tx.requirementPayoutTerm.findMany).not.toHaveBeenCalled();
    });

    it('drops a placement with neither vendor payout terms nor a job term', async () => {
      const noTerms = {
        ...VENDOR,
        payoutKind: null,
        payoutFlatPaise: null,
        payoutDays: null,
      };
      const { service } = setup([[sub('s1', { vendor: noTerms })]]);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    });

    it('drops a placement whose vendor has a kind but no days', async () => {
      const noDays = { ...VENDOR, payoutDays: null };
      const { service } = setup([[sub('s1', { vendor: noDays })]]);
      expect((await service.forecast(OWNER, QUERY)).total).toBe(0);
    });
  });

  describe('vendor terms pricing', () => {
    it('prices a flat payout and dates it joining plus payout days', async () => {
      const { service } = setup([
        [sub('s1', { joining: joiningOn('2026-12-01') })],
      ]);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items).toEqual([
        {
          id: 's1',
          vendor: { id: 'v-1', code: 'VEN-1', name: 'Deepa Staffing' },
          candidate: { id: 'c-s1', code: 'CAND-s1', name: 'Deepa' },
          ctcPaise: null,
          joiningDate: '2026-12-01',
          expectedDueOn: '2026-12-11',
          kind: 'FLAT',
          basisPoints: null,
          flatPaise: 100_000,
          expectedPaise: 100_000,
        },
      ]);
    });

    it('without a joining date has no due day and counts as priced on today terms', async () => {
      const { service } = setup([[sub('s1')]]);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items[0]).toMatchObject({
        joiningDate: null,
        expectedDueOn: null,
        ctcPaise: null,
        expectedPaise: 100_000,
      });
      expect(page.totals.nextDueOn).toBeNull();
    });

    it('prices a percent of CTC half up to the paisa, and is unpriced without a CTC', async () => {
      const percent = {
        ...VENDOR,
        payoutKind: 'PERCENT_OF_CTC' as const,
        payoutBasisPoints: 1000,
        payoutFlatPaise: null,
      };
      const { service } = setup([
        [
          sub('s1', {
            vendor: percent,
            joining: joiningOn('2026-12-01', 1_234_567),
          }),
          sub('s2', { vendor: percent, joining: joiningOn('2026-12-01') }),
        ],
      ]);
      const page = await service.forecast(OWNER, QUERY);
      const byId = new Map(page.items.map((i) => [i.id, i]));
      // 10% of 1,234,567 paise is 123,456.7: rounded half up.
      expect(byId.get('s1')).toMatchObject({
        kind: 'PERCENT_OF_CTC',
        basisPoints: 1000,
        flatPaise: null,
        ctcPaise: 1_234_567,
        expectedPaise: 123_457,
      });
      expect(byId.get('s2')?.expectedPaise).toBeNull();
      expect(page.totals).toMatchObject({
        count: 2,
        expectedPaise: 123_457,
        unpricedCount: 1,
      });
    });
  });

  describe('job terms', () => {
    const flatTerm = {
      requirementId: 'r-1',
      vendorId: 'v-1',
      kind: 'FLAT_PER_JOINING',
      amountPaise: 50_000,
      basisPoints: null,
      slabs: null,
    };

    it('prices by the job term as a flat row, ignoring the vendor terms, due on the joining day', async () => {
      const { service, tx } = setup(
        [[sub('s1', { joining: joiningOn('2026-12-01', 9_999_999) })]],
        [flatTerm],
      );
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items[0]).toMatchObject({
        kind: 'FLAT',
        basisPoints: null,
        flatPaise: 50_000,
        expectedPaise: 50_000,
        expectedDueOn: '2026-12-11',
      });
      expect(tx.requirementPayoutTerm.findMany.mock.calls[0][0].where).toEqual({
        OR: [{ requirementId: 'r-1', vendorId: 'v-1' }],
      });
    });

    it('a job term with a vendor that has no payout terms is due on the joining day', async () => {
      const bare = {
        ...VENDOR,
        payoutKind: null,
        payoutFlatPaise: null,
        payoutDays: null,
      };
      const { service } = setup(
        [[sub('s1', { vendor: bare, joining: joiningOn('2026-12-01') })]],
        [flatTerm],
      );
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items[0].expectedDueOn).toBe('2026-12-01');
      expect(page.items[0].expectedPaise).toBe(50_000);
    });

    it('uses only the term of the candidate own vendor', async () => {
      const { service } = setup(
        [[sub('s1', { joining: joiningOn('2026-12-01') })]],
        [{ ...flatTerm, vendorId: 'v-2' }],
      );
      const page = await service.forecast(OWNER, QUERY);
      // No job term for v-1: priced by the vendor's own flat terms.
      expect(page.items[0].expectedPaise).toBe(100_000);
    });

    it('a percent of revenue is unknown until invoiced, then uses the newest line of the placement', async () => {
      const percent = {
        ...flatTerm,
        kind: 'PERCENT_OF_REVENUE',
        amountPaise: null,
        basisPoints: 500,
      };
      const old: Line = {
        feePaise: 100_000,
        createdAt: new Date('2026-11-01T00:00:00Z'),
      };
      const newer: Line = {
        feePaise: 200_000,
        createdAt: new Date('2026-11-05T00:00:00Z'),
      };
      const { service } = setup(
        [
          [
            sub('s1', { joining: joiningOn('2026-12-01') }),
            sub('s2', {
              invoiceLines: [old],
              joining: joiningOn('2026-12-01', null, [newer]),
            }),
            sub('s3', { invoiceLines: [old] }),
          ],
        ],
        [percent],
      );
      const page = await service.forecast(OWNER, QUERY);
      const byId = new Map(page.items.map((i) => [i.id, i]));
      expect(byId.get('s1')).toMatchObject({
        expectedPaise: null,
        flatPaise: null,
      });
      // 5% of the newest line, ₹2,000.
      expect(byId.get('s2')?.expectedPaise).toBe(10_000);
      expect(byId.get('s3')?.expectedPaise).toBe(5_000);
      expect(page.totals.unpricedCount).toBe(1);
      expect(page.totals.expectedPaise).toBe(15_000);
    });

    it('a closure slab prices at the tier the month reaches with this joining, counting the month once', async () => {
      const slab = {
        ...flatTerm,
        kind: 'CLOSURE_SLAB',
        amountPaise: null,
        slabs: [
          { fromJoinings: 1, amountPaise: 30_000 },
          { fromJoinings: 3, amountPaise: 50_000 },
        ],
      };
      const { service, tx } = setup(
        [
          [
            sub('s1', { joining: joiningOn('2026-12-01') }),
            sub('s2', { joining: joiningOn('2026-12-20') }),
            sub('s3', { joining: joiningOn('2027-01-02') }),
          ],
        ],
        [slab],
        2,
      );
      const page = await service.forecast(OWNER, QUERY);
      // Two already joined in December: this one is the third, so the second tier.
      const byId = new Map(page.items.map((i) => [i.id, i.expectedPaise]));
      expect(byId.get('s1')).toBe(50_000);
      expect(byId.get('s2')).toBe(50_000);
      expect(byId.get('s3')).toBe(50_000);
      // One count per (job, vendor, month): December once, January once.
      expect(tx.joining.count).toHaveBeenCalledTimes(2);
    });

    it('two Selected in one month are both priced at the tier the month reaches with both (the payout audit)', async () => {
      const slab = {
        ...flatTerm,
        kind: 'CLOSURE_SLAB',
        amountPaise: null,
        slabs: [
          { fromJoinings: 1, amountPaise: 30_000 },
          { fromJoinings: 3, amountPaise: 50_000 },
        ],
      };
      // One joined in January; two Selected expected in January: three in all, the second tier.
      const { service, tx } = setup(
        [
          [
            sub('s1', { joining: joiningOn('2027-01-05') }),
            sub('s2', { joining: joiningOn('2027-01-20') }),
          ],
        ],
        [slab],
        1,
        2,
      );
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items.map((i) => i.expectedPaise)).toEqual([50_000, 50_000]);
      // Counted once per (job, vendor, month), whatever the page or filters.
      expect(tx.submission.count).toHaveBeenCalledTimes(1);
      const where = JSON.stringify(tx.submission.count.mock.calls[0][0].where);
      expect(where).toContain('"stage":"SELECTED"');
      expect(where).toContain('"vendorId"');
      expect(where).toContain('2027-01-01');
      expect(where).toContain('2027-02-01');
      expect(where).toContain('"vendorPayouts"');
      // Not today's month: a Selected with no joining date is priced on today, not counted in January.
      expect(where).not.toContain('"is":null');
    });

    it("counts a Selected with no joining date in today's month", async () => {
      const slab = {
        ...flatTerm,
        kind: 'CLOSURE_SLAB',
        amountPaise: null,
        slabs: [{ fromJoinings: 1, amountPaise: 30_000 }],
      };
      const { service, tx } = setup([[sub('s1')]], [slab], 0, 0);
      const page = await service.forecast(OWNER, QUERY);
      // A count of 0 never prices below this placement itself.
      expect(page.items[0].expectedPaise).toBe(30_000);
      const where = JSON.stringify(tx.submission.count.mock.calls[0][0].where);
      expect(where).toContain('"is":null');
      expect(where).toContain('2026-12-01');
    });

    it('a closure slab with no joining date counts in the month of today', async () => {
      const slab = {
        ...flatTerm,
        kind: 'CLOSURE_SLAB',
        amountPaise: null,
        slabs: [{ fromJoinings: 1, amountPaise: 30_000 }],
      };
      const { service, tx } = setup([[sub('s1')]], [slab], 0);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items[0].expectedPaise).toBe(30_000);
      const where = tx.joining.count.mock.calls[0][0].where;
      expect(JSON.stringify(where)).toContain('2026-12-01');
    });

    it('does not count the month for a flat term', async () => {
      const { service, tx } = setup(
        [[sub('s1', { joining: joiningOn('2026-12-01') })]],
        [flatTerm],
      );
      await service.forecast(OWNER, QUERY);
      expect(tx.joining.count).not.toHaveBeenCalled();
    });
  });

  describe('batches, order and paging', () => {
    it('continues after a full batch from the last id, and sums all batches', async () => {
      const first = Array.from({ length: 500 }, (_, i) =>
        sub(`s-${String(i).padStart(3, '0')}`),
      );
      const second = [sub('s-500'), sub('s-501'), sub('s-502')];
      const { tx, service } = setup([first, second]);
      const page = await service.forecast(OWNER, QUERY);
      expect(tx.submission.findMany).toHaveBeenCalledTimes(2);
      expect(tx.submission.findMany.mock.calls[0][0]).not.toHaveProperty(
        'cursor',
      );
      expect(tx.submission.findMany.mock.calls[1][0].cursor).toEqual({
        id: 's-499',
      });
      expect(tx.submission.findMany.mock.calls[1][0].skip).toBe(1);
      expect(page.total).toBe(503);
      expect(page.items).toHaveLength(20);
      expect(page.totals.expectedPaise).toBe(503 * 100_000);
    });

    it('stops after a short batch', async () => {
      const { tx, service } = setup([[sub('s1'), sub('s2'), sub('s3')]]);
      await service.forecast(OWNER, QUERY);
      expect(tx.submission.findMany).toHaveBeenCalledTimes(1);
    });

    it('sorts by due day, undated last, then candidate name, then id', async () => {
      const { service } = setup([
        [
          sub('a', { name: 'Zoya' }),
          sub('b', { name: 'Deepa', joining: joiningOn('2026-12-01') }),
          sub('c', { name: 'Asha', joining: joiningOn('2026-12-01') }),
          sub('e', { name: 'Deepa', joining: joiningOn('2026-12-01') }),
          sub('d', { name: 'Deepa', joining: joiningOn('2026-11-20') }),
        ],
      ]);
      const page = await service.forecast(OWNER, QUERY);
      expect(page.items.map((i) => i.id)).toEqual(['d', 'c', 'b', 'e', 'a']);
      expect(page.totals.nextDueOn).toBe('2026-11-30');
    });

    it('cuts a page and keeps the totals over every match; a page past the end is empty', async () => {
      const rows = ['s1', 's2', 's3'].map((id) => sub(id));
      const second = setup([rows]);
      const page2 = await second.service.forecast(OWNER, {
        page: 2,
        pageSize: 2,
      });
      expect(page2.items.map((i) => i.id)).toEqual(['s3']);
      const past = setup([rows]);
      const page3 = await past.service.forecast(OWNER, {
        page: 3,
        pageSize: 2,
      });
      expect(page3.items).toEqual([]);
      expect(page3.total).toBe(3);
      expect(page3.totals.count).toBe(3);
      expect(page3.totals.expectedPaise).toBe(300_000);
    });
  });
});
