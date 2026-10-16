import { ApiError, errorMessage } from "@/lib/api/errors";

/** Statuses that refuse one lead only (D-066): bad or closed requirement (400), lead gone (404), taken phone or already in the pipeline (409). */
const LEAD_REFUSALS = new Set([400, 404, 409]);

export type Refusal<T> = { item: T; message: string };
export type AssignOutcome<T, R> = { assigned: R[]; refused: Refusal<T>[] };

/**
 * Runs `assignOne` for each item in turn (T-051, D-066). A refusal of one lead is kept with the
 * API's sentence and the rest still go; anything else (signed out, outside shift, no access,
 * network, server) would refuse every lead, so it stops the loop and is thrown.
 */
export async function assignEach<T, R>(items: readonly T[], assignOne: (item: T) => Promise<R>): Promise<AssignOutcome<T, R>> {
  const outcome: AssignOutcome<T, R> = { assigned: [], refused: [] };
  for (const item of items) {
    try {
      outcome.assigned.push(await assignOne(item));
    } catch (error) {
      if (!(error instanceof ApiError) || !LEAD_REFUSALS.has(error.status)) throw error;
      outcome.refused.push({ item, message: errorMessage(error) });
    }
  }
  return outcome;
}
