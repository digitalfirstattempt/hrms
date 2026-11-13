// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FeedbackView } from "./feedback-view";

const h = vi.hoisted(() => ({
  user: { id: "u1", role: "RECRUITER" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  // results by the query's page size: 1 is the "latest" probe, anything else the list
  latest: {} as Record<string, unknown>,
  list: {} as Record<string, unknown>,
  queries: [] as unknown[],
  noNav: false,
  noAccess: false,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: h.params, get: (k: string) => h.params.get(k) ?? "", page: 1, setParams: h.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./send-feedback-sheet", () => ({ SendFeedbackSheet: ({ open }: { open: boolean }) => (open ? <div data-testid="send-sheet" /> : null) }));
vi.mock("./review-feedback-sheet", () => ({
  ReviewFeedbackSheet: ({ feedback, onOpenChange }: { feedback: { body: string } | null; onOpenChange: (o: boolean) => void }) =>
    feedback ? (
      <div data-testid="review-sheet">
        {feedback.body}
        <button onClick={() => onOpenChange(false)}>close review</button>
        <button onClick={() => onOpenChange(true)}>keep review</button>
      </div>
    ) : null,
}));
vi.mock("./queries", () => ({
  useFeedback: (query: { pageSize: number }) => {
    h.queries.push(query);
    return query.pageSize === 1 ? h.latest : h.list;
  },
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const item = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  date: "2026-11-12",
  body: "10 calls",
  author: { name: "Deepa" },
  reviewedAt: null,
  reviewedBy: null,
  reply: null,
  ...over,
});
const ready = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 19:00 UTC on the 12th is already the 13th in India.
  vi.setSystemTime(new Date("2026-11-12T19:00:00.000Z"));
  h.user = { id: "u1", role: "RECRUITER" };
  h.params = new URLSearchParams();
  h.queries = [];
  h.noNav = false;
  h.noAccess = false;
  h.latest = ready([]);
  h.list = ready([item()]);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("FeedbackView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<FeedbackView />);
    expect(container.textContent).toBe("");
  });

  it("tells a role without access so", () => {
    h.noAccess = true;
    render(<FeedbackView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});

describe("FeedbackView for a recruiter", () => {
  it("lists their own updates without an author and offers to send today's", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<FeedbackView />);
    expect(screen.getByText("10 calls")).toBeTruthy();
    expect(screen.queryByText("Deepa")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Send today's feedback/ }));
    expect(screen.getByTestId("send-sheet")).toBeTruthy();
  });

  it("disables sending once today's (India date) update is in", () => {
    h.latest = ready([item({ date: "2026-11-13" })]);
    render(<FeedbackView />);
    expect((screen.getByRole("button", { name: /Sent for today/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("still allows sending when the last update was on an earlier day", () => {
    h.latest = ready([item({ date: "2026-11-12" })]);
    render(<FeedbackView />);
    expect((screen.getByRole("button", { name: /Send today's feedback/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables the button while the latest probe loads", () => {
    h.latest = { data: undefined, isPending: true, error: null, isFetching: true };
    render(<FeedbackView />);
    expect((screen.getByRole("button", { name: /Send today's feedback/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains an empty list", () => {
    h.list = ready([]);
    render(<FeedbackView />);
    expect(screen.getByText("No feedback sent yet")).toBeTruthy();
  });

  it("shows skeletons then the API's error", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    const first = render(<FeedbackView />);
    expect(screen.queryByRole("article")).toBeNull();
    first.unmount();
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    render(<FeedbackView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
  });

  it("pages through the URL", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    h.list = ready([item()], 45);
    render(<FeedbackView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("FeedbackView for a team lead", () => {
  beforeEach(() => {
    vi.useRealTimers();
    h.user = { id: "u2", role: "TL" };
  });

  it("asks the API for the pending updates by default and shows authors", () => {
    render(<FeedbackView />);
    expect(h.queries.at(-1)).toEqual({ page: 1, pageSize: 20, status: "PENDING", q: undefined });
    expect(screen.getByText("Deepa")).toBeTruthy();
  });

  it("opens the review sheet for a pending row and closes it, and shows no Review once reviewed", async () => {
    const user = userEvent.setup();
    h.list = ready([item(), item({ id: "f2", body: "done", reviewedAt: "2026-11-12T19:00:00.000Z" })]);
    render(<FeedbackView />);
    expect(screen.getAllByRole("button", { name: "Review" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByTestId("review-sheet").textContent).toContain("10 calls");
    await user.click(screen.getByRole("button", { name: "keep review" }));
    expect(screen.getByTestId("review-sheet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close review" }));
    expect(screen.queryByTestId("review-sheet")).toBeNull();
  });

  it("switches between the two tabs through the URL", async () => {
    const user = userEvent.setup();
    render(<FeedbackView />);
    await user.click(screen.getByRole("tab", { name: "Reviewed" }));
    expect(h.setParams).toHaveBeenCalledWith({ status: "REVIEWED", page: null });
  });

  it("goes back to the pending tab with a null status", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("status=REVIEWED");
    render(<FeedbackView />);
    await user.click(screen.getByRole("tab", { name: "To review" }));
    expect(h.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("reads the reviewed tab and the search from the URL", () => {
    h.params = new URLSearchParams("status=REVIEWED&q=deepa");
    render(<FeedbackView />);
    expect(h.queries.at(-1)).toEqual({ page: 1, pageSize: 20, status: "REVIEWED", q: "deepa" });
  });

  it("searches through the URL", async () => {
    const user = userEvent.setup();
    render(<FeedbackView />);
    await user.type(screen.getByRole("textbox", { name: "Search feedback" }), "deepa{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
  });

  it.each([
    ["", "PENDING", "Nothing to review"],
    ["", "REVIEWED", "No reviewed feedback yet"],
    ["zzz", "PENDING", "No feedback matches your search"],
  ])("explains an empty list for q=%s status=%s", (q, status, title) => {
    h.params = new URLSearchParams(`status=${status}${q ? `&q=${q}` : ""}`);
    h.list = ready([]);
    render(<FeedbackView />);
    expect(screen.getByText(title)).toBeTruthy();
  });
});
