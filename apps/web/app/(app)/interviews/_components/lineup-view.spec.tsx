// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupView } from "./lineup-view";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/interviews",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace }),
}));

const hooks = vi.hoisted(() => ({ useLineupCounts: vi.fn(), useLineupSheet: vi.fn() }));
vi.mock("@/lib/interviews", () => ({ useLineupCounts: hooks.useLineupCounts, useLineupSheet: hooks.useLineupSheet }));
vi.mock("./lineup-settings", () => ({ LineupSettings: () => null }));
vi.mock("./lineup-range-kpis", () => ({ LineupRangeKpis: () => null }));
vi.mock("./lineup-breakdown", () => ({ BREAKDOWN_BY: ["DAY"], LineupBreakdown: () => null }));
vi.mock("./interview-table", () => ({ InterviewTable: () => <div>sheet table</div> }));

const empty = { data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };

function setup(search = "") {
  nav.search = search;
  hooks.useLineupCounts.mockReturnValue({ data: undefined, isError: false });
  hooks.useLineupSheet.mockReturnValue(empty);
  render(<LineupView enabled onEdit={() => undefined} />);
  return userEvent.setup();
}

const outcomeSelect = () => screen.getByRole("combobox", { name: "Post-interview status" });

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T06:00:00.000Z"));
  nav.replace.mockReset();
  for (const hook of Object.values(hooks)) hook.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LineupView: post-interview outcome filter (T-2469)", () => {
  it("reads the whole sheet with any outcome by default", () => {
    setup();
    expect(outcomeSelect().textContent).toContain("Any outcome now");
    expect(hooks.useLineupSheet).toHaveBeenLastCalledWith("FRESH", "2026-12-09", "2026-12-09", 1, 20, true, undefined);
  });

  it("narrows the sheet to the outcome in ?postInterview=, and names it when empty", () => {
    setup("postInterview=HR_SELECT&lineup=RESCHEDULED");
    expect(outcomeSelect().textContent).toContain("Now: HR select");
    expect(hooks.useLineupSheet).toHaveBeenLastCalledWith("RESCHEDULED", "2026-12-09", "2026-12-09", 1, 20, true, "HR_SELECT");
    expect(screen.getByText("No rescheduled line-ups at HR select in these days.")).toBeTruthy();
  });

  it("ignores an unknown outcome", () => {
    setup("postInterview=BAD");
    expect(hooks.useLineupSheet).toHaveBeenLastCalledWith("FRESH", "2026-12-09", "2026-12-09", 1, 20, true, undefined);
    expect(screen.getByText("No fresh line-ups in these days.")).toBeTruthy();
  });

  it("sets the outcome from the select and goes back to page 1, and All clears it", async () => {
    let user = setup("page=3");
    await user.click(outcomeSelect());
    await user.click(screen.getByRole("option", { name: "Now: Shared with client" }));
    expect(nav.replace.mock.calls.at(-1)?.[0]).toBe("/interviews?postInterview=SHARED_WITH_CLIENT");
    cleanup();
    user = setup("postInterview=SELECTED&page=2");
    await user.click(outcomeSelect());
    await user.click(screen.getByRole("option", { name: "Any outcome now" }));
    expect(nav.replace.mock.calls.at(-1)?.[0]).toBe("/interviews");
  });
});
