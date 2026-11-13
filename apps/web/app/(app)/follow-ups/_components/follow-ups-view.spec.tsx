// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FollowUpsView } from "./follow-ups-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const h = vi.hoisted(() => ({
  user: { id: "u1", role: "RECRUITER" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  list: {} as Record<string, unknown>,
  calls: [] as Array<[string, number, number, boolean]>,
  done: undefined as unknown,
  noNav: false,
  noAccess: false,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./follow-up-sheet", () => ({ FollowUpSheet: ({ open }: { open: boolean }) => (open ? <div data-testid="sheet" /> : null) }));
vi.mock("./queries", () => ({
  useFollowUps: (due: string, page: number, size: number, enabled: boolean) => {
    h.calls.push([due, page, size, enabled]);
    return h.list;
  },
  useSetFollowUpDone: () => h.done,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const row = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  title: "Call Deepa",
  notes: "Ask about notice",
  dueDate: "2026-11-13",
  status: "TODO",
  candidate: { id: "c1", code: 5, name: "Deepa" },
  createdBy: { id: "u1", name: "Me" },
  ...over,
});
const ready = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, isPending: false, error: null, isFetching: false });

let done: Mutation;
beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "RECRUITER" };
  h.params = new URLSearchParams();
  h.calls = [];
  h.noNav = false;
  h.noAccess = false;
  h.list = ready([row()]);
  done = { mutate: vi.fn(), isPending: false };
  h.done = done;
});
afterEach(cleanup);

describe("FollowUpsView access", () => {
  it("renders nothing without a nav entry, and does not ask", () => {
    h.noNav = true;
    const { container } = render(<FollowUpsView />);
    expect(container.textContent).toBe("");
    expect(h.calls.at(-1)?.[3]).toBe(false);
  });

  it("tells a role without access so and does not ask", () => {
    h.noAccess = true;
    render(<FollowUpsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(h.calls.at(-1)?.[3]).toBe(false);
  });
});

describe("FollowUpsView list", () => {
  it("asks for today's follow-ups by default and shows title, candidate link, notes, date and status", () => {
    render(<FollowUpsView />);
    expect(h.calls.at(-1)).toEqual(["TODAY", 1, 20, true]);
    expect(screen.getByText("Call Deepa")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Deepa CAND-0005/ }).getAttribute("href")).toBe("/candidates?candidate=c1");
    expect(screen.getByText("Ask about notice")).toBeTruthy();
    expect(screen.getByText(/13 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText(/^From /)).toBeNull();
  });

  it("shows who set a follow-up another person created, and omits an empty candidate and notes", () => {
    h.list = ready([row({ candidate: null, notes: null, createdBy: { id: "u9", name: "Asha" } })]);
    render(<FollowUpsView />);
    expect(screen.getByText("From Asha")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("reads the due window from the URL and falls back to today for an unknown one", () => {
    h.params = new URLSearchParams("due=OVERDUE");
    const first = render(<FollowUpsView />);
    expect(h.calls.at(-1)?.[0]).toBe("OVERDUE");
    first.unmount();
    h.params = new URLSearchParams("due=bogus");
    render(<FollowUpsView />);
    expect(h.calls.at(-1)?.[0]).toBe("TODAY");
  });

  it("switches window through the URL, with Today clearing the key", async () => {
    const user = userEvent.setup();
    render(<FollowUpsView />);
    await user.click(screen.getByRole("tab", { name: "Later" }));
    expect(h.setParams).toHaveBeenCalledWith({ due: "LATER", page: null });
  });

  it("clears the key when going back to Today", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("due=LATER");
    render(<FollowUpsView />);
    await user.click(screen.getByRole("tab", { name: "Today" }));
    expect(h.setParams).toHaveBeenCalledWith({ due: null, page: null });
  });

  it("pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([row()], 45);
    render(<FollowUpsView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ due: null, page: "2" });
  });

  it.each([
    ["OVERDUE", "Nothing overdue. Well done."],
    ["TODAY", "No follow-ups due today."],
    ["TOMORROW", "No follow-ups due tomorrow."],
    ["LATER", "Nothing planned after tomorrow."],
  ])("explains an empty %s window", (due, text) => {
    h.params = new URLSearchParams(`due=${due}`);
    h.list = ready([]);
    render(<FollowUpsView />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("shows skeletons then the API's error", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    const first = render(<FollowUpsView />);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    render(<FollowUpsView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
  });

  it("opens the add sheet", async () => {
    const user = userEvent.setup();
    render(<FollowUpsView />);
    await user.click(screen.getByRole("button", { name: /Add follow-up/ }));
    expect(screen.getByTestId("sheet")).toBeTruthy();
  });
});

describe("FollowUpsView marking done", () => {
  it("marks an open one done with a toast", async () => {
    const user = userEvent.setup();
    render(<FollowUpsView />);
    await user.click(screen.getByRole("button", { name: /Mark done/ }));
    expect(done.mutate.mock.calls[0][0]).toEqual({ id: "t1", done: true });
    done.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Marked done.");
  });

  it("reopens a done one with a toast", async () => {
    const user = userEvent.setup();
    h.list = ready([row({ status: "DONE" })]);
    render(<FollowUpsView />);
    await user.click(screen.getByRole("button", { name: /Reopen/ }));
    expect(done.mutate.mock.calls[0][0]).toEqual({ id: "t1", done: false });
    done.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Opened again.");
  });

  it("shows the API's sentence when it is refused", async () => {
    const user = userEvent.setup();
    render(<FollowUpsView />);
    await user.click(screen.getByRole("button", { name: /Mark done/ }));
    done.mutate.mock.calls[0][1].onError(new ApiError(403, ["Not your follow-up."]));
    expect(toast.error).toHaveBeenCalledWith("Not your follow-up.");
  });

  it("disables the buttons while a change is saving", () => {
    done.isPending = true;
    render(<FollowUpsView />);
    expect((screen.getByRole("button", { name: /Mark done/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables Reopen while saving", () => {
    done.isPending = true;
    h.list = ready([row({ status: "DONE" })]);
    render(<FollowUpsView />);
    expect((screen.getByRole("button", { name: /Reopen/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
