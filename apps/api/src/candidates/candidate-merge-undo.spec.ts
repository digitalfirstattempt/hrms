import type { MovedIds } from './candidate-merge.js';
import { movedRowChange, repointMovedRows } from './candidate-merge-undo.js';
import type { Prisma } from '../generated/prisma/client.js';

const settledAt = new Date('2026-11-06T10:00:00.000Z');
const NONE: MovedIds = {
  submissions: [],
  notes: [],
  contacts: [],
  consentEvents: [],
  privacyRequests: [],
  tasks: [],
  vendorTickets: [],
  leads: [],
  jobApplications: [],
};

/** Just enough of the transaction client: every model's `updateMany` answers with a count and records its call. */
function fakeDb(counts: Partial<Record<string, number>>) {
  const calls: { model: string; args: { where: Record<string, unknown> } }[] =
    [];
  const model = (name: string, fallback: number) => ({
    updateMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
      calls.push({ model: name, args });
      return { count: counts[name] ?? fallback };
    }),
  });
  const db = {
    submission: model('submission', 1),
    candidateNote: model('candidateNote', 1),
    candidateContact: model('candidateContact', 1),
    candidateConsentEvent: model('candidateConsentEvent', 1),
    candidatePrivacyRequest: model('candidatePrivacyRequest', 1),
    task: model('task', 1),
    vendorTicket: model('vendorTicket', 1),
    lead: model('lead', 1),
  };
  return { db: db as unknown as Prisma.TransactionClient, calls };
}

describe('repointMovedRows (T-996)', () => {
  it('matches only rows not written after the merge settled, so a late edit is a count mismatch', async () => {
    const { db, calls } = fakeDb({ task: 0 });
    const ok = await repointMovedRows(
      db,
      { ...NONE, submissions: ['s1'], tasks: ['t1'] },
      'S',
      'L',
      settledAt,
    );
    // The task was edited after the merge: the guarded update touched no row, so the undo stops with a refusal.
    expect(ok).toBe(false);
    const submission = calls.find((c) => c.model === 'submission');
    expect(submission?.args.where).toEqual({
      id: { in: ['s1'] },
      candidateId: 'S',
      updatedAt: { lte: settledAt },
    });
    expect(calls.find((c) => c.model === 'task')?.args.where).toMatchObject({
      updatedAt: { lte: settledAt },
    });
  });

  it('is true when every update touched every moved row, and contacts take no time guard', async () => {
    const { db, calls } = fakeDb({});
    const ok = await repointMovedRows(
      db,
      { ...NONE, contacts: ['c1'], notes: ['n1'] },
      'S',
      'L',
      settledAt,
    );
    expect(ok).toBe(true);
    expect(
      calls.find((c) => c.model === 'candidateContact')?.args.where,
    ).toEqual({ id: { in: ['c1'] }, candidateId: 'S' });
    expect(calls.map((c) => c.model)).toEqual([
      'candidateNote',
      'candidateContact',
    ]);
  });
});

type FindRow = { id: string; candidateId: string | null; updatedAt?: Date };

/** The transaction client with one `findMany` per model, answering from `rows` and recording its calls. */
function findDb(rows: Partial<Record<string, FindRow[]>>) {
  const mk = (name: string) =>
    vi.fn(
      async (_args: { where: { id: { in: string[] } } }) => rows[name] ?? [],
    );
  const models = {
    submission: { findMany: mk('submission') },
    candidateNote: { findMany: mk('candidateNote') },
    candidateContact: { findMany: mk('candidateContact') },
    candidateConsentEvent: { findMany: mk('candidateConsentEvent') },
    candidatePrivacyRequest: { findMany: mk('candidatePrivacyRequest') },
    task: { findMany: mk('task') },
    vendorTicket: { findMany: mk('vendorTicket') },
    lead: { findMany: mk('lead') },
    jobApplication: { findMany: mk('jobApplication') },
  };
  return { db: models as unknown as Prisma.TransactionClient, models };
}

const before = new Date(settledAt.getTime() - 3_600_000);

