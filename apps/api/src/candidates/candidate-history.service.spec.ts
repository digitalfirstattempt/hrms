import { describe, expect, it } from 'vitest';
import { approvedRequestFor } from './candidate-history.service.js';

const NOON = new Date('2026-11-01T12:00:00.000Z');
const at = (ms: number) => new Date(NOON.getTime() + ms);

const approved = (overrides: { changedById?: string; at?: Date } = {}) => ({
  submissionId: 's1',
  fromStage: 'SCREENING' as const,
  toStage: 'SELECTED' as const,
  createdAt: at(-3_600_000),
  requestedBy: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'rec',
    name: 'Deepa',
    role: 'RECRUITER' as const,
  },
  statusChanges: [
    {
      changedById: overrides.changedById ?? 'tl',
      createdAt: overrides.at ?? NOON,
    },
  ],
});

const move = {
  submissionId: 's1',
  fromStage: 'SCREENING' as const,
  toStage: 'SELECTED' as const,
  changedById: 'tl',
  createdAt: at(5),
};

describe('approvedRequestFor', () => {
  it('finds the request approved in the same moment by the same person for the same move', () => {
    const request = approved();
    expect(approvedRequestFor(move, [request])).toBe(request);
  });

  it('is null for a move made directly', () => {
    expect(approvedRequestFor(move, [])).toBeNull();
  });

  it('does not match another submission, other stages or another approver', () => {
    expect(
      approvedRequestFor({ ...move, submissionId: 's2' }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, toStage: 'DROPPED' }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, fromStage: null }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, changedById: 'boss' }, [approved()]),
    ).toBeNull();
  });

  it('does not match an approval from long before or after the move', () => {
    expect(
      approvedRequestFor(move, [approved({ at: at(-120_000) })]),
    ).toBeNull();
    expect(
      approvedRequestFor(move, [approved({ at: at(120_000) })]),
    ).toBeNull();
  });

  it('ignores a request with no approval row', () => {
    expect(
      approvedRequestFor(move, [{ ...approved(), statusChanges: [] }]),
    ).toBeNull();
  });
});
