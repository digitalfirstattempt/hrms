import { SLA_CLOCKS } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { inAgency } from '../common/agency.js';
import { vendorCandidateScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  DAY_MS,
  HOUR_MS,
  feedbackWhere,
  stageClockWhere,
} from '../sla/sla-clock.js';
import type { ListVendorSlaQuery } from './dto/vendor-sla.dto.js';
import { VendorPortalSlaService } from './vendor-portal-sla.service.js';

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  agencyName: 'Kumar Staffing',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: 'manager-1',
  verificationStatus: 'APPROVED',
  userId: 'login-1',
  isMain: true,
};
const seat: VendorSession = { ...vendor, userId: 'seat-9', isMain: false };

const NOW = new Date('2026-12-06T10:00:00.000Z');
// The agency's targets: feedback 24 h, shortlist 36 h, joining 7 days.
const SETTINGS: Record<string, number> = {
  'sla.feedbackHours': 24,
  'sla.shortlistHours': 36,
  'sla.joiningDays': 7,
};
const TARGET = {
  FEEDBACK: 24 * HOUR_MS,
  SHORTLIST: 36 * HOUR_MS,
  JOINING: 7 * DAY_MS,
};

const query = (over: Partial<ListVendorSlaQuery>) =>
  Object.assign({ page: 1, pageSize: 20 }, over) as ListVendorSlaQuery;

const candidateOf = (session: VendorSession) => ({
  AND: [inAgency(session), vendorCandidateScope(session)],
});

