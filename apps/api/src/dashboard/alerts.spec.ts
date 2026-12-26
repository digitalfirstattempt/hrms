import { ALERT_ITEMS_MAX, ALERTS, ROLES, alertsForRole } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { decidablePendingRevision } from '../clients/fee-revisions.js';
import { pendingInterviewWhere } from '../common/interview-outcome.js';
import { dashboardAlerts } from './alerts.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-10-14T20:00:00Z'); // 15 Oct 01:30 in India
const CTX = {
  now: NOW,
  today: '2026-10-15',
  contractAlertDays: 7,
  // September's payroll is paid out on 18 Oct: three days ahead, inside the 5-day window.
  fundingPayoutDay: 18,
  fundingAlertDays: 5,
};

function setup(total = 3) {
  const count = () => vi.fn().mockResolvedValue(total);
  const db = {
    dailyFeedback: { count: count() },
    joining: { count: count() },
    interview: { count: count() },
    vendorPayout: { count: count(), fields: {} },
    clientAgreement: { count: count() },
    client: { count: vi.fn().mockResolvedValue(0) },
    clientRateEscalation: { count: count() },
    clientEscalation: {
      count: count(),
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'e1',
          note: 'Two joiners did not report.',
          client: { id: 'c1', name: 'Deepa Textiles' },
        },
      ]),
    },
    clientFeeRevision: {
      count: count(),
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'r1',
          effectiveFrom: new Date('2026-11-12T00:00:00Z'),
          client: { id: 'c2', name: 'Deepa Mills' },
        },
      ]),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ total }]),
  };
  return {
    db,
    run: (role: (typeof ROLES)[number], mayView = (_slug: string) => true) =>
      dashboardAlerts(
        db as unknown as Prisma.TransactionClient,
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        CTX,
        mayView,
      ),
  };
}

describe('dashboardAlerts', () => {
  it('leaves out the alerts of a page the caller may not open, uncounted (T-2508)', async () => {
    const { run } = setup(3);
    const kinds = (await run('ACCOUNTS', (slug) => slug !== 'invoices')).map(
      (a) => a.kind,
    );
    expect(kinds).toEqual(
      alertsForRole('ACCOUNTS').filter(
        (k) => k !== 'INVOICES_TO_RAISE' && k !== 'BILLING_DUE',
      ),
    );
  });

  it('sends each role the alerts it can act on, with label, link and count, in registry order', async () => {
    for (const role of ROLES) {
      const { run } = setup(3);
      const alerts = await run(role);
      expect(alerts.map((a) => a.kind)).toEqual(alertsForRole(role));
      for (const alert of alerts) {
        const { items, ...rest } = alert;
        expect(rest).toEqual({
          kind: alert.kind,
          label: ALERTS[alert.kind].label,
          href: ALERTS[alert.kind].href,
          count: 3,
        });
        expect(items !== undefined).toBe(
          alert.kind === 'CLIENT_ESCALATIONS_OPEN' ||
            alert.kind === 'FEE_REVISIONS_PENDING' ||
            alert.kind === 'FUNDING_SHORTAGES',
        );
      }
    }
  });

  it('counts nothing for a kind the role does not get', async () => {
    const { db, run } = setup();
    await run('RECRUITER');
    expect(db.dailyFeedback.count).not.toHaveBeenCalled();
    expect(db.joining.count).not.toHaveBeenCalled();
    expect(db.vendorPayout.count).not.toHaveBeenCalled();
    expect(db.interview.count).toHaveBeenCalledTimes(1);
  });

  it('keeps a zero count so the role still sees the alert', async () => {
    const { run } = setup(0);
    const alerts = await run('BOSS');
    expect(alerts).toHaveLength(alertsForRole('BOSS').length);
    expect(alerts.every((a) => a.count === 0)).toBe(true);
  });

  it('counts joinings on tomorrow in India, for live submissions, over the caller scope with AND', async () => {
    const { db, run } = setup();
    await run('TL');
    const and = db.joining.count.mock.calls[0][0].where.AND;
    expect(and).toHaveLength(3);
    expect(and).toContainEqual({
      joiningDate: {
        gte: new Date('2026-10-16T00:00:00.000Z'),
        lt: new Date('2026-10-17T00:00:00.000Z'),
      },
    });
    expect(JSON.stringify(and)).toContain('archivedAt');
    // The totals reach: a vendor's rows still count (T-2486a).
    expect(JSON.stringify(and[0])).toContain('"reportsToId"');
    expect(JSON.stringify(and)).not.toContain('vendorId');
    expect(JSON.stringify(db.interview.count.mock.calls)).not.toContain(
      'vendorId',
    );
  });

  it('counts the Pending interviews, the list its link opens (T-2507)', async () => {
    const { db, run } = setup();
    await run('MANAGER');
    const and = db.interview.count.mock.calls[0][0].where.AND;
    // A day-only round counts only once its India day is over (T-2157).
    expect(and).toContainEqual(pendingInterviewWhere(NOW));
    expect(ALERTS.INTERVIEWS_TO_UPDATE.href).toBe(
      '/interviews?when=PAST&status=PENDING',
    );
  });

  it('counts feedback not yet reviewed and payouts still due, each over its scope', async () => {
    const { db, run } = setup();
    await run('BOSS');
    expect(db.dailyFeedback.count.mock.calls[0][0].where.AND).toContainEqual({
      reviewedAt: null,
    });
    expect(db.vendorPayout.count.mock.calls[0][0].where.AND).toContainEqual({
      status: 'DUE',
    });
  });

  it('counts open escalations of live clients over the caller scope, and lists the newest few as client links', async () => {
    const { db, run } = setup();
    const alerts = await run('MANAGER');
    const and = db.clientEscalation.count.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ status: 'OPEN' });
    expect(and).toContainEqual({ client: { archivedAt: null } });
    expect(and).toContainEqual({ client: { managerId: ME } });
    const query = db.clientEscalation.findMany.mock.calls[0][0];
    expect(query.where.AND).toEqual(and);
    expect(query.take).toBe(ALERT_ITEMS_MAX);
    expect(query.orderBy[0]).toEqual({ createdAt: 'desc' });
    expect(
      alerts.find((a) => a.kind === 'CLIENT_ESCALATIONS_OPEN')?.items,
    ).toEqual([
      {
        id: 'e1',
        label: 'Deepa Textiles',
        detail: 'Two joiners did not report.',
        href: '/clients?open=c1',
      },
    ]);
  });

  it('reads no escalations for a role without the alert, and no items at a count of zero', async () => {
    const recruiter = setup();
    await recruiter.run('RECRUITER');
    expect(recruiter.db.clientEscalation.count).not.toHaveBeenCalled();
    const none = setup(0);
    const alerts = await none.run('BOSS');
    expect(none.db.clientEscalation.findMany).not.toHaveBeenCalled();
    expect(alerts.every((a) => a.items === undefined)).toBe(true);
  });
});

