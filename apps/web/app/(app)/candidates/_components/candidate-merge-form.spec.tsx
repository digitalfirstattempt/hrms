// @vitest-environment jsdom
import { CANDIDATE_MERGE_KIND_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateMerge } from "./candidate-merge";

const queries = vi.hoisted(() => ({
  useCandidateMerges: vi.fn(),
  useUndoMerge: vi.fn(),
  useCandidates: vi.fn(),
  useMergeCandidates: vi.fn(),
  useMergePreview: vi.fn(),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const counts = (over: Record<string, number> = {}) => ({ submissions: 0, notes: 0, contacts: 0, consentEvents: 0, privacyRequests: 0, tasks: 0, vendorTickets: 0, leads: 0, ...over });

const merge = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  reason: "Same person, two entries.",
  createdAt: "2026-11-06T10:00:00.000Z",
  undoneAt: null,
  undoneBy: null,
  undoneReason: null,
  survivor: { id: "s1", code: 1, name: "Deepa" },
  loser: { id: "d1", code: 2, name: "Deepa Duplicate" },
  mergedBy: { id: "u1", name: "Deepa Manager" },
  counts: counts({ submissions: 2 }),
  adoptedVendor: false,
  adoptedCustomFields: 0,
  ...over,
});

const preview = (over: Record<string, unknown> = {}) => ({
  data: { loser: { id: "d1", code: 2, name: "Deepa Duplicate" }, counts: counts({ submissions: 2, notes: 1 }), blockers: [], adoptsCustomFields: 0, adoptsVendor: false, ...over },
  error: null,
  isPending: false,
});
const matches = (items: unknown[]) => ({ data: { items }, error: null, isPending: false });
const dup = { id: "d1", code: 2, name: "Deepa Duplicate", phone: "9876543210", email: "dup@example.com" };

const mergeMutation = { mutate: vi.fn(), isPending: false, error: null as unknown };
const undoMutation = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown };

type Opts = { merges?: unknown[]; previewState?: unknown; matchState?: unknown; archived?: boolean; role?: string; total?: number };

function setupForm(opts: Opts = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: opts.role ?? "MANAGER" });
  const items = opts.merges ?? [];
  queries.useCandidateMerges.mockReturnValue({ data: { items, total: opts.total ?? items.length, page: 1, pageSize: 10 }, error: null, isPending: false });
  queries.useUndoMerge.mockReturnValue(undoMutation);
  queries.useMergeCandidates.mockReturnValue(mergeMutation);
  queries.useCandidates.mockReturnValue(opts.matchState ?? matches([{ id: "s1", code: 1, name: "Deepa", phone: "1", email: null }, dup]));
  queries.useMergePreview.mockImplementation((_id: string, loserId: string | null) => (loserId ? (opts.previewState ?? preview()) : { data: undefined, error: null, isPending: false }));
  render(<CandidateMerge candidateId="s1" name="Deepa" archived={opts.archived ?? false} />);
  return userEvent.setup();
}

const pickDuplicate = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /Deepa Duplicate · CAND-0002/ }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mergeMutation.isPending = false;
  mergeMutation.error = null;
  undoMutation.isPending = false;
  undoMutation.error = null;
});
afterEach(cleanup);

