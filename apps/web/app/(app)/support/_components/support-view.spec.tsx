// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SupportView } from "./support-view";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  page: 1,
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: mocks.page, get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

const request = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  code: 7,
  subject: "Change our plan to yearly",
  description: "We want the yearly plan.",
  category: "BILLING",
  status: "OPEN",
  createdAt: "2026-11-10T10:00:00.000Z",
  agency: { id: "a1", name: "Deepa Staffing" },
  raisedBy: { id: "u1", name: "Deepa Owner" },
  assigned: false,
  assignedTo: null,
  canAct: true,
  resolutionNote: null,
  evidence: [],
  steps: [{ id: "s1", fromStatus: null, toStatus: "OPEN", at: "2026-11-10T10:00:00.000Z", byAgency: true, by: { id: "u1", name: "Deepa Owner" }, note: null, assignmentChanged: false, assignedTo: null }],
  ...over,
});
const page = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 20 });

type Routes = { agency?: unknown; platform?: unknown; access?: unknown; operators?: unknown };
function route(routes: Routes) {
  mocks.api.GET.mockImplementation((path: string) => {
    if (path === "/support-requests/access") return Promise.resolve((routes.access ?? ok({ platform: false })) as never);
    if (path === "/support-requests") return Promise.resolve((routes.agency ?? page([])) as never);
    if (path === "/platform/support-requests") return Promise.resolve((routes.platform ?? page([])) as never);
    if (path === "/platform/support-requests/operators") return Promise.resolve((routes.operators ?? ok([{ id: "op1", name: "Deepa Operator" }])) as never);
    return Promise.resolve(ok(new Blob(["x"])));
  });
}

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SupportView />
    </QueryClientProvider>,
  );
}

async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.page = 1;
  mocks.role = "BOSS";
  route({});
});
afterEach(cleanup);

describe("access", () => {
  it("shows No access to a Recruiter and to a Team Lead", () => {
    mocks.role = "RECRUITER";
    renderView();
    expect(screen.getByText("No access")).toBeTruthy();
    cleanup();
    mocks.role = "TL";
    renderView();
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalledWith("/support-requests", expect.anything());
  });

  it("offers the platform inbox only when the API says the person is a platform operator", async () => {
    renderView();
    await screen.findByText("No requests yet");
    expect(screen.queryByRole("link", { name: /Platform inbox/ })).toBeNull();
    cleanup();
    route({ access: ok({ platform: true }) });
    renderView();
    expect(await screen.findByRole("link", { name: /Platform inbox/ })).toBeTruthy();
  });
});

