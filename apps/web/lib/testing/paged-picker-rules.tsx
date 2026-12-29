import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi, type Mock } from "vitest";
import { answerGets, apiOk, pageOf, queriesTo } from "./paged-picker";

/** Stands in for the browser's observer, so a spec can say "the end of the list came into view". */
class ScrollObserver {
  static live = new Set<ScrollObserver>();
  constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
  observe() {
    ScrollObserver.live.add(this);
  }
  disconnect() {
    ScrollObserver.live.delete(this);
  }
  static reachEnd() {
    for (const observer of [...ScrollObserver.live]) observer.callback([{ isIntersecting: true }]);
  }
}

/** The drop-down picker whose field is labelled `label`. */
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}\\*?$`), { selector: "button[data-option-picker]" });
const open = async (label: string) => {
  await waitFor(() => field(label));
  if (field(label).getAttribute("aria-expanded") === "false") fireEvent.click(field(label));
};
const matches = (label: string) => within(screen.getByRole("list", { name: `${label} matches` }));

/**
 * The rules every paged `OptionPicker` keeps (T-2444b): it reads small pages from `path` with its own `filters`, searches on
 * the server with `q` from page 1, adds the next page when the end of the list scrolls into view, and still names the chosen
 * row when a later search lists others. `row(n)` is the n-th API row and must show the text `Deepa <n>` as its title.
 */
export function itPagesAndSearches(
  get: Mock,
  picker: {
    label: string;
    path: string;
    row: (n: number) => unknown;
    /** Renders the form, up to the point where the picker's field is on screen. */
    show: () => unknown;
    filters?: Record<string, unknown>;
    /** False when a choice leaves the form at once (New message). */
    keepsChoice?: boolean;
    /** The answers of the other routes the form reads. */
    others?: Parameters<typeof answerGets>[1];
  },
) {
  const { label, path, row, show, filters = {}, keepsChoice = true, others = {} } = picker;
  const TOTAL = 10;
  const title = (n: number) => new RegExp(`^Deepa ${n}(?!\\d)`);
  const answer = () =>
    answerGets(get, {
      ...others,
      [path]: (query) => {
        if (query.q) return apiOk(pageOf([row(42)], 1, 1));
        const rows = Array.from({ length: TOTAL }, (_, i) => row(i + 1));
        return apiOk(query.page === 2 ? pageOf(rows.slice(8), 2, TOTAL) : pageOf(rows.slice(0, 8), 1, TOTAL));
      },
    });
  afterEach(() => {
    vi.unstubAllGlobals();
    ScrollObserver.live.clear();
  });

  it(`${label}: reads the first small page with no search text`, async () => {
    answer();
    await show();
    await open(label);
    await waitFor(() => matches(label).getByText(title(1)));
    // A form may read the same route for something else, with its own page size.
    expect(queriesTo(get, path).find((q) => q.pageSize === 8)).toEqual({ ...filters, q: undefined, page: 1, pageSize: 8 });
    expect(matches(label).queryByText(title(9))).toBeNull();
  });

  it(`${label}: adds the next page when the end of the list scrolls into view`, async () => {
    vi.stubGlobal("IntersectionObserver", ScrollObserver);
    answer();
    await show();
    await open(label);
    await waitFor(() => matches(label).getByText(title(1)));
    act(() => ScrollObserver.reachEnd());
    await waitFor(() => matches(label).getByText(title(10)));
    expect(matches(label).getByText(title(1))).toBeTruthy();
    expect(queriesTo(get, path).at(-1)).toEqual({ ...filters, q: undefined, page: 2, pageSize: 8 });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it(`${label}: searches on the server${keepsChoice ? " and keeps naming the chosen one" : ""}`, async () => {
    answer();
    await show();
    await open(label);
    await waitFor(() => matches(label).getByText(title(2)));
    if (keepsChoice) {
      fireEvent.click(matches(label).getByText(title(2)));
      expect(field(label).textContent).toMatch(title(2));
      await open(label);
    }
    fireEvent.change(screen.getByRole("searchbox", { name: `Search ${label}` }), { target: { value: " deepa 42 " } });
    await waitFor(() => matches(label).getByText(title(42)));
    expect(queriesTo(get, path).at(-1)).toEqual({ ...filters, q: "deepa 42", page: 1, pageSize: 8 });
    expect(matches(label).queryByText(title(2))).toBeNull();
    if (keepsChoice) expect(field(label).textContent).toMatch(title(2));
  });
}
