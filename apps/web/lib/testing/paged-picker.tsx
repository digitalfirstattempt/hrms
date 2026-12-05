import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Mock } from "vitest";

/**
 * Helpers for specs of a paged picker (T-2444a): they mock `api` from `@/lib/api/client` and answer `GET` per path with
 * `Page<T>` bodies. Keeps each picker's spec to its own rules (which route, which filters, which labels).
 */

/** An `openapi-fetch` answer the API accepted. */
export const apiOk = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

/** An `openapi-fetch` answer the API refused with one sentence. */
export const apiRefused = (statusCode: number, message: string) => ({
  data: undefined,
  error: { statusCode, message },
  response: { ok: false, status: statusCode },
});

/** One `Page<T>` of `items` (page size 8, `PICKER_PAGE_SIZE`). */
export const pageOf = <T,>(items: T[], page: number, total: number) => ({ items, page, pageSize: 8, total });

/** Answers `GET` by path; a path with no answer is an empty page. Each answer gets the call's query. */
export function answerGets(get: Mock, answers: Record<string, (query: Record<string, unknown>) => unknown>) {
  get.mockImplementation(async (path: string, init?: { params?: { query?: Record<string, unknown> } }) => {
    const answer = answers[path];
    return answer ? answer(init?.params?.query ?? {}) : apiOk(pageOf([], 1, 0));
  });
}

/** The query of every `GET` to `path`, in call order. */
export function queriesTo(get: Mock, path: string): Record<string, unknown>[] {
  return get.mock.calls.filter(([p]) => p === path).map(([, init]) => (init as { params?: { query?: Record<string, unknown> } })?.params?.query ?? {});
}

/** Renders `ui` inside a fresh query client with no retries. */
export function renderWithQuery(ui: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}
