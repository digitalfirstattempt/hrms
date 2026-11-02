import { describe, expect, it } from 'vitest';
import {
  meetsCriterion,
  normalizeAnswer,
  questionProblem,
  type QuestionRules,
} from './evaluate.js';

const base: QuestionRules = {
  type: 'YES_NO',
  mandatory: false,
  knockout: false,
  expectedYes: null,
  minNumber: null,
  score: 0,
};

describe('questionProblem', () => {
  it('accepts a plain question and a complete knockout', () => {
    expect(questionProblem(base)).toBeNull();
    expect(
      questionProblem({
        ...base,
        mandatory: true,
        knockout: true,
        expectedYes: true,
        score: 10,
      }),
    ).toBeNull();
  });

  it('refuses a criterion that does not fit the type', () => {
    expect(questionProblem({ ...base, minNumber: 2 })).toMatch(/number/);
    expect(
      questionProblem({ ...base, type: 'NUMBER', expectedYes: true }),
    ).toMatch(/yes or no/);
    expect(
      questionProblem({ ...base, type: 'TEXT', expectedYes: false }),
    ).not.toBeNull();
  });

  it('needs a criterion for a score or a knockout, and a knockout must be mandatory', () => {
    expect(questionProblem({ ...base, score: 5 })).toMatch(/earns the score/);
    expect(
      questionProblem({ ...base, knockout: true, mandatory: true }),
    ).toMatch(/needs the expected answer/);
    expect(
      questionProblem({ ...base, knockout: true, expectedYes: true }),
    ).toMatch(/mandatory/);
  });

  it('keeps the score between 0 and 100', () => {
    expect(
      questionProblem({ ...base, expectedYes: true, score: 101 }),
    ).not.toBeNull();
  });
});

describe('normalizeAnswer', () => {
  it('reads yes or no in any case', () => {
    expect(normalizeAnswer('YES_NO', ' yes ')).toBe('YES');
    expect(normalizeAnswer('YES_NO', 'No')).toBe('NO');
    expect(normalizeAnswer('YES_NO', 'maybe')).toBeNull();
  });

  it('reads plain decimals only', () => {
    expect(normalizeAnswer('NUMBER', '03')).toBe('3');
    expect(normalizeAnswer('NUMBER', '2.50')).toBe('2.5');
    expect(normalizeAnswer('NUMBER', '1e5')).toBeNull();
    expect(normalizeAnswer('NUMBER', 'two')).toBeNull();
  });

  it('treats blank as no answer for every type', () => {
    expect(normalizeAnswer('TEXT', '  ')).toBe('');
    expect(normalizeAnswer('NUMBER', '')).toBe('');
    expect(normalizeAnswer('TEXT', ' hello ')).toBe('hello');
  });
});

describe('meetsCriterion', () => {
  it('has no verdict without a criterion', () => {
    expect(meetsCriterion(base, 'YES')).toBeNull();
    expect(meetsCriterion({ ...base, type: 'TEXT' }, 'anything')).toBeNull();
  });

  it('compares a yes or no answer with the expected one', () => {
    const q = { ...base, expectedYes: true };
    expect(meetsCriterion(q, 'YES')).toBe(true);
    expect(meetsCriterion(q, 'NO')).toBe(false);
    expect(meetsCriterion({ ...q, expectedYes: false }, 'NO')).toBe(true);
  });

  it('meets a minimum with an equal or higher number', () => {
    const q = { ...base, type: 'NUMBER' as const, minNumber: 3 };
    expect(meetsCriterion(q, '3')).toBe(true);
    expect(meetsCriterion(q, '2.9')).toBe(false);
  });

  it('never meets a criterion with a blank answer', () => {
    expect(meetsCriterion({ ...base, expectedYes: true }, '')).toBe(false);
  });
});