describe('fee revision alert (T-1370)', () => {
  it('goes to the Owner and Manager only', () => {
    for (const role of ROLES) {
      expect(alertsForRole(role).includes('FEE_REVISIONS_PENDING')).toBe(
        role === 'BOSS' || role === 'MANAGER',
      );
    }
  });

  it("counts a Manager's pending revisions on their clients, never their own requests, and lists them as client links", async () => {
    const { db, run } = setup();
    const alerts = await run('MANAGER');
    const and = db.clientFeeRevision.count.mock.calls[0][0].where.AND;
    // The revision filter is the one `GET /clients?feeRevision=PENDING` uses (T-1380).
    expect(and).toContainEqual(
      decidablePendingRevision({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'MANAGER',
      }),
    );
    expect(and).toContainEqual({ client: { managerId: ME } });
    expect(and).toContainEqual({ client: { archivedAt: null } });
    const query = db.clientFeeRevision.findMany.mock.calls[0][0];
    expect(query.where.AND).toEqual(and);
    expect(query.take).toBe(ALERT_ITEMS_MAX);
    expect(
      alerts.find((a) => a.kind === 'FEE_REVISIONS_PENDING')?.items,
    ).toEqual([
      {
        id: 'r1',
        label: 'Deepa Mills',
        detail: 'Fee change from 12 Nov 2026',
        href: '/clients?open=c2',
      },
    ]);
  });

  it("counts the Owner's own requests too, over every client", async () => {
    const { db, run } = setup();
    await run('BOSS');
    const and = db.clientFeeRevision.count.mock.calls[0][0].where.AND;
    expect(and).toContainEqual(
      decidablePendingRevision({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'BOSS',
      }),
    );
    expect(JSON.stringify(and)).not.toContain('requestedById');
  });

  it('reads nothing for roles without the alert', async () => {
    const { db, run } = setup();
    for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const)
      await run(role);
    expect(db.clientFeeRevision.count).not.toHaveBeenCalled();
  });
});

describe('renewal alerts (T-908)', () => {
  it('goes to the Owner and Manager only, counted under the contract alert window', async () => {
    expect(alertsForRole('BOSS')).toEqual(
      expect.arrayContaining([
        'AGREEMENT_RENEWALS_OPEN',
        'RATE_ESCALATIONS_DUE',
      ]),
    );
    expect(alertsForRole('ACCOUNTS')).not.toContain('AGREEMENT_RENEWALS_OPEN');
    const { db, run } = setup(2);
    db.client.count.mockResolvedValue(3);
    const alerts = await run('MANAGER');
    const and = db.clientAgreement.count.mock.calls[0][0].where.AND;
    expect(JSON.stringify(and)).toContain('2026-10-22'); // today + 7 days
    // Two agreements and three contract dates on the client itself (T-2507), like the Renewals page.
    expect(
      alerts.find((a) => a.kind === 'AGREEMENT_RENEWALS_OPEN')?.count,
    ).toBe(5);
    expect(db.clientRateEscalation.count).toHaveBeenCalledTimes(1);
  });
});
