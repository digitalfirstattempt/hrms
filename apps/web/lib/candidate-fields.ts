import { CUSTOM_FIELDS, useCustomFields, type CustomField } from "@/lib/custom-field-list";

export type CandidateField = CustomField;

/** First segment of every custom-field query key (kept for the candidate readers; T-2424). */
export const CANDIDATE_FIELDS = CUSTOM_FIELDS;

/** The live custom candidate fields: `useCustomFields("CANDIDATE")` (T-845, F-112; T-2424). */
export function useCandidateFields(enabled = true) {
  return useCustomFields("CANDIDATE", enabled);
}
