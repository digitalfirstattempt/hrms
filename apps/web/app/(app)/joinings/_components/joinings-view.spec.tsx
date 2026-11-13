// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningsView } from "./joinings-view";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/joinings",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("@/lib/session", () => session);
const q = vi.hoisted(() => ({
  useJoinings: vi.fn(),
  useJoiningChanges: vi.fn(),
  useScheduleJoining: vi.fn(),
  useMoveJoining: vi.fn(),
  useJoiningDocuments: vi.fn(),
  useSetJoiningDocument: vi.fn(),
}));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/components/patterns/submission-picker", () => ({ SubmissionPicker: () => <div>picker</div> }));

const joining = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  joiningDate: "2026-11-20",
  maturesOn: "2027-02-18",
  billingDays: 90,
  pendingDocuments: 2,
  annualCtcPaise: null,
  submission: { stage: "SELECTED", candidate: { name: `Deepa ${id}`, code: 12 }, requirement: { title: "Accountant", client: { name: "Deepa Textiles" } } },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 25, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const mutation = () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });

function show(role = "MANAGER", search = "") {
  nav.search = search;
  session.useCurrentUser.mockReturnValue({ id: "u1", role });
  return render(<JoiningsView />);
}

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 00:30 on 12 Nov in India while UTC is still the 11th.
  vi.setSystemTime(new Date("2026-11-11T19:00:00.000Z"));
  vi.clearAllMocks();
  q.useJoinings.mockReturnValue(result(page([])));
  q.useJoiningChanges.mockReturnValue({ data: { items: [] }, isPending: false, error: null });
  q.useScheduleJoining.mockReturnValue(mutation());
  q.useMoveJoining.mockReturnValue(mutation());
  q.useJoiningDocuments.mockReturnValue(result({ items: [], pendingCount: 0 }));
  q.useSetJoiningDocument.mockReturnValue(mutation());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Joinings list", () => {
  it("reads this India month and prints each row's dates, documents and billing", () => {
    q.useJoinings.mockReturnValue(result(page([joining("a"), joining("b", { pendingDocuments: 0 })])));
    show();
    expect(q.useJoinings).toHaveBeenCalledWith({ month: "2026-11" }, 1, expect.any(Number), true);
    expect(screen.getByLabelText("Month")).toHaveProperty("value", "2026-11");
    const row = screen.getByRole("row", { name: /Deepa a/ });
    expect(within(row).getByText("20 Nov 2026")).toBeTruthy();
    expect(within(row).getByText("18 Feb 2027")).toBeTruthy();
    expect(within(row).getByText("90 billing days")).toBeTruthy();
    expect(within(row).getByText("CAND-0012")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Documents for Deepa a: 2 pending" }).length).toBe(2);
    expect(screen.getAllByRole("button", { name: "Documents for Deepa b: complete" }).length).toBe(2);
  });

  it("uses ?month, and a cleared month input keeps the one in the URL", () => {
    show("MANAGER", "month=2026-03&page=2");
    expect(q.useJoinings).toHaveBeenCalledWith({ month: "2026-03" }, 2, expect.any(Number), true);
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-05" } });
    expect(nav.replace).toHaveBeenLastCalledWith("/joinings?month=2026-05", { scroll: false });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "" } });
    expect(nav.replace).toHaveBeenLastCalledWith("/joinings?month=2026-03", { scroll: false });
  });

  it("Today and Tomorrow are one India day, shown instead of the month input", () => {
    show("TL", "view=today");
    expect(q.useJoinings).toHaveBeenCalledWith({ from: "2026-11-12", to: "2026-11-12" }, 1, expect.any(Number), true);
    expect(screen.queryByLabelText("Month")).toBeNull();
    expect(screen.getByText("Thu, 12 Nov, 2026")).toBeTruthy();
    expect(screen.getByText("No joinings today.")).toBeTruthy();
    cleanup();
    show("TL", "view=tomorrow");
    expect(q.useJoinings).toHaveBeenLastCalledWith({ from: "2026-11-13", to: "2026-11-13" }, 1, expect.any(Number), true);
    expect(screen.getByText("No joinings tomorrow.")).toBeTruthy();
  });

  it("switches view through ?view, resetting the page, and the month tab clears the key", async () => {
    show("MANAGER", "view=today&page=4&month=2026-03");
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Tomorrow" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/joinings?view=tomorrow&month=2026-03", { scroll: false });
    await user.click(screen.getByRole("tab", { name: "Month" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/joinings?month=2026-03", { scroll: false });
  });

  it("shows loading, error and the month empty state", () => {
    q.useJoinings.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = show();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(3);
    cleanup();
    q.useJoinings.mockReturnValue(result(undefined, { error: new ApiError(500, ["Could not load joinings."]) }));
    show();
    expect(screen.getByText("Could not load joinings.")).toBeTruthy();
    cleanup();
    q.useJoinings.mockReturnValue(result(page([])));
    show();
    expect(screen.getByText("No joinings this month.")).toBeTruthy();
  });

  it("pages through the server list and clamps a page past the end", async () => {
    q.useJoinings.mockReturnValue(result(page([joining("a")], { total: 60 })));
    show();
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(nav.replace).toHaveBeenCalledWith("/joinings?page=2", { scroll: false });
    cleanup();
    nav.replace.mockClear();
    q.useJoinings.mockReturnValue(result(page([], { page: 7, total: 30 })));
    show("MANAGER", "page=7");
    expect(nav.replace).toHaveBeenCalledWith("/joinings?page=2", { scroll: false });
  });

  it("a page 1 request from a later page drops ?page", async () => {
    q.useJoinings.mockReturnValue(result(page([joining("a")], { page: 2, total: 60 })));
    show("MANAGER", "page=2");
    await userEvent.setup().click(screen.getByRole("button", { name: /Previous/ }));
    expect(nav.replace).toHaveBeenCalledWith("/joinings", { scroll: false });
  });
});

describe("Roles", () => {
  it("lets a Team Lead schedule and edit", async () => {
    q.useJoinings.mockReturnValue(result(page([joining("a")])));
    show("TL");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Change joining date for Deepa a" }));
    expect(screen.getByRole("dialog", { name: "Joining: Deepa a" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Schedule joining" }));
    expect(screen.getByRole("dialog", { name: "Schedule joining" })).toBeTruthy();
  });

  it("shows Accounts the list read-only: no Schedule, no Edit, documents still open", async () => {
    q.useJoinings.mockReturnValue(result(page([joining("a")])));
    show("ACCOUNTS");
    expect(screen.queryByRole("button", { name: "Schedule joining" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change joining date/ })).toBeNull();
    q.useJoiningDocuments.mockReturnValue(result({ items: [{ documentType: "PHOTO", status: "PENDING", tickedBy: null, tickedAt: null }], pendingCount: 1 }));
    await userEvent.setup().click(screen.getAllByRole("button", { name: /Documents for Deepa a/ })[0]);
    expect(screen.getByRole("dialog", { name: "Joining documents: Deepa a" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Received" })).toBeNull();
  });

  it("shows a Recruiter No access and reads nothing", () => {
    show("RECRUITER");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(q.useJoinings).toHaveBeenCalledWith(expect.anything(), 1, expect.any(Number), false);
  });
});
