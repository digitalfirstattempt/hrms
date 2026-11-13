import { vi } from 'vitest';
import {
  candidateScope,
  interviewScope,
  joiningScope,
  offerLetterScope,
  stageChangeScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ActivityService } from './activity.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };

const sub = { candidate: { id: 'c1', name: 'Deepa' }, requirement: { title: 'Java Dev' } };
const at = (iso: string) => new Date(iso);

function build(over: Record<string, object[]> = {}) {
  const db = {
    submissionStageChange: { findMany: vi.fn().mockResolvedValue(over.moves ?? []) },
    candidate: { findMany: vi.fn().mockResolvedValue(over.candidates ?? []) },
    interview: { findMany: vi.fn().mockResolvedValue(over.interviews ?? []) },
    joining: { findMany: vi.fn().mockResolvedValue(over.joinings ?? []) },
    offerLetter: { findMany: vi.fn().mockResolvedValue(over.letters ?? []) },
  };
  const prisma = { $transaction: vi.fn((fn: (t: typeof db) => unknown) => fn(db)) };
  return { svc: new ActivityService(prisma as unknown as PrismaService), db };
}

describe('ActivityService', () => {
  it('reads each source under its own scope builder, on live submissions, newest first', async () => {
    const { svc, db } = build();
    await svc.get(manager);
    const live = { submission: LIVE_SUBMISSION };
    expect((db.submissionStageChange.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ AND: [stageChangeScope(manager), live] });
    expect((db.candidate.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ AND: [candidateScope(manager), { archivedAt: null }] });
    expect((db.interview.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ AND: [interviewScope(manager), live] });
    expect((db.joining.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ AND: [joiningScope(manager), live] });
    expect((db.offerLetter.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ AND: [offerLetterScope(manager), live] });
    expect((db.candidate.findMany.mock.calls[0]![0] as { orderBy: unknown }).orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('merges every source into one feed, newest first, a first log row as a new submission and a later one as a move', async () => {
    const { svc } = build({
      moves: [
        { id: 'm1', createdAt: at('2026-11-10T05:00:00Z'), fromStage: 'SCREENING', toStage: 'SELECTED', changedBy: { name: 'Rec' }, submission: sub },
        { id: 'm0', createdAt: at('2026-11-01T05:00:00Z'), fromStage: null, toStage: 'INTERESTED', changedBy: { name: 'Rec' }, submission: sub },
      ],
      candidates: [{ id: 'c1', name: 'Deepa', createdAt: at('2026-11-05T05:00:00Z'), owner: { name: 'Rec' } }],
      interviews: [{ id: 'i1', createdAt: at('2026-11-06T05:00:00Z'), createdBy: { name: 'Tl' }, submission: sub }],
      joinings: [{ id: 'j1', createdAt: at('2026-11-07T05:00:00Z'), createdBy: { name: 'Tl' }, submission: sub }],
      letters: [{ id: 'l1', createdAt: at('2026-11-08T05:00:00Z'), createdBy: { name: 'Mgr' }, submission: sub }],
    });
    const out = await svc.get(manager);
    expect(out.items.map((i) => i.id)).toEqual([
      'STAGE_MOVED:m1',
      'OFFER_LETTER_PREPARED:l1',
      'JOINING_SCHEDULED:j1',
      'INTERVIEW_SCHEDULED:i1',
      'CANDIDATE_ADDED:c1',
      'SUBMISSION_CREATED:m0',
    ]);
    expect(out.items[0]).toMatchObject({ actorName: 'Rec', candidateName: 'Deepa', requirementTitle: 'Java Dev', fromStage: 'SCREENING', toStage: 'SELECTED' });
    expect(out.items[4]).toMatchObject({ requirementTitle: null, fromStage: null, toStage: null });
  });

  it('shows an empty feed when nothing has happened', async () => {
    const { svc } = build();
    await expect(svc.get(manager)).resolves.toEqual({ items: [] });
  });
});
