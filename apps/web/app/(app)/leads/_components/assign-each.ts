import { ApiError, errorMessage } from "@/lib/api/errors";

/** Statuses that refuse one lead only (D-066): bad or closed requirement (400), lead gone (404), taken phone or already in the pipeline (409). */
const LEAD_REFUSALS = new Set([400, 404, 409]);

export type Refusal<T> = { item: T; message: string };
export type AssignOutcome<T, R> = { assigned: R[]; refused: Refusal<T>[] };

/**
 * What a stopped `assignEach` throws: the error that stopped it, with what was done before. It is
 * an `ApiError` carrying the cause's status, code and sentences (a network failure has status 0),
 * so `QueryProvider` still ends the session on a 401 or an outside-shift 403. `message` reads
 * "2 of 5 assigned. <the cause's sentence>" once at least one lead was handled. `outcome` holds
 * the leads assigned and refused so far; `remaining` is the lead that stopped the loop and the
 * ones after it, none of which were tried or assigned.
 */
export class AssignStoppedError<T, R> extends ApiError {
  constructor(
    cause: unknown,
    readonly outcome: AssignOutcome<T, R>,
    readonly remaining: readonly T[],
  ) {
    const sentences = cause instanceof ApiError ? cause.messages : [errorMessage(cause)];
    const handled = outcome.assigned.length + outcome.refused.length;
    const total = handled + remaining.length;
    super(
      cause instanceof ApiError ? cause.status : 0,
      handled > 0 ? [`${outcome.assigned.length} of ${total} assigned.`, ...sentences] : sentences,
      cause instanceof ApiError ? cause.code : undefined,
      cause instanceof ApiError ? cause.fields : {},
    );
    this.name = "AssignStoppedError";
  }
}

/** `error` as an `AssignStoppedError` over `T` items, or `null` for any other error. */
export function assignStopped<T>(error: unknown): AssignStoppedError<T, unknown> | null {
  return error instanceof AssignStoppedError ? (error as AssignStoppedError<T, unknown>) : null;
}

/**
 * Runs `assignOne` for each item in turn (T-051, D-066). A refusal of one lead is kept with the
 * API's sentence and the rest still go; anything else (signed out, outside shift, no access,
 * network, server) would refuse every lead, so it stops the loop and `AssignStoppedError` is thrown
 * with the part-way outcome, so the caller can say how many went through.
 */
export async function assignEach<T, R>(items: readonly T[], assignOne: (item: T) => Promise<R>): Promise<AssignOutcome<T, R>> {
  const outcome: AssignOutcome<T, R> = { assigned: [], refused: [] };
  for (const [index, item] of items.entries()) {
    try {
      outcome.assigned.push(await assignOne(item));
    } catch (error) {
      if (error instanceof ApiError && LEAD_REFUSALS.has(error.status)) {
        outcome.refused.push({ item, message: errorMessage(error) });
        continue;
      }
      throw new AssignStoppedError(error, outcome, items.slice(index));
    }
  }
  return outcome;
}
