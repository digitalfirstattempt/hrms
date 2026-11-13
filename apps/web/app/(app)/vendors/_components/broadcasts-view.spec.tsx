// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BroadcastFormSheet } from "./broadcast-form-sheet";
import { BroadcastsView } from "./broadcasts-view";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: Number(mocks.q.get("page") ?? 1), get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const broadcast = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  jobTitle: "Java developer",
  kind: "NEW_JOB",
  message: "Two openings.",
  recipientCount: 3,
  seenCount: 1,
  createdAt: "2026-11-10T10:00:00.000Z",
  sentByName: "Deepa Manager",
  ...over,
});
const page = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 20 });

type Routes = Record<string, unknown>;
function get(routes: Routes) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? page([])) as never));
}
function renderUi(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  get({});
});
afterEach(cleanup);

describe("BroadcastsView access and list", () => {
  it.each(["TL", "ACCOUNTS", "RECRUITER"])("shows No access to %s", (role) => {
    mocks.role = role;
    renderUi(<BroadcastsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalledWith("/vendor-broadcasts", expect.anything());
  });

  it("lists broadcasts with kind, delivery counts and sender", async () => {
    get({ "/vendor-broadcasts": page([broadcast(), broadcast({ id: "b2", jobTitle: "QA tester", kind: "JOB_CLOSED", recipientCount: 1, seenCount: 1 })]) });
    renderUi(<BroadcastsView />);
    expect(await screen.findByText("Java developer")).toBeTruthy();
    expect(screen.getByText("3 sent")).toBeTruthy();
    expect(screen.getAllByText("1 seen").length).toBe(2);
    expect(screen.getAllByText("New job").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Job closed").length).toBeGreaterThan(0);
  });

  it("shows empty, filtered-empty and error states", async () => {
    renderUi(<BroadcastsView />);
    expect(await screen.findByText("No broadcasts yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("q=zzz&kind=JOB_CLOSED");
    renderUi(<BroadcastsView />);
    expect(await screen.findByText("No broadcasts match these filters")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-broadcasts", { params: { query: { q: "zzz", kind: "JOB_CLOSED", page: 1, pageSize: 20 } } });
    cleanup();
    get({ "/vendor-broadcasts": fail(500, "Broadcasts are down.") });
    renderUi(<BroadcastsView />);
    expect(await screen.findByText("Broadcasts are down.")).toBeTruthy();
  });

  it("puts kind, search and page into the URL and ignores an unknown kind", async () => {
    mocks.q = new URLSearchParams("kind=NOPE");
    get({ "/vendor-broadcasts": page([broadcast()], 45) });
    renderUi(<BroadcastsView />);
    const user = userEvent.setup();
    await screen.findByText("Java developer");
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-broadcasts", { params: { query: { q: undefined, kind: undefined, page: 1, pageSize: 20 } } });
    await choose(user, screen.getByRole("combobox", { name: "Filter by kind" }), "Job updated");
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: "JOB_UPDATED", page: null });
    await user.type(screen.getByLabelText("Search broadcasts"), "java{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "java", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("a broadcast's recipients", () => {
  const recipients = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 20 });

  async function open(extra: Routes = {}, over: Record<string, unknown> = {}) {
    get({ "/vendor-broadcasts": page([broadcast(over)]), "/vendor-broadcasts/{id}/recipients": recipients([]), ...extra });
    renderUi(<BroadcastsView />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open broadcast about Java developer" }));
    return { user, sheet: await screen.findByRole("dialog") };
  }

  it("shows the message, counts and each vendor with Sent or Seen and the read time", async () => {
    const { sheet } = await open({
      "/vendor-broadcasts/{id}/recipients": recipients([
        { vendorId: "v1", vendorName: "Deepa Staffing", vendorCode: 4, delivery: "SEEN", seenAt: "2026-11-11T10:00:00.000Z" },
        { vendorId: "v2", vendorName: "Deepa Two", vendorCode: 5, delivery: "SENT", seenAt: null },
      ]),
    });
    expect(within(sheet).getByText("Two openings.")).toBeTruthy();
    expect(await within(sheet).findByText("Deepa Staffing")).toBeTruthy();
    expect(within(sheet).getByText("VEN-0004")).toBeTruthy();
    expect(within(sheet).getByText("Seen")).toBeTruthy();
    expect(within(sheet).getByText("Sent")).toBeTruthy();
  });

  it("says no message was added, and shows an empty and an error recipient list", async () => {
    const { sheet } = await open({}, { message: null });
    expect(within(sheet).getByText("No message was added.")).toBeTruthy();
    expect(await within(sheet).findByText("No vendors match.")).toBeTruthy();
    cleanup();
    const second = await open({ "/vendor-broadcasts/{id}/recipients": fail(500, "Recipients are down.") });
    expect(await within(second.sheet).findByText("Recipients are down.")).toBeTruthy();
  });

  it("filters by delivery and pages the recipients", async () => {
    const { user, sheet } = await open({
      "/vendor-broadcasts/{id}/recipients": recipients([{ vendorId: "v1", vendorName: "Deepa Staffing", vendorCode: 4, delivery: "SENT", seenAt: null }], 45),
    });
    await within(sheet).findByText("Deepa Staffing");
    await choose(user, within(sheet).getByRole("combobox", { name: "Filter by delivery" }), "Seen");
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-broadcasts/{id}/recipients", { params: { path: { id: "b1" }, query: { delivery: "SEEN", page: 1, pageSize: 20 } } }));
    await choose(user, within(sheet).getByRole("combobox", { name: "Filter by delivery" }), "All vendors");
    await user.click(within(sheet).getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-broadcasts/{id}/recipients", { params: { path: { id: "b1" }, query: { delivery: undefined, page: 2, pageSize: 20 } } }));
  });
});

describe("BroadcastFormSheet", () => {
  const job = (over: Record<string, unknown> = {}) => ({ id: "r1", code: 5, title: "Java developer", client: { name: "Deepa Textiles" }, ...over });
  const vendor = (over: Record<string, unknown> = {}) => ({ id: "v1", code: 4, name: "Deepa Staffing", ...over });

  function setup(props: Partial<React.ComponentProps<typeof BroadcastFormSheet>> = {}, routes: Routes = {}) {
    get({ "/requirements": page([job()]), "/vendors": page([vendor(), vendor({ id: "v2", code: 5, name: "Deepa Two" })]), ...routes });
    const onSent = vi.fn();
    const onOpenChange = vi.fn();
    renderUi(<BroadcastFormSheet open onOpenChange={onOpenChange} onSent={onSent} {...props} />);
    return { onSent, onOpenChange, user: userEvent.setup() };
  }

  it("asks for the job and a vendor before sending", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /^Send to 0 vendors/ }));
    expect(await screen.findByText("Choose the job.")).toBeTruthy();
    expect(screen.getByText("Choose at least one vendor.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("sends the chosen job, vendors and trimmed message and reports the count", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "b9", recipientCount: 2 }));
    const { user, onSent } = setup();
    await user.click(await screen.findByRole("button", { name: /Java developer/ }));
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Two/ }));
    expect(screen.getByText("(2 chosen)")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Message/), "  Start next week ");
    await user.click(screen.getByRole("button", { name: "Send to 2 vendors" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-broadcasts", { body: { requirementId: "r1", kind: "NEW_JOB", vendorIds: ["v1", "v2"], message: "Start next week" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Broadcast sent to 2 vendors."));
    expect(onSent).toHaveBeenCalledWith({ id: "b9", recipientCount: 2 });
  });

  it("says vendor in the singular, sends a null message and can untick a vendor", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "b9", recipientCount: 1 }));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /Java developer/ }));
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("button", { name: "Send to 1 vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-broadcasts", { body: { requirementId: "r1", kind: "NEW_JOB", vendorIds: ["v1"], message: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Broadcast sent to 1 vendor."));
  });

  it("clears a chosen job when the kind moves between open and closed jobs, and asks for closed ones", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /Java developer/ }));
    await choose(user, screen.getByRole("combobox"), "Job closed");
    expect((await screen.findAllByLabelText(/^Closed job/)).length).toBeGreaterThan(0);
    expect(mocks.api.GET).toHaveBeenCalledWith("/requirements", { params: { query: { q: undefined, status: "CLOSED", pageSize: 8 } } });
    await choose(user, screen.getByRole("combobox"), "Job updated");
    expect((await screen.findAllByLabelText(/^Open job/)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /^Send to 0 vendors/ }));
    expect(await screen.findByText("Choose the job.")).toBeTruthy();
  });

  it("keeps the job when the kind changes between two open kinds", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "b9", recipientCount: 1 }));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /Java developer/ }));
    await choose(user, screen.getByRole("combobox"), "Job updated");
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: "Send to 1 vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-broadcasts", { body: expect.objectContaining({ requirementId: "r1", kind: "JOB_UPDATED" }) }));
  });

  it("opens with the kind and job already chosen from a prefill", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "b9", recipientCount: 1 }));
    const { user } = setup({ prefill: { kind: "JOB_CLOSED", job: { id: "r7", title: "Old job", detail: "REQ-0007" } } });
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: "Send to 1 vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-broadcasts", { body: { requirementId: "r7", kind: "JOB_CLOSED", vendorIds: ["v1"], message: null } }));
  });

  it("shows the API's sentence when a vendor is not shared with the job", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "Deepa Two is not shared with this job."));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /Java developer/ }));
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("button", { name: "Send to 1 vendor" }));
    expect(await screen.findByText("Deepa Two is not shared with this job.")).toBeTruthy();
  });

  it("searches vendors on the server, resets the page, and shows the empty and error lists", async () => {
    const { user } = setup({}, { "/vendors": page([]) });
    expect(await screen.findByText("No active vendors match.")).toBeTruthy();
    await user.type(screen.getByLabelText("Search vendors"), "zz{Enter}");
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors", { params: { query: { q: "zz", status: "ACTIVE", page: 1, pageSize: 20 } } }));
    cleanup();
    setup({}, { "/vendors": fail(500, "x") });
    expect(await screen.findByText("Could not load vendors.")).toBeTruthy();
  });

  it("pages the vendor list, keeping ticked vendors across pages", async () => {
    const { user } = setup({}, { "/vendors": ok({ items: [vendor()], total: 45, page: 1, pageSize: 20 }) });
    await user.click(await screen.findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors", { params: { query: { q: undefined, status: "ACTIVE", page: 2, pageSize: 20 } } }));
    expect(screen.getByText("(1 chosen)")).toBeTruthy();
  });

  it("stops at 100 vendors and disables the unticked ones", async () => {
    const many = Array.from({ length: 101 }, (_, i) => vendor({ id: `v${i}`, code: i + 1, name: `Deepa Vendor ${i}` }));
    setup({}, { "/vendors": ok({ items: many, total: 101, page: 1, pageSize: 20 }) });
    await screen.findByRole("checkbox", { name: /Deepa Vendor 0VEN-/ });
    for (let i = 0; i < 100; i += 1) fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`Deepa Vendor ${i}VEN-`) }));
    expect(await screen.findByText("You can pick up to 100 vendors at once.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /Deepa Vendor 100VEN-/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Deepa Vendor 0VEN-/ }) as HTMLInputElement).disabled).toBe(false);
  }, 30_000);

  it("cancels", async () => {
    const { user, onOpenChange } = setup();
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("the New broadcast button on the page", () => {
  it("opens the form, and after sending opens the new broadcast's recipients", async () => {
    get({
      "/vendor-broadcasts": page([broadcast({ id: "b9", jobTitle: "Java developer" })]),
      "/requirements": page([{ id: "r1", code: 5, title: "Java developer", client: { name: "Deepa Textiles" } }]),
      "/vendors": page([{ id: "v1", code: 4, name: "Deepa Staffing" }]),
      "/vendor-broadcasts/{id}/recipients": ok({ items: [], total: 0, page: 1, pageSize: 20 }),
    });
    mocks.api.POST.mockResolvedValue(ok({ id: "b9", recipientCount: 1 }));
    renderUi(<BroadcastsView />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /New broadcast/ }));
    const form = await screen.findByRole("form", { name: "New broadcast" });
    await user.click(await within(form).findByRole("button", { name: /Java developer/ }));
    await user.click(await within(form).findByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(within(form).getByRole("button", { name: "Send to 1 vendor" }));
    expect(await screen.findByText("No vendors match.")).toBeTruthy();
  });
});
