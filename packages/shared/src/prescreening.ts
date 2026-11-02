import type { Role } from "./roles.js";

/** How a pre-screening question is answered (T-888, D-157). The API's Prisma enum `PrescreenQuestionType` uses this list. */
export const PRESCREEN_QUESTION_TYPES = ["YES_NO", "NUMBER", "TEXT"] as const;
export type PrescreenQuestionType = (typeof PRESCREEN_QUESTION_TYPES)[number];

export const PRESCREEN_QUESTION_TYPE_LABEL: Record<PrescreenQuestionType, string> = {
  YES_NO: "Yes or no",
  NUMBER: "Number",
  TEXT: "Text",
};

/** A YES_NO answer is stored as one of these two words. */
export const PRESCREEN_YES_NO_ANSWERS = ["YES", "NO"] as const;

/** Who adds, edits and archives a requirement's questions: the roles that write requirements. */
export const PRESCREEN_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/**
 * Who sees the answer key (expected answer, minimum, score, knockout flag). A Recruiter answers
 * the questions but never sees what passes, so answers are not tuned to the key.
 */
export const PRESCREEN_CRITERIA_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

export function canWritePrescreening(role: Role): boolean {
  return PRESCREEN_WRITE_ROLES.some((r) => r === role);
}

export function canSeePrescreenCriteria(role: Role): boolean {
  return PRESCREEN_CRITERIA_ROLES.some((r) => r === role);
}

/** Most live questions on one requirement. */
export const MAX_PRESCREEN_QUESTIONS = 20;
export const PRESCREEN_TEXT_MAX = 300;
export const PRESCREEN_ANSWER_MAX = 500;
export const PRESCREEN_SCORE_MAX = 100;
/** Largest `minNumber`; fits a Prisma `Int` with room, and catches typos. */
export const PRESCREEN_NUMBER_MAX = 1_000_000;
