import { AGENCY_RESTRICTED, AGENCY_SUSPENDED, ON_LEAVE, OUTSIDE_SHIFT } from "@fa/shared";

const FALLBACK_MESSAGE = "Something went wrong. Try again.";
const NETWORK_MESSAGE = "Can't reach the server. Check your connection and try again.";

/**
 * Every failed API call becomes this. `messages` are the API's sentences, ready to show. `code` is
 * the body's machine-readable `code` when the API sends one (`OUTSIDE_SHIFT`, D-028). `fields` is
 * a validation 400's sentences grouped by the failing property (T-019); empty for other errors.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly code?: string,
    readonly fields: Readonly<Record<string, string[]>> = {},
  ) {
    super(messages.join(" "));
    this.name = "ApiError";
  }
}

// Nest's error body is `{ statusCode, message, error }`; `message` is an array for validation errors.
function messagesFrom(body: unknown): string[] {
  if (typeof body !== "object" || body === null || !("message" in body)) return [FALLBACK_MESSAGE];
  const { message } = body;
  if (typeof message === "string") return [message];
  // An empty list has nothing to show, so it reads like a missing message.
  if (Array.isArray(message) && message.length > 0 && message.every((m) => typeof m === "string")) return message;
  return [FALLBACK_MESSAGE];
}

function codeFrom(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("code" in body)) return undefined;
  return typeof body.code === "string" ? body.code : undefined;
}

function fieldsFrom(body: unknown): Record<string, string[]> {
  if (typeof body !== "object" || body === null || !("fields" in body)) return {};
  const { fields } = body;
  if (typeof fields !== "object" || fields === null) return {};
  const result: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(fields)) {
    if (Array.isArray(value) && value.every((m) => typeof m === "string")) result[name] = value;
  }
  return result;
}

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Awaits an `api` call and returns its data, or throws `ApiError`. Use it inside query hooks. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) throw new ApiError(response.status, messagesFrom(error), codeFrom(error), fieldsFrom(error));
  return data as T;
}

/** The text to show the user for any error a query or mutation throws. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return NETWORK_MESSAGE;
  return FALLBACK_MESSAGE;
}

/** The API refused the request because it is outside the user's shift (T-106, D-028) or on approved leave (T-2330). */
export function isOutsideShift(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.code === OUTSIDE_SHIFT || error.code === ON_LEAVE);
}

/** The API refused the request because the agency's plan has run out: read only or suspended (T-826, D-750). */
export function isAgencyBlocked(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.code === AGENCY_RESTRICTED || error.code === AGENCY_SUSPENDED);
}

/** The API refused the request because the caller's role may not read or do this (403, not the shift or plan rules). */
export function isForbidden(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 403 && error.code !== OUTSIDE_SHIFT && error.code !== ON_LEAVE && !isAgencyBlocked(error);
}

/** The record is not there for this caller: missing, archived or outside their scope (the API answers 404 for all three). */
export function isNotFound(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 404;
}

/** The validation sentence(s) for the property `name` (the API's name for it), or `null`. */
export function fieldMessage(error: unknown, name: string): string | null {
  if (!(error instanceof ApiError)) return null;
  const messages = error.fields[name];
  return messages?.length ? messages.join(" ") : null;
}

/**
 * The sentences a form must still show in its own note: every one except those a rendered field
 * (`shown`, by API property name) already shows next to its input.
 */
export function unplacedMessages(error: unknown, shown: ReadonlySet<string>): string[] {
  if (!(error instanceof ApiError)) return [errorMessage(error)];
  const rest = [...error.messages];
  for (const [name, messages] of Object.entries(error.fields)) {
    if (!shown.has(name)) continue;
    for (const message of messages) {
      const at = rest.indexOf(message);
      if (at >= 0) rest.splice(at, 1);
    }
  }
  return rest;
}
