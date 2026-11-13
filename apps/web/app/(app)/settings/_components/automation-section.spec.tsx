// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AutomationApprovalsSection } from "./automation-approvals-section";
import { AutomationSection } from "./automation-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  user: { id: "me", role: "BOSS" },
  q: {
    useAutomationRules: vi.fn(),
    useAutomationRuns: vi.fn(),
    useAutomationApprovals: vi.fn(),
    useCreateAutomationRule: vi.fn(),
    useUpdateAutomationRule: vi.fn(),
    useSetAutomationRuleActive: vi.fn(),
    useArchiveAutomationRule: vi.fn(),
    useDecideApproval: vi.fn(),
  },
  useEmployees: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./automation-queries", () => mocks.q);
vi.mock("@/app/(app)/employees/_components/queries", () => ({ useEmployees: mocks.useEmployees }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => `Stage ${s}` }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let setActive: Mutation;
let archive: Mutation;
let decide: Mutation;

const action = (over: Record<string, unknown> = {}) => ({ type: "NOTIFY", userId: "u1", userName: "Deepa Manager", text: "Check this", dueInDays: null, ...over });
const rule = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  name: "Nudge on selection",
  event: "submission.stage_changed",
  active: true,
  conditions: [{ field: "stage", op: "IN", values: ["SELECTED", "JOINED"] }],
  actions: [action()],
  lastRunAt: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const person = { id: "u1", name: "Deepa Manager", role: "MANAGER" };

function wire(rules: unknown = page([rule()]), runs: unknown = page([]), approvals: unknown = page([])) {
  create = mut();
  update = mut();
  setActive = mut();
  archive = mut();
  decide = mut();
  mocks.q.useAutomationRules.mockReturnValue(rules);
  mocks.q.useAutomationRuns.mockReturnValue(runs);
  mocks.q.useAutomationApprovals.mockReturnValue(approvals);
  mocks.q.useCreateAutomationRule.mockReturnValue(create);
  mocks.q.useUpdateAutomationRule.mockReturnValue(update);
  mocks.q.useSetAutomationRuleActive.mockReturnValue(setActive);
  mocks.q.useArchiveAutomationRule.mockReturnValue(archive);
  mocks.q.useDecideApproval.mockReturnValue(decide);
  mocks.useEmployees.mockReturnValue({ data: { items: [person] }, error: null, isPending: false });
}
function setup(rules?: unknown, runs?: unknown) {
  wire(rules, runs);
  render(<AutomationSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.user = { id: "me", role: "BOSS" };
});
afterEach(cleanup);

describe("rule list", () => {
  it("words the event, the stage condition (with the agency's stage names) and each action", () => {
    setup(page([rule({ actions: [action(), action({ type: "CREATE_TASK", text: "Call them", dueInDays: 1 }), action({ type: "CREATE_TASK", text: "Follow up", dueInDays: 3 }), action({ type: "REQUEST_APPROVAL", text: "OK to proceed?" })] })]));
    expect(screen.getByText("A submission moves to another stage")).toBeTruthy();
    expect(screen.getByText(/New stage is one of Stage SELECTED, Stage JOINED/)).toBeTruthy();
    expect(screen.getByText("Notify a person, Deepa Manager: Check this")).toBeTruthy();
    expect(screen.getByText("Create a task, Deepa Manager: Call them (due in 1 day)")).toBeTruthy();
    expect(screen.getByText("Create a task, Deepa Manager: Follow up (due in 3 days)")).toBeTruthy();
    expect(screen.getByText("Has not run yet")).toBeTruthy();
  });

  it("shows when a rule last ran in India time and labels a paused rule", () => {
    setup(page([rule({ active: false, lastRunAt: "2026-11-01T19:00:00.000Z", conditions: [] })]));
    expect(screen.getByText(/Last ran 2 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume Nudge on selection" })).toBeTruthy();
  });

  it("disables Add at the maximum and shows empty, loading and error states", async () => {
    setup(page([rule()], { total: 50 }));
    const add = screen.getByRole("button", { name: /Add rule/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("At most 50 rules");
    cleanup();
    setup(page([], { total: 0 }));
    expect(screen.getByText("No rules")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Rules failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the rules", async () => {
    const user = setup(page([rule()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.q.useAutomationRules).toHaveBeenLastCalledWith(2, expect.any(Number));
  });

  it("pauses an active rule and resumes a paused one, toasting each and the API's error", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Pause Nudge on selection" }));
    expect(setActive.mutate.mock.calls[0][0]).toEqual({ id: "r1", active: false });
    setActive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Nudge on selection paused.");
    setActive.mutate.mock.calls[0][1].onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
    cleanup();
    const again = setup(page([rule({ active: false })]));
    await again.click(screen.getByRole("button", { name: "Resume Nudge on selection" }));
    setActive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Nudge on selection resumed.");
  });

  it("confirms an archive, then archives, toasts, and surfaces a refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Nudge on selection" }));
    expect(screen.getByText(/Its run log stays/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("r1");
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Nudge on selection archived.");
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
  });
});

describe("rule dialog", () => {
  const pickPerson = async (user: ReturnType<typeof userEvent.setup>, which = 0) => {
    const lists = screen.getAllByRole("list").filter((l) => /matches$/.test(l.getAttribute("aria-label") ?? ""));
    await user.click(within(lists[which]).getByRole("button", { name: /Deepa Manager/ }));
  };

  it("names every missing field and sends nothing", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the rule.")).toBeTruthy();
    expect(screen.getByText("Choose a person.")).toBeTruthy();
    expect(screen.getByText("Enter the text.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates a rule with stage conditions for a stage-change event", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.type(screen.getByLabelText(/^Name/), "  Nudge  ");
    await user.selectOptions(screen.getByLabelText("Only when the new stage"), "NOT_IN");
    await user.click(screen.getByLabelText("Stage SELECTED"));
    await pickPerson(user);
    await user.type(screen.getByLabelText(/^Message/), "  Look at this  ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({
      name: "Nudge",
      event: "submission.stage_changed",
      conditions: [{ field: "stage", op: "NOT_IN", values: ["SELECTED"] }],
      actions: [{ type: "NOTIFY", userId: "u1", text: "Look at this" }],
    });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Rule saved.");
  });

  it("drops the stage filter for an event with nothing to filter on, and clears ticked stages when the event changes", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.type(screen.getByLabelText(/^Name/), "Welcome");
    await user.click(screen.getByLabelText("Stage SELECTED"));
    await user.selectOptions(screen.getByLabelText(/^When/), "candidate.created");
    expect(screen.getByText("This event runs the rule every time. It has nothing to filter on.")).toBeTruthy();
    expect(screen.queryByLabelText("Only when the new stage")).toBeNull();
    await pickPerson(user);
    await user.type(screen.getByLabelText(/^Message/), "Hi");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ event: "candidate.created", conditions: [] });
    await user.selectOptions(screen.getByLabelText(/^When/), "submission.stage_changed");
    expect((screen.getByLabelText("Stage SELECTED") as HTMLInputElement).checked).toBe(false);
  });

  it("sends no condition when no stage is ticked", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.type(screen.getByLabelText(/^Name/), "Any stage");
    await pickPerson(user);
    await user.type(screen.getByLabelText(/^Message/), "Hi");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0].conditions).toEqual([]);
  });

  it("adds a task action with a due date, up to three actions, and removes one", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.type(screen.getByLabelText(/^Name/), "Task rule");
    expect(screen.queryByRole("button", { name: /Remove action/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Add action/ }));
    await user.click(screen.getByRole("button", { name: /Add action/ }));
    expect(screen.queryByRole("button", { name: /Add action/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove action 3" }));
    expect(screen.getByRole("button", { name: /Add action/ })).toBeTruthy();
    await user.selectOptions(screen.getAllByLabelText("Do this")[1], "CREATE_TASK");
    await user.type(screen.getByLabelText("Due in days"), "2");
    await pickPerson(user, 0);
    await pickPerson(user, 1);
    await user.type(screen.getAllByLabelText(/^Message/)[0], "First");
    await user.type(screen.getByLabelText(/^Task title/), "Call them");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0].actions).toEqual([
      { type: "NOTIFY", userId: "u1", text: "First" },
      { type: "CREATE_TASK", userId: "u1", text: "Call them", dueInDays: 2 },
    ]);
  });

  it("edits a rule: prefilled, ticked stages kept, update sent by id", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Nudge on selection" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Nudge on selection");
    expect((screen.getByLabelText("Stage SELECTED") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Stage JOINED") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/^Message/) as HTMLInputElement).value).toBe("Check this");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0].id).toBe("r1");
    expect(call[0].body.conditions).toEqual([{ field: "stage", op: "IN", values: ["SELECTED", "JOINED"] }]);
  });

  it("prefills a task's due days and treats a null due as blank", async () => {
    const user = setup(page([rule({ actions: [action({ type: "CREATE_TASK", text: "Call", dueInDays: 4 })] })]));
    await user.click(screen.getByRole("button", { name: "Edit Nudge on selection" }));
    expect((screen.getByLabelText("Due in days") as HTMLInputElement).value).toBe("4");
    await user.clear(screen.getByLabelText("Due in days"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0].body.actions[0].dueInDays).toBeNull();
  });

  it("shows the API's sentence, a saving label, and Cancel closes without saving", async () => {
    const user = setup();
    update.error = new ApiError(400, ["Too many actions."]);
    update.isPending = true;
    await user.click(screen.getByRole("button", { name: "Edit Nudge on selection" }));
    expect(screen.getByText("Too many actions.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("searches the directory as the Owner types in the person box", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add rule/ }));
    await user.type(screen.getByRole("searchbox", { name: /Person to notify/ }), "dee");
    await vi.waitFor(() => expect(mocks.useEmployees).toHaveBeenCalledWith({ page: 1, pageSize: 5, q: "dee" }));
  });
});

describe("run log", () => {
  const run = (over: Record<string, unknown> = {}) => ({
    id: "n1",
    status: "SUCCEEDED",
    ruleName: "Nudge on selection",
    createdAt: "2026-11-01T19:00:00.000Z",
    event: "submission.stage_changed",
    subjectId: "abcdef12-3456",
    results: [{ ok: true, message: "Notified Deepa Manager." }, { ok: false, message: "Task not created." }],
    ...over,
  });

  it("prints each run with its status, event, short id and each action's result", async () => {
    const user = setup(page([rule()]), page([run(), run({ id: "n2", status: "BLOCKED" })]));
    await user.click(screen.getByRole("button", { name: /Run log/ }));
    expect(screen.getAllByText("Succeeded").length).toBeGreaterThan(1);
    expect(screen.getAllByText("Stopped").length).toBeGreaterThan(1);
    expect(screen.getAllByText("abcdef12").length).toBe(2);
    expect(screen.getAllByText("Notified Deepa Manager.")[0].className).toMatch(/muted/);
    expect(screen.getAllByText("Task not created.")[0].className).toMatch(/danger/);
  });

  it("filters by status, back to page 1", async () => {
    const user = setup(page([rule()]), page([run()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Run log/ }));
    await user.selectOptions(screen.getByLabelText("Show"), "FAILED");
    expect(mocks.q.useAutomationRuns).toHaveBeenLastCalledWith(1, expect.any(Number), "FAILED");
    await user.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(mocks.q.useAutomationRuns).toHaveBeenLastCalledWith(2, expect.any(Number), "FAILED");
  });

  it("shows empty, loading and error states", async () => {
    const user = setup(page([rule()]), page([], { total: 0 }));
    await user.click(screen.getByRole("button", { name: /Run log/ }));
    expect(screen.getByText("No runs")).toBeTruthy();
    cleanup();
    const loading = setup(page([rule()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    await loading.click(screen.getByRole("button", { name: /Run log/ }));
    cleanup();
    const refetch = vi.fn();
    const bad = setup(page([rule()]), { data: undefined, error: new ApiError(500, ["Runs failed."]), isPending: false, refetch });
    await bad.click(screen.getByRole("button", { name: /Run log/ }));
    await bad.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("AutomationApprovalsSection", () => {
  const approval = (over: Record<string, unknown> = {}) => ({
    id: "a1",
    title: "Offer for Deepa",
    status: "PENDING",
    ruleName: "Nudge on selection",
    approverId: "me",
    approverName: "Deepa Owner",
    createdAt: "2026-11-01T19:00:00.000Z",
    decidedAt: null,
    note: null,
    ...over,
  });
  function approvals(list: unknown) {
    wire(page([]), page([]), list);
    render(<AutomationApprovalsSection />);
    return userEvent.setup();
  }

  it("shows 'for you' and Approve and Reject only on a pending item addressed to the signed-in person", () => {
    approvals(page([approval(), approval({ id: "a2", approverId: "other", approverName: "Deepa Manager", title: "Other offer" })]));
    expect(screen.getAllByText(/ · for you · /).length).toBe(1);
    expect(screen.getByText(/for Deepa Manager/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve Offer for Deepa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve Other offer" })).toBeNull();
  });

  it("shows a decided item with its decision time and note, without buttons", () => {
    approvals(page([approval({ status: "APPROVED", decidedAt: "2026-11-02T19:00:00.000Z", note: "Go ahead" })]));
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText(/3 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Go ahead")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
  });

  it("approves with an optional note and toasts", async () => {
    const user = approvals(page([approval()]));
    await user.click(screen.getByRole("button", { name: "Approve Offer for Deepa" }));
    await user.type(screen.getByLabelText(/^Note/), "Fine");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Approve" }));
    const call = decide.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "a1", approve: true, note: "Fine" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Approved.");
  });

  it("rejects, toasting Rejected, and shows the API's sentence while saving", async () => {
    const user = approvals(page([approval()]));
    decide.error = new ApiError(409, ["Already decided."]);
    decide.isPending = true;
    await user.click(screen.getByRole("button", { name: "Reject Offer for Deepa" }));
    expect(screen.getByText("Already decided.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toasts Rejected after a rejection", async () => {
    const user = approvals(page([approval()]));
    await user.click(screen.getByRole("button", { name: "Reject Offer for Deepa" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reject" }));
    act(() => decide.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Rejected.");
  });

  it("shows empty, loading and error states and pages", async () => {
    approvals(page([], { total: 0 }));
    expect(screen.getByText("Nothing to approve")).toBeTruthy();
    cleanup();
    approvals({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const bad = approvals({ data: undefined, error: new ApiError(500, ["Approvals failed."]), isPending: false, refetch });
    await bad.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = approvals(page([approval()], { total: 25 }));
    await paged.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.q.useAutomationApprovals).toHaveBeenLastCalledWith(2, expect.any(Number), "");
  });
});