describe('movedRowChange (T-996)', () => {
  it('is null when every moved row is on the survivor and not written after the settle (equal time is intact)', async () => {
    const { db, models } = findDb({
      submission: [
        { id: 's1', candidateId: 'A', updatedAt: before },
        { id: 's2', candidateId: 'A', updatedAt: settledAt },
      ],
    });
    const result = await movedRowChange(
      db,
      { ...NONE, submissions: ['s1', 's2'] },
      'A',
      settledAt,
    );
    expect(result).toBeNull();
    expect(models.submission.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['s1', 's2'] } },
      select: { id: true, candidateId: true, updatedAt: true },
    });
  });

  it('reports a row that was moved back or re-pointed to someone else', async () => {
    const { db } = findDb({
      submission: [
        { id: 's1', candidateId: 'A', updatedAt: before },
        { id: 's2', candidateId: 'B', updatedAt: before },
      ],
    });
    expect(
      await movedRowChange(
        db,
        { ...NONE, submissions: ['s1', 's2'] },
        'A',
        settledAt,
      ),
    ).toBe('Submissions moved by the merge changed afterwards.');
  });

  it('reports a row edited one millisecond after the merge settled', async () => {
    const { db } = findDb({
      submission: [
        {
          id: 's1',
          candidateId: 'A',
          updatedAt: new Date(settledAt.getTime() + 1),
        },
      ],
    });
    expect(
      await movedRowChange(
        db,
        { ...NONE, submissions: ['s1'] },
        'A',
        settledAt,
      ),
    ).toBe('Submissions moved by the merge changed afterwards.');
  });

  it('reports a row that no longer exists (count mismatch)', async () => {
    const { db } = findDb({
      candidateNote: [{ id: 'n1', candidateId: 'A', updatedAt: before }],
    });
    expect(
      await movedRowChange(
        db,
        { ...NONE, notes: ['n1', 'n2'] },
        'A',
        settledAt,
      ),
    ).toBe('Notes moved by the merge changed afterwards.');
  });

  it('skips kinds with no moved ids without querying them', async () => {
    const { db, models } = findDb({
      task: [{ id: 't1', candidateId: 'A', updatedAt: before }],
    });
    expect(
      await movedRowChange(db, { ...NONE, tasks: ['t1'] }, 'A', settledAt),
    ).toBeNull();
    expect(models.task.findMany).toHaveBeenCalledTimes(1);
    expect(models.submission.findMany).not.toHaveBeenCalled();
    expect(models.candidateNote.findMany).not.toHaveBeenCalled();
    expect(models.lead.findMany).not.toHaveBeenCalled();
  });

  it('stops at the first changed kind in the shared order and queries no later kind', async () => {
    const { db, models } = findDb({
      submission: [{ id: 's1', candidateId: 'B', updatedAt: before }],
      lead: [{ id: 'l1', candidateId: 'B', updatedAt: before }],
    });
    expect(
      await movedRowChange(
        db,
        { ...NONE, submissions: ['s1'], leads: ['l1'] },
        'A',
        settledAt,
      ),
    ).toBe('Submissions moved by the merge changed afterwards.');
    expect(models.lead.findMany).not.toHaveBeenCalled();
  });

  it('names the later kind when only that one changed', async () => {
    const { db } = findDb({
      submission: [{ id: 's1', candidateId: 'A', updatedAt: before }],
      lead: [{ id: 'l1', candidateId: 'B', updatedAt: before }],
    });
    expect(
      await movedRowChange(
        db,
        { ...NONE, submissions: ['s1'], leads: ['l1'] },
        'A',
        settledAt,
      ),
    ).toBe('Converted lead moved by the merge changed afterwards.');
  });

  it('judges contacts and job applications by owner only, since they have no updatedAt', async () => {
    const intact = findDb({
      candidateContact: [{ id: 'c1', candidateId: 'A' }],
      jobApplication: [{ id: 'j1', candidateId: 'A' }],
    });
    expect(
      await movedRowChange(
        intact.db,
        { ...NONE, contacts: ['c1'], jobApplications: ['j1'] },
        'A',
        settledAt,
      ),
    ).toBeNull();
    expect(intact.models.candidateContact.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['c1'] } },
      select: { id: true, candidateId: true },
    });
    const moved = findDb({
      candidateContact: [{ id: 'c1', candidateId: 'B' }],
    });
    expect(
      await movedRowChange(
        moved.db,
        { ...NONE, contacts: ['c1'] },
        'A',
        settledAt,
      ),
    ).toBe('Re-engagement contacts moved by the merge changed afterwards.');
    const apps = findDb({ jobApplication: [{ id: 'j1', candidateId: 'B' }] });
    expect(
      await movedRowChange(
        apps.db,
        { ...NONE, jobApplications: ['j1'] },
        'A',
        settledAt,
      ),
    ).toBe('Job applications moved by the merge changed afterwards.');
  });

  it('is null and queries nothing when nothing was moved', async () => {
    const { db, models } = findDb({});
    expect(await movedRowChange(db, NONE, 'A', settledAt)).toBeNull();
    for (const m of Object.values(models))
      expect(m.findMany).not.toHaveBeenCalled();
  });
});