describe("our requests", () => {
  it("lists the agency's requests with code, category, status and date", async () => {
    route({ agency: page([request(), request({ id: "r2", code: 8, subject: "Cannot sign in", category: "TECHNICAL", status: "RESOLVED" })]) });
    renderView();
    expect(await screen.findByText("Change our plan to yearly")).toBeTruthy();
    expect(screen.getByText("Cannot sign in")).toBeTruthy();
    expect(screen.getByText("Billing and plan")).toBeTruthy();
    expect(screen.getByText("Something is broken")).toBeTruthy();
    expect(screen.queryByText("Agency")).toBeNull();
  });

  it("shows an empty state with the call to action, and an error with the API's sentence", async () => {
    renderView();
    expect(await screen.findByText("Use New request when you need the platform's help.")).toBeTruthy();
    cleanup();
    route({ agency: fail(500, "Support is unavailable.") });
    renderView();
    expect(await screen.findByText("Support is unavailable.")).toBeTruthy();
  });

  it("shows the no-access note for a 403 on the list", async () => {
    route({ agency: fail(403, "Not allowed.") });
    renderView();
    expect(await screen.findByText(/No access/i)).toBeTruthy();
  });

  it("reads filters from the URL, sends them to the API and says when they match nothing", async () => {
    mocks.q = new URLSearchParams("q=plan&status=OPEN&category=BILLING&page=1");
    renderView();
    expect(await screen.findByText("No requests match these filters")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/support-requests", { params: { query: { q: "plan", status: "OPEN", category: "BILLING", page: 1, pageSize: 20 } } });
  });

  it("ignores filter values that are not real statuses or categories", async () => {
    mocks.q = new URLSearchParams("status=NOPE&category=NOPE");
    renderView();
    await screen.findByText("No requests yet");
    expect(mocks.api.GET).toHaveBeenCalledWith("/support-requests", { params: { query: { q: undefined, status: undefined, category: undefined, page: 1, pageSize: 20 } } });
  });

  it("puts a chosen status, category and search into the URL and resets the page", async () => {
    renderView();
    const user = userEvent.setup();
    await choose(user, await screen.findByRole("combobox", { name: "Filter by status" }), "In progress");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "IN_PROGRESS", page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by category" }), "Billing and plan");
    expect(mocks.setParams).toHaveBeenCalledWith({ category: "BILLING", page: null });
    await user.type(screen.getByLabelText("Search requests"), "plan{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "plan", page: null });
  });

  it("clears a filter back to all", async () => {
    mocks.q = new URLSearchParams("status=OPEN&category=BILLING");
    renderView();
    const user = userEvent.setup();
    await choose(user, await screen.findByRole("combobox", { name: "Filter by status" }), "All statuses");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by category" }), "All categories");
    expect(mocks.setParams).toHaveBeenCalledWith({ category: null, page: null });
  });

  it("pages through a long list through the URL", async () => {
    route({ agency: page([request()], 45) });
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("raise a request", () => {
  it("sends the category, trimmed subject and description, toasts and opens the new request", async () => {
    mocks.api.POST.mockResolvedValue(ok(request({ id: "r9", subject: "Need help" })));
    route({ agency: page([request({ id: "r9", subject: "Need help" })]) });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New request" }));
    const form = await screen.findByRole("form", { name: "New support request" });
    await choose(user, within(form).getByRole("combobox"), "Something is broken");
    await user.type(within(form).getByLabelText(/^Subject/), "  Need help  ");
    await user.type(within(form).getByLabelText(/^What do you need/), "  The page is blank.  ");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/support-requests", { body: { category: "TECHNICAL", subject: "Need help", description: "The page is blank." } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Request sent."));
    expect((await screen.findAllByText("Raised")).length).toBeGreaterThan(0);
  });

  it("shows the API's sentence by the form for a 402 plan limit and keeps the sheet open", async () => {
    mocks.api.POST.mockResolvedValue(fail(402, "Your plan does not include support requests."));
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New request" }));
    const form = await screen.findByRole("form", { name: "New support request" });
    await user.type(within(form).getByLabelText(/^Subject/), "Help");
    await user.type(within(form).getByLabelText(/^What do you need/), "Please");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Your plan does not include support requests.")).toBeTruthy();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("cancels without sending", async () => {
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New request" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("form", { name: "New support request" })).toBeNull());
  });
});

describe("an agency's request sheet", () => {
  async function openRequest(over: Record<string, unknown> = {}) {
    route({ agency: page([request(over)]) });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open request SUP-0007" }));
    return user;
  }

  it("reads the request, its history and that the platform team has it, never who", async () => {
    await openRequest({ assigned: true, status: "IN_PROGRESS", resolutionNote: "Switched to yearly.", assignedTo: { id: "op1", name: "Deepa Operator" } });
    expect(await screen.findByText("The platform team has it.")).toBeTruthy();
    expect(screen.queryByText(/Deepa Operator/)).toBeNull();
    expect(screen.getByText("We want the yearly plan.")).toBeTruthy();
    expect(screen.getByText("Switched to yearly.")).toBeTruthy();
    expect(screen.getByText("Nothing attached yet.")).toBeTruthy();
    const history = screen.getByRole("list", { name: "Request history" });
    expect(within(history).getByText("Raised")).toBeTruthy();
  });

  it("withdraws with an optional note and toasts", async () => {
    mocks.api.POST.mockResolvedValue(ok(request({ status: "CLOSED" })));
    const user = await openRequest();
    await user.click(await screen.findByRole("button", { name: "Withdraw request" }));
    await user.type(screen.getByLabelText("Note"), "No longer needed");
    await user.click(within(screen.getByRole("form", { name: "Withdraw request" })).getByRole("button", { name: "Withdraw request" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/support-requests/{id}/withdraw", { params: { path: { id: "r1" } }, body: { note: "No longer needed" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Request withdrawn."));
  });

  it("sends a null note when withdrawing with none, and can cancel the form", async () => {
    mocks.api.POST.mockResolvedValue(ok(request()));
    const user = await openRequest();
    await user.click(await screen.findByRole("button", { name: "Withdraw request" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Withdraw request" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    await user.click(within(screen.getByRole("form", { name: "Withdraw request" })).getByRole("button", { name: "Withdraw request" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/support-requests/{id}/withdraw", { params: { path: { id: "r1" } }, body: { note: null } }));
  });

  it("shows the API's 409 when the request already ended", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "This request has already ended."));
    const user = await openRequest();
    await user.click(await screen.findByRole("button", { name: "Withdraw request" }));
    await user.click(within(screen.getByRole("form", { name: "Withdraw request" })).getByRole("button", { name: "Withdraw request" }));
    expect(await screen.findByText("This request has already ended.")).toBeTruthy();
  });

  it("offers no withdraw when the API says the person cannot act", async () => {
    await openRequest({ canAct: false });
    await screen.findByText("We want the yearly plan.");
    expect(screen.queryByRole("button", { name: "Withdraw request" })).toBeNull();
  });

  it("uploads an attachment and toasts, and refuses a wrong type without calling the API", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    const user = await openRequest();
    const input = (await screen.findByLabelText("Attach a file")) as HTMLInputElement;
    const lax = userEvent.setup({ applyAccept: false });
    await lax.upload(input, new File(["x"], "notes.txt", { type: "text/plain" }));
    expect((screen.getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.upload(input, new File(["%PDF"], "proof.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/support-requests/{id}/evidence", expect.objectContaining({ params: { path: { id: "r1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("File added."));
  });

  it("refuses a file over the size limit", async () => {
    const user = await openRequest();
    const input = (await screen.findByLabelText("Attach a file")) as HTMLInputElement;
    const big = new File([new Uint8Array(3 * 1024 * 1024)], "big.pdf", { type: "application/pdf" });
    await user.upload(input, big);
    expect(screen.getByText("The document must be 2 MB or smaller.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("downloads an attachment and toasts the API's sentence when it fails", async () => {
    const files = [{ id: "e1", fileName: "proof.pdf", sizeBytes: 2048, uploadedAt: "2026-11-10T10:00:00.000Z", byAgency: true }];
    const user = await openRequest({ evidence: files });
    await user.click(await screen.findByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "proof.pdf"));
    expect(mocks.api.GET).toHaveBeenCalledWith("/support-requests/{id}/evidence/{evidenceId}", { params: { path: { id: "r1", evidenceId: "e1" } }, parseAs: "blob" });
    mocks.api.GET.mockResolvedValueOnce(fail(404, "File not found."));
    await user.click(screen.getByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("File not found."));
  });

  it("does not offer an upload once the request ended", async () => {
    await openRequest({ status: "RESOLVED", canAct: false });
    await screen.findByText("We want the yearly plan.");
    expect(screen.queryByLabelText("Attach a file")).toBeNull();
  });
});

describe("the platform inbox", () => {
  beforeEach(() => {
    mocks.q = new URLSearchParams("view=platform");
  });

  it("lists every agency's requests with an Agency column, and the Assigned to me filter", async () => {
    route({ access: ok({ platform: true }), platform: page([request()]) });
    renderView();
    expect(await screen.findByText("Requests from every agency: take them, give them to someone and record how they ended.")).toBeTruthy();
    expect((await screen.findAllByText("Deepa Staffing")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "New request" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Assigned to me" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ mine: "1", page: null });
  });

  it("asks the platform list for only mine when the filter is on, and says so when empty", async () => {
    mocks.q = new URLSearchParams("view=platform&mine=1");
    route({ access: ok({ platform: true }) });
    renderView();
    expect(await screen.findByText("No requests match these filters")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/platform/support-requests", { params: { query: expect.objectContaining({ mine: true }) } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Assigned to me" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ mine: null, page: null });
  });

  it("shows the empty inbox hint", async () => {
    route({ access: ok({ platform: true }) });
    renderView();
    expect(await screen.findByText("When an agency asks for help, it shows up here.")).toBeTruthy();
  });

  it("ignores ?view=platform for someone who is not an operator", async () => {
    renderView();
    await screen.findByText("No requests yet");
    expect(mocks.api.GET).not.toHaveBeenCalledWith("/platform/support-requests", expect.anything());
  });

  async function openPlatform(over: Record<string, unknown> = {}) {
    route({ access: ok({ platform: true }), platform: page([request(over)]) });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open request SUP-0007" }));
    return user;
  }

  it("takes an open request without a note", async () => {
    mocks.api.POST.mockResolvedValue(ok(request({ status: "IN_PROGRESS" })));
    const user = await openPlatform();
    expect(await screen.findByText("Nobody has it yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Take it" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/platform/support-requests/{id}/start", { params: { path: { id: "r1" } }, body: { note: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Request taken."));
  });

  it("shows the API's sentence when taking a request fails, and hides Take it once in progress", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "Someone already has this."));
    const user = await openPlatform();
    await user.click(await screen.findByRole("button", { name: "Take it" }));
    expect(await screen.findByText("Someone already has this.")).toBeTruthy();
    cleanup();
    await openPlatform({ status: "IN_PROGRESS", assignedTo: { id: "op1", name: "Deepa Operator" } });
    expect(await screen.findByText("With Deepa Operator")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
  });

  it("assigns to an operator with a note, and can hand it back to nobody", async () => {
    mocks.api.POST.mockResolvedValue(ok(request()));
    const user = await openPlatform();
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    const form = screen.getByRole("form", { name: "Assign request" });
    await choose(user, within(form).getByRole("combobox"), "Deepa Operator");
    await user.type(within(form).getByLabelText("Note"), "Yours please");
    await user.click(within(form).getByRole("button", { name: "Save assignment" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/platform/support-requests/{id}/assign", { params: { path: { id: "r1" } }, body: { assigneeId: "op1", note: "Yours please" } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Assignment saved."));
  });

  it("assigns to nobody by default and can cancel the form", async () => {
    mocks.api.POST.mockResolvedValue(ok(request()));
    const user = await openPlatform({ assignedTo: { id: "op1", name: "Deepa Operator" }, status: "IN_PROGRESS" });
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    await user.click(within(screen.getByRole("form", { name: "Assign request" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Assign request" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Assign" }));
    const form = screen.getByRole("form", { name: "Assign request" });
    await choose(user, within(form).getByRole("combobox"), "Nobody");
    await user.click(within(form).getByRole("button", { name: "Save assignment" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/platform/support-requests/{id}/assign", { params: { path: { id: "r1" } }, body: { assigneeId: null, note: null } }),
    );
  });

  it("resolves with a required note and toasts, then closes with a decline", async () => {
    mocks.api.POST.mockResolvedValue(ok(request({ status: "RESOLVED" })));
    const user = await openPlatform();
    await user.click(await screen.findByRole("button", { name: "Resolve or close" }));
    const form = screen.getByRole("form", { name: "Resolve request" });
    await user.type(within(form).getByLabelText(/^Note to the agency/), "Done, switched.");
    await user.click(within(form).getByRole("button", { name: "Record outcome" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/platform/support-requests/{id}/resolve", { params: { path: { id: "r1" } }, body: { outcome: "RESOLVED", note: "Done, switched." } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Request resolved."));
    await user.click(await screen.findByRole("button", { name: "Resolve or close" }));
    const second = screen.getByRole("form", { name: "Resolve request" });
    await choose(user, within(second).getByRole("combobox"), "Closed");
    await user.type(within(second).getByLabelText(/^Note to the agency/), "Not offered.");
    await user.click(within(second).getByRole("button", { name: "Record outcome" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Request closed."));
  });

  it("shows the API's sentence when resolving fails, and cancel returns to the actions", async () => {
    mocks.api.POST.mockResolvedValue(fail(400, "A note is required."));
    const user = await openPlatform();
    await user.click(await screen.findByRole("button", { name: "Resolve or close" }));
    const form = screen.getByRole("form", { name: "Resolve request" });
    await user.type(within(form).getByLabelText(/^Note to the agency/), "x");
    await user.click(within(form).getByRole("button", { name: "Record outcome" }));
    expect(await screen.findByText("A note is required.")).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Resolve or close" })).toBeTruthy();
  });

  it("shows who did each step, including assignment changes, only on the platform desk", async () => {
    const steps = [
      { id: "s1", fromStatus: null, toStatus: "OPEN", at: "2026-11-10T10:00:00.000Z", byAgency: true, by: null, note: null, assignmentChanged: false, assignedTo: null },
      { id: "s2", fromStatus: "OPEN", toStatus: "OPEN", at: "2026-11-10T11:00:00.000Z", byAgency: false, by: null, note: "Looking", assignmentChanged: true, assignedTo: { id: "op1", name: "Deepa Operator" } },
      { id: "s3", fromStatus: "OPEN", toStatus: "OPEN", at: "2026-11-10T12:00:00.000Z", byAgency: false, by: { id: "op2", name: "Deepa Lead" }, note: null, assignmentChanged: true, assignedTo: null },
      { id: "s4", fromStatus: "OPEN", toStatus: "IN_PROGRESS", at: "2026-11-10T13:00:00.000Z", byAgency: false, by: { id: "op2", name: "Deepa Lead" }, note: null, assignmentChanged: false, assignedTo: null },
    ];
    await openPlatform({ steps });
    const history = await screen.findByRole("list", { name: "Request history" });
    expect(within(history).getByText("Given to Deepa Operator")).toBeTruthy();
    expect(within(history).getByText("Taken back")).toBeTruthy();
    expect(within(history).getByText("Looking")).toBeTruthy();
    expect(within(history).getAllByText("Assignment changed")).toHaveLength(2);
    expect(within(history).getByText(/Agency ·/)).toBeTruthy();
    expect(within(history).getByText(/Platform team ·/)).toBeTruthy();
    expect(within(history).getByText("In progress")).toBeTruthy();
  });

  it("downloads and uploads through the platform routes", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    const files = [{ id: "e1", fileName: "proof.pdf", sizeBytes: 2048, uploadedAt: "2026-11-10T10:00:00.000Z", byAgency: true }];
    const user = await openPlatform({ evidence: files });
    await user.click(await screen.findByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/platform/support-requests/{id}/evidence/{evidenceId}", { params: { path: { id: "r1", evidenceId: "e1" } }, parseAs: "blob" }));
    await user.upload(screen.getByLabelText("Attach a file"), new File(["%PDF"], "reply.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/platform/support-requests/{id}/evidence", expect.objectContaining({ params: { path: { id: "r1" } } })));
  });
});
