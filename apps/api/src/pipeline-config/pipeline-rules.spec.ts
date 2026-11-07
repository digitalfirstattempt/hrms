import { STAGES, defaultStageRule, type PipelineStageRule } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import {
  assertMoveAllowed,
  missingChecks,
  moveProblem,
} from './pipeline-rules.js';

const FACTS = {
  note: null,
  hasResume: false,
  hasExpectedCtc: false,
  hasNoticePeriod: false,
  hasInterview: false,
};

function rules(
  patch: Partial<Record<(typeof STAGES)[number], Partial<PipelineStageRule>>>,
): PipelineStageRule[] {
  return STAGES.map((s) => ({ ...defaultStageRule(s), ...patch[s] }));
}

describe('moveProblem', () => {
  it('allows every move under the defaults', () => {
    expect(moveProblem(rules({}), 'INTERESTED', 'SELECTED', FACTS)).toBeNull();
  });

  it('refuses a stage that is switched off, by its agency name', () => {
    const r = rules({ SCREENING: { enabled: false, label: 'Phone round' } });
    expect(moveProblem(r, 'INTERESTED', 'SCREENING', FACTS)).toBe(
      'Phone round is switched off for this agency.',
    );
  });

  it('refuses a source stage that is not allowed', () => {
    const r = rules({ DROPPED: { allowedFrom: ['SCREENING'] } });
    expect(moveProblem(r, 'INTERESTED', 'DROPPED', FACTS)).toContain(
      'only from Screening',
    );
    expect(moveProblem(r, 'SCREENING', 'DROPPED', FACTS)).toBeNull();
  });

  it('ignores sources and checks on a stage the system moves into', () => {
    const r = rules({
      SELECTED: { allowedFrom: ['SCREENING'], requiredChecks: ['NOTE'] },
    });
    expect(moveProblem(r, 'INTERESTED', 'SELECTED', FACTS)).toBeNull();
  });

  it('lists every missing check in one sentence', () => {
    const r = rules({
      CV_SUBMITTED: { requiredChecks: ['NOTE', 'RESUME', 'INTERVIEW'] },
    });
    expect(moveProblem(r, 'INTERESTED', 'CV_SUBMITTED', FACTS)).toBe(
      'Before moving to CV submitted: a note with the move, resume uploaded, at least one scheduled or completed interview.',
    );
    expect(
      moveProblem(r, 'INTERESTED', 'CV_SUBMITTED', {
        ...FACTS,
        note: ' why ',
        hasResume: true,
        hasInterview: true,
      }),
    ).toBeNull();
  });
});

describe('missingChecks', () => {
  it('treats a blank note as missing', () => {
    const rule: PipelineStageRule = {
      ...defaultStageRule('SCREENING'),
      requiredChecks: ['NOTE'],
    };
    expect(missingChecks(rule, { ...FACTS, note: '   ' })).toEqual(['NOTE']);
  });
});

describe('assertMoveAllowed', () => {
  const findMany = vi.fn();
  const findUniqueOrThrow = vi.fn();
  const db = {
    pipelineStageRule: { findMany },
    submission: { findUniqueOrThrow },
  } as unknown as Prisma.TransactionClient;
  const move = {
    submissionId: 'sub',
    from: 'INTERESTED' as const,
    to: 'CV_SUBMITTED' as const,
    note: null,
  };

  beforeEach(() => {
    findMany.mockResolvedValue([
      {
        stage: 'CV_SUBMITTED',
        label: null,
        enabled: true,
        allowedFrom: [],
        requiredChecks: ['INTERVIEW'],
      },
    ]);
    findUniqueOrThrow.mockResolvedValue({
      candidate: {
        resumeKey: null,
        expectedCtcPaise: null,
        noticePeriodDays: null,
      },
      _count: { interviews: 0 },
    });
  });

  it('counts only scheduled and completed interviews', async () => {
    await expect(assertMoveAllowed(db, move)).rejects.toThrow(
      'at least one scheduled or completed interview',
    );
    expect(findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          _count: {
            select: {
              interviews: {
                where: { status: { in: ['SCHEDULED', 'COMPLETED'] } },
              },
            },
          },
        }),
      }),
    );
  });

  it('passes when such an interview exists', async () => {
    findUniqueOrThrow.mockResolvedValue({
      candidate: {
        resumeKey: null,
        expectedCtcPaise: null,
        noticePeriodDays: null,
      },
      _count: { interviews: 1 },
    });
    await expect(assertMoveAllowed(db, move)).resolves.toBeUndefined();
  });
});
