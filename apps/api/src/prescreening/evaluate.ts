import { PRESCREEN_SCORE_MAX, type PrescreenQuestionType } from '@fa/shared';

/** The parts of a question the rules read. */
export interface QuestionRules {
  type: PrescreenQuestionType;
  mandatory: boolean;
  knockout: boolean;
  expectedYes: boolean | null;
  minNumber: number | null;
  score: number;
}

/**
 * The 400 sentence when a question is set up inconsistently, or null (T-888, D-157). The
 * criterion must fit the type, a score needs a criterion to be earned by, and a knockout must be
 * mandatory and have a criterion. The migration holds the same rules as CHECKs.
 */
export function questionProblem(q: QuestionRules): string | null {
  if (q.type !== 'YES_NO' && q.expectedYes !== null) {
    return 'Only a yes or no question has an expected answer.';
  }
  if (q.type !== 'NUMBER' && q.minNumber !== null) {
    return 'Only a number question has a minimum.';
  }
  const hasCriterion = q.expectedYes !== null || q.minNumber !== null;
  if (q.score < 0 || q.score > PRESCREEN_SCORE_MAX) {
    return `The score must be between 0 and ${PRESCREEN_SCORE_MAX}.`;
  }
  if (q.score > 0 && !hasCriterion) {
    return 'Set the expected answer or the minimum that earns the score.';
  }
  if (q.knockout && !hasCriterion) {
    return 'A knockout question needs the expected answer or the minimum.';
  }
  if (q.knockout && !q.mandatory) {
    return 'A knockout question must be mandatory.';
  }
  return null;
}

/**
 * An answer in its stored form, or null when it does not fit the type. Yes or no is `YES` or
 * `NO` (any case), a number is a plain decimal, text is trimmed. Blank in, blank out: "no answer".
 */
export function normalizeAnswer(
  type: PrescreenQuestionType,
  raw: string,
): string | null {
  const answer = raw.trim();
  if (answer === '') return '';
  switch (type) {
    case 'YES_NO': {
      const upper = answer.toUpperCase();
      return upper === 'YES' || upper === 'NO' ? upper : null;
    }
    case 'NUMBER':
      return /^-?\d{1,9}(\.\d{1,4})?$/.test(answer)
        ? String(Number(answer))
        : null;
    case 'TEXT':
      return answer;
  }
}

/** Whether a normalized, non-blank answer meets the question's criterion; null when there is none. A blank answer never meets one. */
export function meetsCriterion(
  q: Pick<QuestionRules, 'type' | 'expectedYes' | 'minNumber'>,
  answer: string,
): boolean | null {
  const hasCriterion = q.expectedYes !== null || q.minNumber !== null;
  if (!hasCriterion) return null;
  if (answer === '') return false;
  if (q.type === 'YES_NO' && q.expectedYes !== null) {
    return (answer === 'YES') === q.expectedYes;
  }
  if (q.type === 'NUMBER' && q.minNumber !== null) {
    return Number(answer) >= q.minNumber;
  }
  return null;
}
