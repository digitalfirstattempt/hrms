import {
  STAGES,
  defaultStageRule,
  pipelineRulesProblem,
  type PipelineStageRule,
} from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { missingChecks, moveProblem } from './pipeline-rules.js';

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
    const r = rules({ SELECTED: { allowedFrom: ['INTERVIEW_COMPLETED'] } });
    expect(moveProblem(r, 'INTERESTED', 'SELECTED', FACTS)).toContain(
      'only from Interview completed',
    );
    expect(moveProblem(r, 'INTERVIEW_COMPLETED', 'SELECTED', FACTS)).toBeNull();
  });

  it('lists every missing check in one sentence', () => {
    const r = rules({
      CV_SUBMITTED: { requiredChecks: ['NOTE', 'RESUME', 'INTERVIEW'] },
    });
    expect(moveProblem(r, 'INTERESTED', 'CV_SUBMITTED', FACTS)).toBe(
      'Before moving to CV submitted: a note with the move, resume uploaded, at least one interview scheduled.',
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

describe('pipelineRulesProblem', () => {
  it('flags a stage reachable only from switched-off stages', () => {
    const r = rules({
      SCREENING: { enabled: false },
      INTERVIEW_SCHEDULED: { allowedFrom: ['SCREENING'] },
    });
    expect(pipelineRulesProblem(r)).toContain('switched off');
    expect(pipelineRulesProblem(rules({}))).toBeNull();
  });
});
