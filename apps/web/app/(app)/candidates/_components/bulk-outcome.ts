import { CONTACT_BULK_MAX, CONTACT_OUTCOME_LABEL, type ContactBulkOutcome } from "@fa/shared";

/** `1 candidate` / `3 candidates`. */
export function candidateCount(count: number): string {
  return `${count} ${count === 1 ? "candidate" : "candidates"}`;
}

/** One candidate the bulk log refused, with the API's sentence. */
export type OutcomeRefusal<T> = { item: T; message: string };

/**
 * The ticked candidates the API refused in `POST /candidate-contacts/bulk` (T-2458), in the order ticked, each with its
 * sentence. A result for an id that was not ticked is ignored; a ticked id with no result counts as logged.
 */
export function bulkOutcomeRefusals<T extends { id: string }>(
  candidates: readonly T[],
  results: readonly { candidateId: string; error: string | null }[],
): OutcomeRefusal<T>[] {
  const errors = new Map(results.flatMap((r) => (r.error === null ? [] : [[r.candidateId, r.error] as const])));
  return candidates.flatMap((item) => {
    const message = errors.get(item.id);
    return message === undefined ? [] : [{ item, message }];
  });
}

/** The toast once some went through: "3 candidates logged as No response." */
export function bulkOutcomeToast(logged: number, outcome: ContactBulkOutcome): string {
  return `${candidateCount(logged)} logged as ${CONTACT_OUTCOME_LABEL[outcome]}.`;
}

/** Why the bulk log cannot be sent for this many ticked candidates, or null. The API refuses more than `CONTACT_BULK_MAX` too. */
export function bulkOutcomeTooMany(count: number): string | null {
  return count > CONTACT_BULK_MAX ? `Log an outcome for at most ${CONTACT_BULK_MAX} candidates at once. Untick ${count - CONTACT_BULK_MAX}.` : null;
}
