/** Work experience as whole months, shared by candidates and leads (T-039). */

/** Largest experience the API takes, in months (`MAX_EXPERIENCE_MONTHS`, 50 years). */
export const MAX_EXPERIENCE_MONTHS = 600;

// The wording lives in `@fa/shared`, so an API export reads the same as the screen (T-2512).
export { formatExperience, roundedYears } from "@fa/shared";
