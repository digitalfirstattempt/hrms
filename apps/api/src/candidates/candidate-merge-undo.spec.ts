import type { MovedIds } from './candidate-merge.js';
import { repointMovedRows } from './candidate-merge-undo.js';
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
