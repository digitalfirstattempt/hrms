import { OUTSIDE_SHIFT } from "@fa/shared";

const FALLBACK_MESSAGE = "Something went wrong. Try again.";
const NETWORK_MESSAGE = "Can't reach the server. Check your connection and try again.";

/**
 * Every failed API call becomes this. `messages` are the API's sentences, ready to show. `code` is
 * the body's machine-readable `code` when the API sends one (`OUTSIDE_SHIFT`, D-028).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly code?: string,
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
  if (Array.isArray(message) && message.every((m) => typeof m === "string")) return message;
  return [FALLBACK_MESSAGE];
}

function codeFrom(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("code" in body)) return undefined;
  return typeof body.code === "string" ? body.code : undefined;
}

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Awaits an `api` call and returns its data, or throws `ApiError`. Use it inside query hooks. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) throw new ApiError(response.status, messagesFrom(error), codeFrom(error));
  return data as T;
}

/** The text to show the user for any error a query or mutation throws. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return NETWORK_MESSAGE;
  return FALLBACK_MESSAGE;
}

/** The API refused the request because it is outside the user's shift (T-106, D-028). */
export function isOutsideShift(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === OUTSIDE_SHIFT;
}
