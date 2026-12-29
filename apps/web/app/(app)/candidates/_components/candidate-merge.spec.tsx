// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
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
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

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
  counts: { submissions: 2, notes: 0, contacts: 0, consentEvents: 0, privacyRequests: 0, tasks: 0, vendorTickets: 0, leads: 0, jobApplications: 0 },
  adoptedVendor: false,
  adoptedCustomFields: 0,
  ...over,
});

const mutate = vi.fn();
const reset = vi.fn();

function setup(role: string, items: unknown[], undoState: { isPending?: boolean; error?: unknown } = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  queries.useCandidateMerges.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 10 }, error: null, isPending: false });
  queries.useUndoMerge.mockReturnValue({ mutate, reset, isPending: undoState.isPending ?? false, error: undoState.error ?? null });
  const view = render(<CandidateMerge candidateId="s1" name="Deepa" archived />);
  return Object.assign(userEvent.setup(), { rerender: () => view.rerender(<CandidateMerge candidateId="s1" name="Deepa" archived />) });
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  reset.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("Undo merge in the merge history", () => {
  it("shows the Owner an Undo button on a standing merge, named for the pair", () => {
    setup("BOSS", [merge()]);
    expect(screen.getByRole("button", { name: "Undo the merge of Deepa Duplicate into Deepa" })).toBeTruthy();
    expect(screen.getByText(/Moved: 2 /)).toBeTruthy();
  });

  it("shows a Manager the history and no Undo button", () => {
    setup("MANAGER", [merge()]);
    expect(screen.getByText("Same person, two entries.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Undo the merge/ })).toBeNull();
  });

  it("shows an undone merge as Undone with its reason and no button, even for the Owner", () => {
    setup("BOSS", [merge({ undoneAt: "2026-11-06T11:00:00.000Z", undoneBy: { id: "u2", name: "Deepa" }, undoneReason: "Merged the wrong pair." })]);
    expect(screen.getByText("Undone")).toBeTruthy();
    expect(screen.getByText("Merged the wrong pair.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Undo the merge/ })).toBeNull();
    expect(screen.queryByText(/Moved:/)).toBeNull();
  });

  it("sends the reason with the merge id, and does not send a blank one", async () => {
    const user = setup("BOSS", [merge()]);
    await user.click(screen.getByRole("button", { name: /Undo the merge/ }));
    const submit = screen.getByRole("button", { name: "Undo merge" });
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/Reason/), "   ");
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/Reason/), "Wrong pair");
    await user.click(submit);
    expect(mutate).toHaveBeenCalledWith({ id: "s1", mergeId: "m1", reason: "   Wrong pair" }, expect.anything());
  });

  it("keeps the API's refusal sentence in the dialog", async () => {
    const error = new ApiError(409, ["CAND-0001 was changed after the merge, so it cannot be undone."]);
    const user = setup("BOSS", [merge()], { error });
    await user.click(screen.getByRole("button", { name: /Undo the merge/ }));
    expect(screen.getByText("CAND-0001 was changed after the merge, so it cannot be undone.")).toBeTruthy();
  });

  it("ignores Cancel and Escape while the request runs", async () => {
    const user = setup("BOSS", [merge()], { isPending: true });
    await user.click(screen.getByRole("button", { name: /Undo the merge/ }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Undoing…" })).toBeTruthy();
    expect(reset).not.toHaveBeenCalled();
  });

  it("keeps the dialog and its refusal when the history reloads and the merge now reads as undone", async () => {
    const error = new ApiError(409, ["This merge was already undone."]);
    const user = setup("BOSS", [merge()], { error });
    await user.click(screen.getByRole("button", { name: /Undo the merge/ }));
    queries.useCandidateMerges.mockReturnValue({
      data: { items: [merge({ undoneAt: "2026-11-06T11:00:00.000Z", undoneBy: { id: "u2", name: "Deepa" }, undoneReason: "Done elsewhere." })], total: 1, page: 1, pageSize: 10 },
      error: null,
      isPending: false,
    });
    user.rerender();
    expect(screen.getByText("This merge was already undone.")).toBeTruthy();
    expect(screen.getByText("Undone")).toBeTruthy();
  });
});
