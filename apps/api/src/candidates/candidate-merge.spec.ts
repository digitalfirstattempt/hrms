import type { Prisma } from '../generated/prisma/client.js';
import { countsOf, planMerge } from './candidate-merge.js';

type Rows = {
  survivor?: object;
  loser?: object;
  loserSubmissions?: object[];
  survivorSubmissions?: { requirementId: string }[];
  tickets?: object[];
  openPrivacy?: number;
  loserLead?: boolean;
  survivorLead?: boolean;
  loserNotes?: number;
};

const ids = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));

/** Just enough of the transaction client for `planMerge`: it only reads. */
function fakeDb(rows: Rows = {}): Prisma.TransactionClient {
  const base = { archivedAt: null, erasedAt: null, vendorId: null };
  const find = vi.fn(async ({ where }: { where: { id: string } }) =>
    where.id === 'S'
      ? { id: 'S', code: 1, name: 'Deepa', ...base, ...rows.survivor }
      : {
          id: 'L',
          code: 2,
          name: 'Deepa Two',
          vendorConsentAt: null,
          vendorRemark: null,
          ...base,
          ...rows.loser,
        },
  );
  const db = {
    candidate: { findUniqueOrThrow: find },
    submission: {
      findMany: vi.fn(async ({ where }: { where: { candidateId: string } }) =>
        where.candidateId === 'L'
          ? (rows.loserSubmissions ?? [])
          : (rows.survivorSubmissions ?? []),
      ),
    },
    candidateNote: {
      findMany: vi.fn(async () => ids('n', rows.loserNotes ?? 0)),
    },
    candidateContact: { findMany: vi.fn(async () => []) },
    candidateConsentEvent: { findMany: vi.fn(async () => []) },
    candidatePrivacyRequest: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => rows.openPrivacy ?? 0),
    },
    task: { findMany: vi.fn(async () => []) },
    vendorTicket: { findMany: vi.fn(async () => rows.tickets ?? []) },
    lead: {
      findFirst: vi.fn(async ({ where }: { where: { candidateId: string } }) =>
        where.candidateId === 'L'
          ? rows.loserLead
            ? { id: 'lead-l' }
            : null
          : rows.survivorLead
            ? { id: 'lead-s' }
            : null,
      ),
    },
  };
  return db as unknown as Prisma.TransactionClient;
}

const sub = (
  id: string,
  requirementId: string,
  archivedAt: Date | null = null,
) => ({
  id,
  requirementId,
  archivedAt,
});