describe('repointMovedRows, more cases (T-996)', () => {
  it('writes survivor to duplicate with the id, owner and time guard, and is true when every count matches', async () => {
    const { db } = fakeDb({ submission: 2 });
    const spy = (
      db as unknown as {
        submission: { updateMany: ReturnType<typeof vi.fn> };
      }
    ).submission.updateMany;
    const ok = await repointMovedRows(
      db,
      { ...NONE, submissions: ['s1', 's2'] },
      'A',
      'B',
      settledAt,
    );
    expect(ok).toBe(true);
    expect(spy).toHaveBeenCalledWith({
      where: {
        id: { in: ['s1', 's2'] },
        candidateId: 'A',
        updatedAt: { lte: settledAt },
      },
      data: { candidateId: 'B' },
    });
  });

  it('stops at the first short count and touches no later kind', async () => {
    const { db, calls } = fakeDb({ submission: 1 });
    const ok = await repointMovedRows(
      db,
      { ...NONE, submissions: ['s1', 's2'], notes: ['n1'] },
      'A',
      'B',
      settledAt,
    );
    expect(ok).toBe(false);
    expect(calls.map((c) => c.model)).toEqual(['submission']);
  });

  it('writes nothing and is true when nothing was moved', async () => {
    const { db, calls } = fakeDb({});
    expect(await repointMovedRows(db, NONE, 'A', 'B', settledAt)).toBe(true);
    expect(calls).toEqual([]);
  });

  it('applies the time guard to consent, privacy, ticket and lead rows and none to job applications', async () => {
    const calls: { model: string; where: Record<string, unknown> }[] = [];
    const mk = (model: string) => ({
      updateMany: vi.fn(async (a: { where: Record<string, unknown> }) => {
        calls.push({ model, where: a.where });
        return { count: 1 };
      }),
    });
    const db = {
      candidateConsentEvent: mk('consent'),
      candidatePrivacyRequest: mk('privacy'),
      vendorTicket: mk('ticket'),
      lead: mk('lead'),
      jobApplication: mk('application'),
    } as unknown as Prisma.TransactionClient;
    const ok = await repointMovedRows(
      db,
      {
        ...NONE,
        consentEvents: ['e1'],
        privacyRequests: ['p1'],
        vendorTickets: ['v1'],
        leads: ['l1'],
        jobApplications: ['j1'],
      },
      'A',
      'B',
      settledAt,
    );
    expect(ok).toBe(true);
    const guarded = { candidateId: 'A', updatedAt: { lte: settledAt } };
    expect(calls).toEqual([
      { model: 'consent', where: { id: { in: ['e1'] }, ...guarded } },
      { model: 'privacy', where: { id: { in: ['p1'] }, ...guarded } },
      { model: 'ticket', where: { id: { in: ['v1'] }, ...guarded } },
      { model: 'lead', where: { id: { in: ['l1'] }, ...guarded } },
      {
        model: 'application',
        where: { id: { in: ['j1'] }, candidateId: 'A' },
      },
    ]);
  });
});