function setup() {
  const tx = {
    interview: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    submission: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const settings = {
    get: vi.fn((key: string) => Promise.resolve(SETTINGS[key])),
  };
  const service = new VendorPortalSlaService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { tx, prisma, settings, service };
}

const stageRow = (startedAt: Date, id = 'cand-1') => ({
  candidate: { id, name: 'Deepa' },
  stageChanges: [{ createdAt: startedAt }],
});

describe('VendorPortalSlaService.list', () => {
  it('reads the targets of the vendor’s own agency, in one read transaction', async () => {
    const { prisma, settings, service } = setup();
    await service.list(vendor, query({ clock: 'SHORTLIST' }), NOW);
    for (const key of Object.keys(SETTINGS)) {
      expect(settings.get).toHaveBeenCalledWith(key, vendor.agencyId);
    }
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  describe('counts', () => {
    it('gives each clock its running and past-target counts and its target in whole hours', async () => {
      const { tx, service } = setup();
      // Interviews: 5 running, 2 past. Shortlist 7 and 3. Joining 4 and 1.
      tx.interview.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
      tx.submission.count.mockImplementation(
        (args: { where: { AND: unknown[] } }) => {
          const clockWhere = JSON.stringify(args.where.AND[0]);
          const joining = clockWhere.includes('SELECTED');
          const past = clockWhere.includes('"none"');
          return Promise.resolve(joining ? (past ? 1 : 4) : past ? 3 : 7);
        },
      );
      const page = await service.list(
        vendor,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(page.counts).toEqual([
        { clock: 'FEEDBACK', running: 5, pastTarget: 2, targetHours: 24 },
        { clock: 'SHORTLIST', running: 7, pastTarget: 3, targetHours: 36 },
        { clock: 'JOINING', running: 4, pastTarget: 1, targetHours: 168 },
      ]);
      expect(page.counts.map((c) => c.clock)).toEqual([...SLA_CLOCKS]);
    });

    it('counts running with no window and past target with a cutoff of now minus the clock’s target', async () => {
      const { tx, service } = setup();
      await service.list(vendor, query({ clock: 'FEEDBACK' }), NOW);
      const candidate = candidateOf(vendor);
      const past = (clock: keyof typeof TARGET) => ({
        state: 'BREACHED' as const,
        cutoff: new Date(NOW.getTime() - TARGET[clock]),
      });
      expect(tx.interview.count).toHaveBeenCalledWith({
        where: {
          AND: [feedbackWhere(NOW, null), { submission: { candidate } }],
        },
      });
      expect(tx.interview.count).toHaveBeenCalledWith({
        where: {
          AND: [
            feedbackWhere(NOW, past('FEEDBACK')),
            { submission: { candidate } },
          ],
        },
      });
      for (const clock of ['SHORTLIST', 'JOINING'] as const) {
        expect(tx.submission.count).toHaveBeenCalledWith({
          where: { AND: [stageClockWhere(clock, null), { candidate }] },
        });
        expect(tx.submission.count).toHaveBeenCalledWith({
          where: { AND: [stageClockWhere(clock, past(clock)), { candidate }] },
        });
      }
    });

    it('is the same for the vendor with nothing running: zero counts and no rows', async () => {
      const { service } = setup();
      const page = await service.list(
        vendor,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(
        page.counts.every((c) => c.running === 0 && c.pastTarget === 0),
      ).toBe(true);
    });
  });

  describe('a stage clock (shortlist, joining)', () => {
    it('lists the vendor’s own candidates, oldest update first, and starts the clock at the latest stage change', async () => {
      const { tx, service } = setup();
      tx.submission.findMany.mockResolvedValue([
        stageRow(new Date('2026-12-05T10:00:00.000Z')),
      ]);
      tx.submission.count.mockResolvedValue(1);
      const page = await service.list(
        vendor,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      const args = tx.submission.findMany.mock.calls[0]![0];
      expect(args.where).toEqual({
        AND: [
          stageClockWhere('SHORTLIST', null),
          { candidate: candidateOf(vendor) },
        ],
      });
      expect(args).toMatchObject({
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
        select: {
          candidate: { select: { id: true, name: true } },
          stageChanges: {
            select: { createdAt: true },
            orderBy: [{ createdAt: 'desc' }],
            take: 1,
          },
        },
      });
      expect(page.items).toEqual([
        {
          clock: 'SHORTLIST',
          candidate: { id: 'cand-1', name: 'Deepa' },
          startedAt: '2026-12-05T10:00:00.000Z',
          interviewAt: null,
          timeSet: true,
          elapsedHours: 24,
          state: 'ON_TRACK',
        },
      ]);
    });

    it('never reads interviews for a stage clock rows', async () => {
      const { tx, service } = setup();
      await service.list(vendor, query({ clock: 'JOINING' }), NOW);
      expect(tx.interview.findMany).not.toHaveBeenCalled();
    });

    it('counts the rows with the same where as the page', async () => {
      const { tx, service } = setup();
      tx.submission.count.mockResolvedValue(3);
      await service.list(vendor, query({ clock: 'SHORTLIST' }), NOW);
      const rowsWhere = tx.submission.findMany.mock.calls[0]![0].where;
      expect(tx.submission.count).toHaveBeenCalledWith({ where: rowsWhere });
    });

    it('narrows to a recruiter seat’s own candidates for a seat login', async () => {
      const { tx, service } = setup();
      await service.list(seat, query({ clock: 'SHORTLIST' }), NOW);
      expect(tx.submission.findMany.mock.calls[0]![0].where).toEqual({
        AND: [
          stageClockWhere('SHORTLIST', null),
          { candidate: candidateOf(seat) },
        ],
      });
      expect(JSON.stringify(candidateOf(seat))).toContain('seat-9');
    });

    it.each(['BREACHED', 'ON_TRACK'] as const)(
      'with state %s filters on now minus this clock’s own target',
      async (state) => {
        const { tx, service } = setup();
        await service.list(vendor, query({ clock: 'SHORTLIST', state }), NOW);
        expect(tx.submission.findMany.mock.calls[0]![0].where).toEqual({
          AND: [
            stageClockWhere('SHORTLIST', {
              state,
              cutoff: new Date(NOW.getTime() - 36 * HOUR_MS),
            }),
            { candidate: candidateOf(vendor) },
          ],
        });
      },
    );

    it('returns no items for a page past the end, with the total and counts intact', async () => {
      const { tx, service } = setup();
      tx.submission.count.mockResolvedValue(3);
      const page = await service.list(
        vendor,
        query({ clock: 'SHORTLIST', page: 99 }),
        NOW,
      );
      expect(page).toMatchObject({
        items: [],
        total: 3,
        page: 99,
        pageSize: 20,
      });
      expect(page.counts).toHaveLength(SLA_CLOCKS.length);
      expect(tx.submission.findMany.mock.calls[0]![0].skip).toBe(98 * 20);
    });
  });

  describe('the feedback clock', () => {
    it('reads interviews of the vendor’s candidates, earliest first, and not submissions rows', async () => {
      const { tx, service } = setup();
      tx.interview.findMany.mockResolvedValue([
        {
          scheduledAt: new Date('2026-12-05T04:00:00.000Z'),
          timeSet: true,
          submission: { candidate: { id: 'cand-2', name: 'Deepa B' } },
        },
      ]);
      tx.interview.count.mockResolvedValue(1);
      const page = await service.list(
        vendor,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      const args = tx.interview.findMany.mock.calls[0]![0];
      expect(args.where).toEqual({
        AND: [
          feedbackWhere(NOW, null),
          { submission: { candidate: candidateOf(vendor) } },
        ],
      });
      expect(args).toMatchObject({
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        select: {
          scheduledAt: true,
          timeSet: true,
          submission: {
            select: { candidate: { select: { id: true, name: true } } },
          },
        },
      });
      expect(tx.submission.findMany).not.toHaveBeenCalled();
      expect(tx.interview.count).toHaveBeenCalledWith({ where: args.where });
      expect(page.items).toEqual([
        {
          clock: 'FEEDBACK',
          candidate: { id: 'cand-2', name: 'Deepa B' },
          startedAt: '2026-12-05T04:00:00.000Z',
          interviewAt: '2026-12-05T04:00:00.000Z',
          timeSet: true,
          // 30 h since the start against a 24 h target.
          elapsedHours: 30,
          state: 'BREACHED',
        },
      ]);
    });

    it('starts a day-only round at the end of its day, and says the time was not set', async () => {
      const { tx, service } = setup();
      // A day-only round on 5 Dec (India midnight): the clock starts a day later.
      tx.interview.findMany.mockResolvedValue([
        {
          scheduledAt: new Date('2026-12-04T18:30:00.000Z'),
          timeSet: false,
          submission: { candidate: { id: 'cand-3', name: 'Deepa C' } },
        },
      ]);
      const page = await service.list(
        vendor,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(page.items[0]).toMatchObject({
        interviewAt: '2026-12-04T18:30:00.000Z',
        startedAt: '2026-12-05T18:30:00.000Z',
        timeSet: false,
        elapsedHours: 15,
        state: 'ON_TRACK',
      });
    });

    it('filters a state on the feedback target', async () => {
      const { tx, service } = setup();
      await service.list(
        vendor,
        query({ clock: 'FEEDBACK', state: 'BREACHED' }),
        NOW,
      );
      expect(tx.interview.findMany.mock.calls[0]![0].where).toEqual({
        AND: [
          feedbackWhere(NOW, {
            state: 'BREACHED',
            cutoff: new Date(NOW.getTime() - 24 * HOUR_MS),
          }),
          { submission: { candidate: candidateOf(vendor) } },
        ],
      });
    });
  });

  describe('a row’s state and hours', () => {
    async function rowAt(startedAt: Date) {
      const { tx, service } = setup();
      tx.submission.findMany.mockResolvedValue([stageRow(startedAt)]);
      const page = await service.list(
        vendor,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      return page.items[0]!;
    }

    it('is BREACHED exactly at the due instant and ON_TRACK one millisecond before it', async () => {
      const due = new Date(NOW.getTime() - TARGET.SHORTLIST);
      expect((await rowAt(due)).state).toBe('BREACHED');
      expect((await rowAt(new Date(due.getTime() + 1))).state).toBe('ON_TRACK');
    });

    it('floors the elapsed time to whole hours', async () => {
      const started = new Date(NOW.getTime() - (25 * HOUR_MS + 59 * 60_000));
      expect((await rowAt(started)).elapsedHours).toBe(25);
    });

    it('has zero elapsed hours, and is on track, for a start after now', async () => {
      const row = await rowAt(new Date(NOW.getTime() + 2 * HOUR_MS));
      expect(row.elapsedHours).toBe(0);
      expect(row.state).toBe('ON_TRACK');
    });

    it('uses the joining target in days for the joining clock', async () => {
      const { tx, service } = setup();
      tx.submission.findMany.mockResolvedValue([
        stageRow(new Date(NOW.getTime() - 7 * DAY_MS)),
      ]);
      const page = await service.list(vendor, query({ clock: 'JOINING' }), NOW);
      expect(page.items[0]).toMatchObject({
        clock: 'JOINING',
        elapsedHours: 168,
        state: 'BREACHED',
      });
    });
  });

  it('echoes the page and page size and selects no staff, client or requirement', async () => {
    const { tx, service } = setup();
    const page = await service.list(
      vendor,
      query({ clock: 'SHORTLIST', page: 2, pageSize: 5 }),
      NOW,
    );
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    const select = JSON.stringify(
      tx.submission.findMany.mock.calls[0]![0].select,
    );
    expect(select).not.toMatch(/requirement|client|owner|changedBy/i);
  });
});

describe('VendorPortalSlaService stage clock needs a stage log row (r2-15)', () => {
  it.each(['SHORTLIST', 'JOINING'] as const)(
    'reads only %s submissions with at least one stage change, so a row never lacks its start time',
    async (clock) => {
      const { tx, service } = setup();
      await service.list(vendor, query({ clock }), NOW);
      const where = tx.submission.findMany.mock.calls[0]![0].where;
      expect(JSON.stringify(where)).toContain(
        JSON.stringify({ stageChanges: { some: {} } }),
      );
      // The same guard holds for the totals above the list.
      for (const [args] of tx.submission.count.mock.calls) {
        expect(JSON.stringify(args.where)).toContain(
          JSON.stringify({ stageChanges: { some: {} } }),
        );
      }
    },
  );

  it('gives a start in the future an elapsed time of 0 hours, never negative', async () => {
    const { tx, service } = setup();
    tx.submission.findMany.mockResolvedValue([
      stageRow(new Date(NOW.getTime() + HOUR_MS)),
    ]);
    const page = await service.list(vendor, query({ clock: 'SHORTLIST' }), NOW);
    expect(page.items[0]).toMatchObject({
      elapsedHours: 0,
      state: 'ON_TRACK',
    });
  });
});