describe('planMerge', () => {
  it('moves everything and has no blockers for a plain duplicate', async () => {
    const plan = await planMerge(
      fakeDb({
        loserSubmissions: [sub('a', 'r1'), sub('b', 'r2')],
        survivorSubmissions: [{ requirementId: 'r3' }],
        loserNotes: 2,
        loserLead: true,
      }),
      'S',
      'L',
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.moved.submissions).toEqual(['a', 'b']);
    expect(plan.moved.notes).toEqual(['n0', 'n1']);
    expect(plan.moved.leads).toEqual(['lead-l']);
    expect(plan.vendor).toBeNull();
  });

  it('blocks a live submission for a job the survivor is already on, and leaves it out of the move', async () => {
    const plan = await planMerge(
      fakeDb({
        loserSubmissions: [sub('a', 'r1'), sub('b', 'r2')],
        survivorSubmissions: [{ requirementId: 'r1' }],
      }),
      'S',
      'L',
    );
    expect(plan.blockers).toEqual([expect.stringMatching(/already on/)]);
    expect(plan.moved.submissions).toEqual(['b']);
  });

  it('lets an archived clashing submission stay behind without blocking', async () => {
    const plan = await planMerge(
      fakeDb({
        loserSubmissions: [sub('a', 'r1', new Date())],
        survivorSubmissions: [{ requirementId: 'r1' }],
      }),
      'S',
      'L',
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.moved.submissions).toEqual([]);
  });

  it('keeps the survivor lead when it has one', async () => {
    const plan = await planMerge(
      fakeDb({ loserLead: true, survivorLead: true }),
      'S',
      'L',
    );
    expect(plan.moved.leads).toEqual([]);
  });

  it('blocks archived, erased, privacy, ticket and vendor conflicts', async () => {
    const archived = await planMerge(
      fakeDb({ loser: { archivedAt: new Date() } }),
      'S',
      'L',
    );
    expect(archived.blockers).toEqual([expect.stringMatching(/archived/)]);
    const erased = await planMerge(
      fakeDb({ survivor: { erasedAt: new Date() } }),
      'S',
      'L',
    );
    expect(erased.blockers).toEqual([expect.stringMatching(/erased/)]);
    const privacy = await planMerge(fakeDb({ openPrivacy: 1 }), 'S', 'L');
    expect(privacy.blockers).toEqual([
      expect.stringMatching(/privacy request/),
    ]);
    const open = (id: string, candidateId: string, status = 'OPEN') => ({
      id,
      candidateId,
      status,
    });
    const both = await planMerge(
      fakeDb({ tickets: [open('t1', 'L'), open('t2', 'S', 'IN_REVIEW')] }),
      'S',
      'L',
    );
    expect(both.blockers).toEqual([
      expect.stringMatching(/open vendor ticket/),
    ]);
    // A closed ticket on the survivor does not block; the duplicate's moves.
    const closed = await planMerge(
      fakeDb({ tickets: [open('t1', 'L'), open('t2', 'S', 'RESOLVED')] }),
      'S',
      'L',
    );
    expect(closed.blockers).toEqual([]);
    expect(closed.moved.vendorTickets).toEqual(['t1']);
    const vendors = await planMerge(
      fakeDb({ survivor: { vendorId: 'v1' }, loser: { vendorId: 'v2' } }),
      'S',
      'L',
    );
    expect(vendors.blockers).toEqual([
      expect.stringMatching(/different vendors/),
    ]);
  });

  it('takes the vendor only when the survivor has none, and keeps the same vendor quiet', async () => {
    const consent = new Date('2026-01-01');
    const adopts = await planMerge(
      fakeDb({
        loser: {
          vendorId: 'v1',
          vendorConsentAt: consent,
          vendorRemark: 'Good',
        },
      }),
      'S',
      'L',
    );
    expect(adopts.vendor).toEqual({
      vendorId: 'v1',
      vendorConsentAt: consent,
      vendorRemark: 'Good',
    });
    const same = await planMerge(
      fakeDb({ survivor: { vendorId: 'v1' }, loser: { vendorId: 'v1' } }),
      'S',
      'L',
    );
    expect(same.blockers).toEqual([]);
    expect(same.vendor).toBeNull();
    const kept = await planMerge(
      fakeDb({ survivor: { vendorId: 'v1' } }),
      'S',
      'L',
    );
    expect(kept.vendor).toBeNull();
  });
});

describe('planMerge custom fields (T-845)', () => {
  it('adopts the duplicate values the survivor lacks and keeps the survivor own', async () => {
    const plan = await planMerge(
      fakeDb({
        survivor: { customFields: { a: 'mine' } },
        loser: { customFields: { a: 'theirs', b: 2, c: false } },
      }),
      'S',
      'L',
    );
    expect(plan.customFields).toEqual({ b: 2, c: false });
  });

  it('adopts nothing when neither record has values', async () => {
    const plan = await planMerge(fakeDb(), 'S', 'L');
    expect(plan.customFields).toEqual({});
  });
});

describe('countsOf', () => {
  it('counts each kind and treats anything unexpected as zero', () => {
    expect(
      countsOf({ submissions: ['a', 'b'], notes: ['n'], tasks: 'x' }),
    ).toEqual({
      submissions: 2,
      notes: 1,
      contacts: 0,
      consentEvents: 0,
      privacyRequests: 0,
      tasks: 0,
      vendorTickets: 0,
      leads: 0,
    });
    for (const bad of [null, [], 'x', 3]) {
      expect(
        Object.values(countsOf(bad as Prisma.JsonValue)).every((n) => n === 0),
      ).toBe(true);
    }
  });
});
