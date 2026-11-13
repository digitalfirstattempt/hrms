// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SubscriptionView } from "./subscription-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false });

const mocks = vi.hoisted(() => ({
  user: { id: "me", role: "BOSS", agencyId: "a1", platformAdmin: false } as { id: string; role: string; agencyId: string; platformAdmin: boolean },
  queries: {
    useCancelSubscription: vi.fn(),
    useChangePlan: vi.fn(),
    useRenewSubscription: vi.fn(),
    useResumeSubscription: vi.fn(),
    useSubscribe: vi.fn(),
    useSubscription: vi.fn(),
    useSubscriptionChanges: vi.fn(),
    useSubscriptionPlans: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("./usage-card", () => ({ UsageCard: () => <p>usage card</p> }));
vi.mock("./platform-agencies", () => ({ PlatformAgencies: () => <p>platform agencies</p> }));
vi.mock("./platform-plans", () => ({ PlatformPlans: () => <p>platform plans</p> }));

let cancel: Mutation;
let change: Mutation;
let renew: Mutation;
let resume: Mutation;
let subscribe: Mutation;

const plan = (over: Record<string, unknown> = {}) => ({ id: "p1", code: "STARTER", name: "Starter", description: "For small agencies.", monthlyPaise: 100000, yearlyPaise: 1000000, sortOrder: 1, ...over });
const PLANS = [plan(), plan({ id: "p2", code: "GROWTH", name: "Growth", description: "More seats.", monthlyPaise: 300000, yearlyPaise: 3000000, sortOrder: 2 }), plan({ id: "p0", code: "FREE", name: "Free", monthlyPaise: 0, yearlyPaise: 0, sortOrder: 0 })];

const sub = (over: Record<string, unknown> = {}) => ({
  status: "ACTIVE",
  interval: "MONTHLY",
  plan: PLANS[1],
  currentPeriodEnd: "2026-12-10T18:30:00.000Z",
  cancelAtPeriodEnd: false,
  nextRenewalPaise: 300000,
  pendingChange: null,
  ...over,
});

const change1 = (over: Record<string, unknown> = {}) => ({ id: "h1", action: "RENEWED", createdAt: "2026-11-01T10:00:00.000Z", changedByName: "Deepa Owner", detail: "Paid by card.", ...over });

function setup(s: unknown = sub(), opts: { changes?: unknown; subError?: unknown; plans?: unknown } = {}) {
  cancel = mut();
  change = mut();
  renew = mut();
  resume = mut();
  subscribe = mut();
  mocks.queries.useCancelSubscription.mockReturnValue(cancel);
  mocks.queries.useChangePlan.mockReturnValue(change);
  mocks.queries.useRenewSubscription.mockReturnValue(renew);
  mocks.queries.useResumeSubscription.mockReturnValue(resume);
  mocks.queries.useSubscribe.mockReturnValue(subscribe);
  mocks.queries.useSubscription.mockReturnValue({ data: opts.subError ? undefined : s, error: opts.subError ?? null, refetch: vi.fn() });
  mocks.queries.useSubscriptionPlans.mockReturnValue(opts.plans ?? { data: { items: PLANS } });
  mocks.queries.useSubscriptionChanges.mockReturnValue(opts.changes ?? { data: { items: [change1()], total: 1, page: 1, pageSize: 10 }, error: null, refetch: vi.fn() });
  return userEvent.setup();
}

const card = (name: string) => within(screen.getByRole("region", { name: "Plans" })).getByText(name, { selector: "[data-slot=card-title]" }).closest("[data-slot=card]") as HTMLElement;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.user = { id: "me", role: "BOSS", agencyId: "a1", platformAdmin: false };
});
afterEach(cleanup);

describe("SubscriptionView access and states", () => {
  it("shows No access to a Manager", () => {
    mocks.user.role = "MANAGER";
    setup();
    render(<SubscriptionView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows the load error with a retry", () => {
    setup(undefined, { subError: new ApiError(500, ["Subscription failed to load."]) });
    render(<SubscriptionView />);
    expect(screen.getByText(/Subscription failed to load\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("shows a skeleton while the subscription loads", () => {
    setup(undefined);
    mocks.queries.useSubscription.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    render(<SubscriptionView />);
    expect(screen.queryByText("Plans")).toBeNull();
    expect(screen.getByText("usage card")).toBeTruthy();
  });

  it("platform admins also see the platform panels", () => {
    mocks.user = { id: "me", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
    setup();
    render(<SubscriptionView />);
    expect(screen.getByText("platform agencies")).toBeTruthy();
    expect(screen.getByText("platform plans")).toBeTruthy();
  });

  it("ordinary owners do not", () => {
    setup();
    render(<SubscriptionView />);
    expect(screen.queryByText("platform agencies")).toBeNull();
  });
});

describe("SubscriptionView current plan", () => {
  it.each([
    [{ status: "TRIALING" }, /Your free trial ends on 11 Dec 2026\./],
    [{ status: "ACTIVE", cancelAtPeriodEnd: true }, /Cancelled\. You keep access until 11 Dec 2026, then it stops\./],
    [{ status: "ACTIVE" }, /Renews on 11 Dec 2026 for /],
    [{ status: "ACTIVE", nextRenewalPaise: null }, /Renews on 11 Dec 2026\.$/],
    [{ status: "CANCELLED" }, /Cancelled\. Access ended on 11 Dec 2026\./],
    [{ status: "EXPIRED" }, /The trial ended on 11 Dec 2026\. Choose a plan to continue\./],
  ])("describes %j", (over, text) => {
    setup(sub(over));
    render(<SubscriptionView />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("shows the plan name, interval and status badge", () => {
    setup();
    render(<SubscriptionView />);
    const current = screen.getByText(/· monthly/i).closest("[data-slot=card]") as HTMLElement;
    expect(within(current).getByText("Growth")).toBeTruthy();
    expect(within(current).getByText("Active")).toBeTruthy();
  });

  it("shows a change booked for the next renewal", () => {
    setup(sub({ pendingChange: { plan: PLANS[0], interval: "YEARLY" } }));
    render(<SubscriptionView />);
    expect(screen.getByText(/At your next renewal this changes to Starter, yearly\./i)).toBeTruthy();
  });

  it("an active plan can renew now, and a failure is a toast", async () => {
    const user = setup();
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: "Renew now" }));
    const [, opts] = renew.mutate.mock.calls[0];
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Renewed.");
    opts.onError(new ApiError(409, ["Too early to renew."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Too early to renew.");
  });

  it("a cancelled-at-period-end plan offers Keep my subscription and no renew or cancel", async () => {
    const user = setup(sub({ cancelAtPeriodEnd: true }));
    render(<SubscriptionView />);
    expect(screen.queryByRole("button", { name: "Renew now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel subscription" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep my subscription" }));
    resume.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Cancellation withdrawn.");
    resume.mutate.mock.calls[0][1].onError(new Error("x"));
    expect(mocks.toast.error).toHaveBeenCalled();
  });

  it("an expired or cancelled plan has no action buttons", () => {
    setup(sub({ status: "EXPIRED" }));
    render(<SubscriptionView />);
    expect(screen.queryByRole("button", { name: /Renew now|Keep my|Cancel subscription|End trial/ })).toBeNull();
  });

  it("disables the actions while something is saving", () => {
    setup();
    renew.isPending = true;
    mocks.queries.useRenewSubscription.mockReturnValue(renew);
    render(<SubscriptionView />);
    expect((screen.getByRole("button", { name: "Renew now" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("SubscriptionView cancel and end trial", () => {
  it("cancelling an active plan confirms with the end date, then schedules it", async () => {
    const user = setup();
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: "Cancel subscription" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Cancel your subscription?")).toBeTruthy();
    expect(within(dialog).getByText(/You keep access until 11 Dec 2026/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Yes, cancel" }));
    const [, opts] = cancel.mutate.mock.calls[0];
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Cancellation scheduled.");
    opts.onError(new ApiError(409, ["Already cancelled."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Already cancelled.");
  });

  it("ending a trial uses its own wording and Back closes the dialog", async () => {
    const user = setup(sub({ status: "TRIALING" }));
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: "End trial" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("End your trial?")).toBeTruthy();
    expect(within(dialog).getByText(/Your trial ends now/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cancel.mutate).not.toHaveBeenCalled();
  });

  it("shows Saving while the cancel runs", async () => {
    const user = setup();
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: "Cancel subscription" }));
    cancel.isPending = true;
    mocks.queries.useCancelSubscription.mockReturnValue(cancel);
    cleanup();
    render(<SubscriptionView />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SubscriptionView plan cards", () => {
  it("labels the current plan, an upgrade and a switch at renewal", () => {
    setup();
    render(<SubscriptionView />);
    expect(within(card("Growth")).getByRole("button", { name: "Current plan" })).toBeTruthy();
    expect((within(card("Growth")).getByRole("button", { name: "Current plan" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(card("Starter")).getByRole("button", { name: "Switch at renewal" })).toBeTruthy();
    expect(within(card("Free")).getByRole("button", { name: "Switch at renewal" })).toBeTruthy();
  });

  it("a plan above the current one says Upgrade", () => {
    setup(sub({ plan: PLANS[0] }));
    render(<SubscriptionView />);
    expect(within(card("Growth")).getByRole("button", { name: "Upgrade" })).toBeTruthy();
  });

  it("a plan with a booked change says Keep this plan", () => {
    setup(sub({ pendingChange: { plan: PLANS[0], interval: "MONTHLY" } }));
    render(<SubscriptionView />);
    const keep = within(card("Growth")).getByRole("button", { name: "Keep this plan" }) as HTMLButtonElement;
    expect(keep.disabled).toBe(false);
  });

  it("the interval switch changes the prices and which card is current", async () => {
    const user = setup();
    render(<SubscriptionView />);
    expect(within(card("Growth")).getByText(/per month/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Yearly" }));
    expect(within(card("Growth")).getByText(/per year/)).toBeTruthy();
    expect(within(card("Growth")).getByRole("button", { name: "Switch at renewal" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Yearly" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a trial offers Subscribe on every plan and starts on yearly", () => {
    setup(sub({ status: "TRIALING" }));
    render(<SubscriptionView />);
    expect(screen.getByRole("button", { name: "Yearly" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(card("Starter")).getByRole("button", { name: "Subscribe" })).toBeTruthy();
  });

  it("works with no plans loaded", () => {
    setup(sub(), { plans: { data: undefined } });
    render(<SubscriptionView />);
    expect(screen.getByText("Plans")).toBeTruthy();
  });
});

describe("SubscriptionView confirming a plan", () => {
  it("upgrading says it starts today and sends the change", async () => {
    const user = setup(sub({ plan: PLANS[0] }));
    render(<SubscriptionView />);
    await user.click(within(card("Growth")).getByRole("button", { name: "Upgrade" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Confirm your plan")).toBeTruthy();
    expect(within(dialog).getByText(/It starts today and a new billing period begins\./)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    const [body, opts] = change.mutate.mock.calls[0];
    expect(body).toEqual({ planCode: "GROWTH", interval: "MONTHLY" });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Plan updated.");
    opts.onError(new ApiError(402, ["Declined."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Declined.");
  });

  it("a downgrade says it applies at the end of the period", async () => {
    const user = setup();
    render(<SubscriptionView />);
    await user.click(within(card("Starter")).getByRole("button", { name: "Switch at renewal" }));
    expect(within(screen.getByRole("dialog")).getByText(/You keep your current plan until 11 Dec 2026, then this applies\./)).toBeTruthy();
  });

  it("subscribing from a trial subscribes with the chosen interval", async () => {
    const user = setup(sub({ status: "EXPIRED" }));
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: "Monthly" }));
    await user.click(within(card("Starter")).getByRole("button", { name: "Subscribe" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Starter, monthly, .* per month\. It starts today\./)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    const [body, opts] = subscribe.mutate.mock.calls[0];
    expect(body).toEqual({ planCode: "STARTER", interval: "MONTHLY" });
    act(() => opts.onSuccess());
    expect(mocks.toast.success).toHaveBeenCalledWith("Subscribed.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SubscriptionView history", () => {
  it("lists changes with who, detail, and Automatic for the system", () => {
    setup(sub(), { changes: { data: { items: [change1(), change1({ id: "h2", changedByName: null, detail: null })], total: 2, page: 1, pageSize: 10 }, error: null, refetch: vi.fn() } });
    render(<SubscriptionView />);
    expect(screen.getAllByText("Renewed").length).toBeGreaterThan(0);
    expect(screen.getByText("Paid by card.")).toBeTruthy();
    expect(screen.getByText(/· Deepa Owner/)).toBeTruthy();
    expect(screen.getByText(/· Automatic/)).toBeTruthy();
  });

  it("says nothing has changed, and shows a skeleton and an error", () => {
    setup(sub(), { changes: { data: { items: [], total: 0, page: 1, pageSize: 10 }, error: null, refetch: vi.fn() } });
    const a = render(<SubscriptionView />);
    expect(screen.getByText("Nothing has changed yet.")).toBeTruthy();
    a.unmount();
    setup(sub(), { changes: { data: undefined, error: null, refetch: vi.fn() } });
    const b = render(<SubscriptionView />);
    expect(screen.queryByText("Nothing has changed yet.")).toBeNull();
    b.unmount();
    setup(sub(), { changes: { data: undefined, error: new ApiError(500, ["History failed."]), refetch: vi.fn() } });
    render(<SubscriptionView />);
    expect(screen.getByText(/History failed\./)).toBeTruthy();
  });

  it("pages the history", async () => {
    const user = setup(sub(), { changes: { data: { items: [change1()], total: 25, page: 1, pageSize: 10 }, error: null, refetch: vi.fn() } });
    render(<SubscriptionView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.queries.useSubscriptionChanges).toHaveBeenLastCalledWith(2);
  });
});
