import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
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

/**
 * Opens every drop-down picker (`OptionPicker`, T-2454) that is closed, so a spec can read its search box and matches.
 * A picker closes itself when a match is chosen, so call it again to open it a second time.
 */
export function openPickers() {
  for (const trigger of document.querySelectorAll<HTMLElement>("button[data-option-picker][aria-expanded=false]")) fireEvent.click(trigger);
}

/**
 * Opens one multi-select recipient drop-down (`RecipientChooser`, T-2454) by its group's name, e.g. `/Vendors/`. Only one
 * drop-down is open at a time, as for a person: close it with `closeDropdown` before opening the next.
 */
export function openRecipientPicker(group: RegExp) {
  const field = [...document.querySelectorAll<HTMLElement>("[role=group]")].find((g) => group.test(g.getAttribute("aria-label") ?? ""));
  const trigger = field?.querySelector<HTMLElement>("button[data-recipient-picker]");
  if (!trigger) throw new Error(`No recipient drop-down named ${group}`);
  fireEvent.click(trigger);
}

/** Presses Escape, which closes the open drop-down. */
export function closeDropdown() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

/** The text on a drop-down picker's field: the chosen option's title and detail, or its placeholder (T-2454). */
export function pickerText(index = 0): string {
  return document.querySelectorAll("button[data-option-picker]")[index]?.textContent ?? "";
}

/** Renders `ui` inside a fresh query client with no retries, with its drop-down pickers open (`open: false` leaves them closed: an open one hides the rest of the form). */
export function renderWithQuery(ui: ReactNode, { open = true }: { open?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  if (open) openPickers();
  return utils;
}
