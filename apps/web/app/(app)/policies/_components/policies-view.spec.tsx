// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PoliciesView } from "./policies-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const h = vi.hoisted(() => ({
  user: { id: "u1", role: "BOSS" } as { id: string; role: string },
  list: {} as Record<string, unknown>,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  noNav: false,
  noAccess: false,
  archive: undefined as unknown,
  ack: undefined as unknown,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => ({
  usePolicies: () => h.list,
  useArchivePolicy: () => h.archive,
  useAcknowledgePolicy: () => h.ack,
}));
vi.mock("./policy-form-sheet", () => ({
  PolicyFormSheet: ({ open, policy, onOpenChange }: { open: boolean; policy: { title: string } | null; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div data-testid="form">
        {policy ? `revise ${policy.title}` : "publish"}
        <button onClick={() => onOpenChange(false)}>close form</button>
        <button onClick={() => onOpenChange(true)}>keep form</button>
      </div>
    ) : null,
}));
vi.mock("./policy-pending-sheet", () => ({
  PolicyPendingSheet: ({ policy, onOpenChange }: { policy: { title: string } | null; onOpenChange: (o: boolean) => void }) =>
    policy ? (
      <div data-testid="pending">
        {policy.title}
        <button onClick={() => onOpenChange(false)}>close pending</button>
      </div>
    ) : null,
}));
vi.mock("./policy-history-sheet", () => ({
  PolicyHistorySheet: ({ policy, onOpenChange }: { policy: { title: string } | null; onOpenChange: (o: boolean) => void }) =>
    policy ? (
      <div data-testid="history">
        {policy.title}
        <button onClick={() => onOpenChange(false)}>close history</button>
      </div>
    ) : null,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });
const policy = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Leave policy",
  body: "Twelve days.",
  version: 2,
  updatedAt: "2026-11-12T19:00:00.000Z",
  acknowledgedAt: null,
  pendingCount: 4,
  createdBy: { name: "Deepa", role: "BOSS" },
  ...over,
});
const ready = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, isPending: false, error: null, isFetching: false });

let archive: Mutation;
let ack: Mutation;
beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "BOSS" };
  h.params = new URLSearchParams();
  h.noNav = false;
  h.noAccess = false;
  h.list = ready([policy()]);
  archive = mut();
  ack = mut();
  h.archive = archive;
  h.ack = ack;
});
afterEach(cleanup);