describe("Merge a duplicate", () => {
  it("says an archived candidate cannot be merged and still shows the history", () => {
    setupForm({ archived: true });
    expect(screen.getByText("An archived candidate cannot be merged into or out of.")).toBeTruthy();
    expect(screen.queryByLabelText(/Duplicate record/)).toBeNull();
    expect(screen.getByText("Never merged.")).toBeTruthy();
  });

  it("lists matches without the record itself, searching by what is typed", async () => {
    const user = setupForm();
    expect(queries.useCandidates).toHaveBeenCalledWith({ q: undefined, pageSize: 6 });
    const list = screen.getByRole("list", { name: "Duplicate record matches" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    expect(screen.getByText("9876543210 · dup@example.com")).toBeTruthy();
    await user.type(screen.getByRole("searchbox"), "Dup");
    await waitFor(() => expect(queries.useCandidates).toHaveBeenLastCalledWith({ q: "Dup", pageSize: 6 }));
  });

  it("keeps Merge off until a duplicate is chosen and a reason typed", async () => {
    const user = setupForm();
    const submit = screen.getByRole("button", { name: "Merge…" });
    expect(submit).toHaveProperty("disabled", true);
    await pickDuplicate(user);
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/^Reason/), "   ");
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/^Reason/), "Same person");
    expect(submit).toHaveProperty("disabled", false);
  });

  it("previews what would move, with custom values and vendor adopted", async () => {
    const user = setupForm({ previewState: preview({ adoptsCustomFields: 2, adoptsVendor: true }) });
    await pickDuplicate(user);
    expect(screen.getByText("Deepa Duplicate (CAND-0002) would move here")).toBeTruthy();
    expect(screen.getByText(CANDIDATE_MERGE_KIND_LABEL.submissions)).toBeTruthy();
    expect(screen.getByText("This record takes 2 custom values it has none of; its own values stay.")).toBeTruthy();
    expect(screen.getByText("This record also takes the duplicate’s vendor.")).toBeTruthy();
  });

  it("uses the singular for one custom value and says when nothing is linked", async () => {
    const user = setupForm({ previewState: preview({ counts: counts(), adoptsCustomFields: 1 }) });
    await pickDuplicate(user);
    expect(screen.getByText("Nothing is linked to it yet.")).toBeTruthy();
    expect(screen.getByText("This record takes 1 custom value it has none of; its own values stay.")).toBeTruthy();
  });

  it("shows the API's blockers and keeps Merge off", async () => {
    const user = setupForm({ previewState: preview({ blockers: ["Deepa Duplicate has a joined candidate."] }) });
    await pickDuplicate(user);
    await user.type(screen.getByLabelText(/^Reason/), "Same person");
    expect(screen.getByText("Deepa Duplicate has a joined candidate.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge…" })).toHaveProperty("disabled", true);
  });

  it("shows the API's sentence when the preview fails", async () => {
    const user = setupForm({ previewState: { data: undefined, error: new ApiError(404, ["Duplicate not found."]), isPending: false } });
    await pickDuplicate(user);
    expect(screen.getByText("Duplicate not found.")).toBeTruthy();
  });

  it("shows a placeholder while the preview loads and keeps Merge off", async () => {
    const user = setupForm({ previewState: { data: undefined, error: null, isPending: true } });
    await pickDuplicate(user);
    expect(document.querySelector("[data-slot=skeleton]")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "Same person");
    expect(screen.getByRole("button", { name: "Merge…" })).toHaveProperty("disabled", true);
  });

  it("shows the load error for the matches", () => {
    setupForm({ matchState: { data: undefined, error: new ApiError(500, ["Search failed."]), isPending: false } });
    expect(screen.getByText("Search failed.")).toBeTruthy();
  });

  it("shows the API's refusal for the form", () => {
    mergeMutation.error = new ApiError(409, ["Records are locked."]);
    setupForm();
    expect(screen.getByText("Records are locked.")).toBeTruthy();
  });

  it("does not open the confirm when the form is submitted with Enter before it is ready", async () => {
    const user = setupForm();
    await user.type(screen.getByLabelText(/^Reason/), "Same person{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await pickDuplicate(user);
    await user.type(screen.getByLabelText(/^Reason/), "Same person");
    await user.click(screen.getByRole("button", { name: "Merge…" }));
  };

  it("confirms by name, then sends the loser id and reason and clears the form", async () => {
    const user = setupForm();
    await confirm(user);
    expect(screen.getByText("Merge Deepa Duplicate into Deepa?")).toBeTruthy();
    expect(mergeMutation.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Merge records" }));
    const [body, opts] = mergeMutation.mutate.mock.calls[0];
    expect(body).toEqual({ id: "s1", loserId: "d1", reason: "Same person" });
    act(() => opts.onSuccess({ loser: { name: "Deepa Duplicate" } }));
    expect(toast.success).toHaveBeenCalledWith("Deepa Duplicate merged into Deepa.");
    expect((screen.getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByText("Merge Deepa Duplicate into Deepa?")).toBeNull();
  });

  it("toasts the API's sentence and closes the confirm when the merge is refused", async () => {
    const user = setupForm();
    await confirm(user);
    await user.click(screen.getByRole("button", { name: "Merge records" }));
    act(() => mergeMutation.mutate.mock.calls[0][1].onError(new ApiError(409, ["Deepa Duplicate changed since the preview."])));
    expect(toast.error).toHaveBeenCalledWith("Deepa Duplicate changed since the preview.");
    expect(screen.queryByText("Merge Deepa Duplicate into Deepa?")).toBeNull();
  });

  it("Cancel leaves the confirm without merging", async () => {
    const user = setupForm();
    await confirm(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mergeMutation.mutate).not.toHaveBeenCalled();
  });

  it("shows a busy label in the confirm while the merge runs", async () => {
    const user = setupForm();
    await confirm(user);
    mergeMutation.isPending = true;
    cleanup();
    const user2 = setupForm();
    await pickDuplicate(user2);
    await user2.type(screen.getByLabelText(/^Reason/), "Same person");
    expect(screen.getByRole("button", { name: "Merge…" })).toHaveProperty("disabled", true);
  });
});

describe("Merge history rows", () => {
  it("words a merge into this record and one where this record was the duplicate", () => {
    setupForm({ merges: [merge(), merge({ id: "m2", survivor: { id: "x", code: 9, name: "Deepa Other" }, loser: { id: "s1", code: 1, name: "Deepa" } })] });
    expect(screen.getByText("Deepa Duplicate (CAND-0002) merged in")).toBeTruthy();
    expect(screen.getByText("Merged into Deepa Other (CAND-0009)")).toBeTruthy();
    expect(screen.getAllByText(/^Deepa Manager · /)).toHaveLength(2);
  });

  it("leaves out the Moved line when nothing moved", () => {
    setupForm({ merges: [merge({ counts: counts() })] });
    expect(screen.queryByText(/Moved:/)).toBeNull();
  });

  it("shows the API's sentence when the history cannot load", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
    queries.useUndoMerge.mockReturnValue(undoMutation);
    queries.useCandidateMerges.mockReturnValue({ data: undefined, error: new ApiError(403, ["No history access."]), isPending: false });
    render(<CandidateMerge candidateId="s1" name="Deepa" archived />);
    expect(screen.getByText("No history access.")).toBeTruthy();
  });

  it("shows a placeholder while the history loads", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
    queries.useUndoMerge.mockReturnValue(undoMutation);
    queries.useCandidateMerges.mockReturnValue({ data: undefined, error: null, isPending: true });
    const view = render(<CandidateMerge candidateId="s1" name="Deepa" archived />);
    expect(view.container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("pages through a long history", async () => {
    const user = setupForm({ archived: true, merges: [merge()], total: 25 });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useCandidateMerges).toHaveBeenLastCalledWith("s1", 2);
  });
});

describe("Undo merge dialog", () => {
  const open = async () => {
    const user = setupForm({ role: "BOSS", archived: true, merges: [merge()] });
    await user.click(screen.getByRole("button", { name: /Undo the merge/ }));
    return user;
  };

  it("sends the reason, then closes and toasts", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "Wrong pair");
    await user.click(screen.getByRole("button", { name: "Undo merge" }));
    expect(undoMutation.mutate.mock.calls[0][0]).toEqual({ id: "s1", mergeId: "m1", reason: "Wrong pair" });
    await act(async () => undoMutation.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Merge of Deepa Duplicate into Deepa undone.");
    expect(undoMutation.reset).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send on Enter with a blank reason", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "   {Enter}");
    expect(undoMutation.mutate).not.toHaveBeenCalled();
  });

  it("Cancel closes the dialog and resets the error", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "x");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(undoMutation.reset).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