describe("PoliciesView reading", () => {
  it("shows the version, author, India time and an unconfirmed badge", () => {
    render(<PoliciesView />);
    expect(screen.getByRole("heading", { name: "Leave policy" })).toBeTruthy();
    expect(screen.getByText(/Version 2 · Deepa · Owner · Published/)).toBeTruthy();
    expect(screen.getByText(/^13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Needs your confirmation")).toBeTruthy();
    expect(screen.getByText("Twelve days.")).toBeTruthy();
  });

  it("shows the read badge and the confirmation time once acknowledged", () => {
    h.list = ready([policy({ acknowledgedAt: "2026-11-10T04:00:00.000Z" })]);
    render(<PoliciesView />);
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.getByText(/You confirmed version 2 on/)).toBeTruthy();
    expect(screen.getByText(/^10 Nov 2026/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /I have read/ })).toBeNull();
  });

  it("shows skeletons while loading, an error, or nothing for a missing nav entry", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    const first = render(<PoliciesView />);
    expect(screen.queryByRole("article")).toBeNull();
    first.unmount();
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    const second = render(<PoliciesView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
    second.unmount();
    h.noNav = true;
    const third = render(<PoliciesView />);
    expect(third.container.textContent).toBe("");
  });

  it("tells a role without access so", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "RECRUITER" };
    render(<PoliciesView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("searches and pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([policy()], 45);
    render(<PoliciesView />);
    await user.type(screen.getByRole("textbox", { name: "Search policies" }), "leave{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "leave", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("PoliciesView empty states", () => {
  it("invites the Owner to publish the first policy", () => {
    h.list = ready([]);
    render(<PoliciesView />);
    expect(screen.getByText("No policies yet")).toBeTruthy();
    expect(screen.getByText("Publish the first one so everyone can read and confirm it.")).toBeTruthy();
  });

  it("tells a Recruiter that policies will show up", () => {
    h.user = { id: "u2", role: "RECRUITER" };
    h.list = ready([]);
    render(<PoliciesView />);
    expect(screen.getByText("Policies your company publishes show up here.")).toBeTruthy();
  });

  it("explains an empty search", () => {
    h.params = new URLSearchParams("q=zzz");
    h.list = ready([]);
    render(<PoliciesView />);
    expect(screen.getByText("No policies match your search")).toBeTruthy();
    expect(screen.getByText("Try a different word.")).toBeTruthy();
  });
});

describe("PoliciesView acknowledging", () => {
  it("sends the version on screen and thanks the reader", async () => {
    const user = userEvent.setup();
    h.user = { id: "u2", role: "RECRUITER" };
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: /I have read this policy/ }));
    expect(ack.mutate.mock.calls[0][0]).toEqual({ id: "p1", version: 2 });
    ack.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Thanks, noted.");
  });

  it("shows the API's 409 under the button and disables it while saving", () => {
    ack.isError = true;
    ack.error = new ApiError(409, ["A newer version was published."]);
    ack.isPending = true;
    render(<PoliciesView />);
    expect(screen.getByText("A newer version was published.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Saving…/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PoliciesView managing", () => {
  it("gives a Recruiter no publish, revise, history, pending or remove controls", () => {
    h.user = { id: "u2", role: "RECRUITER" };
    render(<PoliciesView />);
    expect(screen.queryByRole("button", { name: /Publish policy/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Revise/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /History/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /pending/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("opens the publish form, then the revise form, and closes them", async () => {
    const user = userEvent.setup();
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: /Publish policy/ }));
    expect(screen.getByTestId("form").textContent).toContain("publish");
    await user.click(screen.getByRole("button", { name: "keep form" }));
    expect(screen.getByTestId("form")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close form" }));
    expect(screen.queryByTestId("form")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Revise/ }));
    expect(screen.getByTestId("form").textContent).toContain("revise Leave policy");
  });

  it("shows who still owes a tick and the version history", async () => {
    const user = userEvent.setup();
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: /4 pending/ }));
    expect(screen.getByTestId("pending").textContent).toContain("Leave policy");
    await user.click(screen.getByRole("button", { name: "close pending" }));
    expect(screen.queryByTestId("pending")).toBeNull();
    await user.click(screen.getByRole("button", { name: /History/ }));
    expect(screen.getByTestId("history").textContent).toContain("Leave policy");
    await user.click(screen.getByRole("button", { name: "close history" }));
    expect(screen.queryByTestId("history")).toBeNull();
  });

  it("counts zero pending when the API sends none", () => {
    h.list = ready([policy({ pendingCount: undefined })]);
    render(<PoliciesView />);
    expect(screen.getByRole("button", { name: /0 pending/ })).toBeTruthy();
  });

  it("removes a policy after confirming, with a toast", async () => {
    const user = userEvent.setup();
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: "Remove Leave policy" }));
    expect(screen.getByText(/"Leave policy" will no longer show for anyone/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove policy" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("p1");
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Policy removed.");
  });

  it("shows the API's sentence in a toast when removing is refused", async () => {
    const user = userEvent.setup();
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: "Remove Leave policy" }));
    await user.click(screen.getByRole("button", { name: "Remove policy" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(403, ["Not allowed."]));
    expect(toast.error).toHaveBeenCalledWith("Not allowed.");
  });

  it("cancels the removal without calling the API", async () => {
    const user = userEvent.setup();
    render(<PoliciesView />);
    await user.click(screen.getByRole("button", { name: "Remove Leave policy" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
  });
});
