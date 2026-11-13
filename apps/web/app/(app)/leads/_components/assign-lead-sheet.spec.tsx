// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AssignStoppedError } from "./assign-each";
import { AssignLeadSheet } from "./assign-lead-sheet";

const q = vi.hoisted(() => ({ useAssignLeads: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => (s === "INTERESTED" ? "Interested" : s) }));
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: (p: { selected: { id: string } | null; onSelect: (o: { id: string; label: string }) => void; error?: string }) => (
    <div>
      <button type="button" onClick={() => p.onSelect({ id: "r1", label: "Sales manager" })}>pick requirement</button>
      {p.selected && <span>picked {p.selected.id}</span>}
      {p.error && <span role="alert">{p.error}</span>}
    </div>
  ),
}));

const lead = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, phone: "9876543210", candidate: null, ...over });
const assigned = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ submission: { candidate: { id: `c${i}`, name: `Deepa C${i}`, code: i + 1 }, requirement: { title: "Sales manager" } } }));

let assign: { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const onOpenChange = vi.fn();
const onAssigned = vi.fn();
const show = (leads: unknown) => render(<AssignLeadSheet leads={leads as never} onOpenChange={onOpenChange} onAssigned={onAssigned} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  assign = { mutate: vi.fn(), isPending: false, error: null };
  q.useAssignLeads.mockReturnValue(assign);
});
afterEach(cleanup);

describe("AssignLeadSheet", () => {
  it("is closed for null or an empty selection", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    show([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("explains a single open lead, a single converted lead and many leads differently", () => {
    const one = show([lead("l1", "Deepa One")]);
    expect(screen.getByText(/Deepa One becomes a candidate you own and starts at Interested/)).toBeTruthy();
    one.unmount();
    const conv = show([lead("l1", "Deepa One", { candidate: { id: "c1", code: 1 } })]);
    expect(screen.getByText(/Deepa One is already a candidate/)).toBeTruthy();
    conv.unmount();
    show([lead("l1", "Deepa One"), lead("l2", "Deepa Two")]);
    expect(screen.getByText(/Any it can't take are listed here/)).toBeTruthy();
    expect(screen.getByText("2 leads")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Assign 2 leads" })).toBeTruthy();
  });

  it("asks for a requirement before sending", async () => {
    const user = userEvent.setup();
    show([lead("l1", "Deepa One")]);
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a requirement.");
    expect(assign.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByText("pick requirement"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("assigns one lead, tells the user, closes, and the toast opens that candidate on the board", async () => {
    const user = userEvent.setup();
    const leads = [lead("l1", "Deepa One")];
    show(leads);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    expect(assign.mutate).toHaveBeenCalledWith({ leads, requirementId: "r1" }, expect.any(Object));
    const opts = assign.mutate.mock.calls[0]![1] as { onSuccess: (o: unknown) => void };
    act(() => {
      opts.onSuccess({ assigned: assigned(1), refused: [] });
    });
    expect(onAssigned).toHaveBeenCalledWith(leads);
    expect(toast.success).toHaveBeenCalledWith("Deepa C0 (CAND-0001) assigned to Sales manager at Interested.", expect.any(Object));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    const action = (toast.success.mock.calls[0]![1] as { action: { onClick: () => void } }).action;
    action.onClick();
    expect(router.push).toHaveBeenCalledWith("/candidates/pipeline?candidate=c0");
  });

  it("assigning several says how many; the toast opens the whole board", async () => {
    const user = userEvent.setup();
    show([lead("l1", "A"), lead("l2", "B")]);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign 2 leads" }));
    act(() => {
      (assign.mutate.mock.calls[0]![1] as { onSuccess: (o: unknown) => void }).onSuccess({ assigned: assigned(2), refused: [] });
    });
    expect(toast.success.mock.calls[0]![0]).toBe("2 leads assigned to Sales manager at Interested.");
    (toast.success.mock.calls[0]![1] as { action: { onClick: () => void } }).action.onClick();
    expect(router.push).toHaveBeenCalledWith("/candidates/pipeline");
  });

  it("keeps the sheet open to name a refused lead, and the next try sends only that lead", async () => {
    const user = userEvent.setup();
    const l1 = lead("l1", "Deepa One");
    const l2 = lead("l2", "Deepa Two");
    show([l1, l2]);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign 2 leads" }));
    act(() => {
      (assign.mutate.mock.calls[0]![1] as { onSuccess: (o: unknown) => void }).onSuccess({ assigned: assigned(1), refused: [{ item: l2, message: "Phone is already a candidate." }] });
    });
    expect(onAssigned).toHaveBeenCalledWith([l1]);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("1 lead not assigned")).toBeTruthy();
    expect(screen.getByText("Phone is already a candidate.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    expect(assign.mutate.mock.calls[1]![0]).toEqual({ leads: [l2], requirementId: "r1" });
  });

  it("when every lead is refused nothing is toasted and nothing is reported assigned", async () => {
    const user = userEvent.setup();
    const l1 = lead("l1", "Deepa One");
    show([l1]);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    act(() => {
      (assign.mutate.mock.calls[0]![1] as { onSuccess: (o: unknown) => void }).onSuccess({ assigned: [], refused: [{ item: l1, message: "Requirement is closed." }] });
    });
    expect(toast.success).not.toHaveBeenCalled();
    expect(onAssigned).not.toHaveBeenCalled();
    expect(screen.getByText("Requirement is closed.")).toBeTruthy();
  });

  it("after a stop part-way, reports what went through and keeps the rest to send again", async () => {
    const user = userEvent.setup();
    const l1 = lead("l1", "Deepa One");
    const l2 = lead("l2", "Deepa Two");
    const l3 = lead("l3", "Deepa Three");
    show([l1, l2, l3]);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign 3 leads" }));
    const onError = (assign.mutate.mock.calls[0]![1] as { onError: (e: unknown) => void }).onError;
    const stopped = new AssignStoppedError(new ApiError(500, ["Server down."]), { assigned: [{}], refused: [{ item: l2, message: "Taken." }] }, [l3]);
    act(() => {
      onError(stopped);
    });
    expect(onAssigned).toHaveBeenCalledWith([l1]);
    expect(await screen.findByText("1 lead not assigned")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Assign 2 leads" })).toBeTruthy();
  });

  it("an error that is not a stop changes nothing in the sheet; and a stop with nothing assigned reports none", async () => {
    const user = userEvent.setup();
    const l1 = lead("l1", "Deepa One");
    show([l1]);
    await user.click(screen.getByText("pick requirement"));
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    const onError = (assign.mutate.mock.calls[0]![1] as { onError: (e: unknown) => void }).onError;
    act(() => {
      onError(new ApiError(500, ["Boom."]));
    });
    expect(onAssigned).not.toHaveBeenCalled();
    act(() => {
      onError(new AssignStoppedError(new TypeError("offline"), { assigned: [], refused: [] }, [l1]));
    });
    expect(onAssigned).not.toHaveBeenCalled();
  });

  it("shows the API error and the assigning state; Cancel closes", async () => {
    assign.error = new ApiError(403, ["You do not work on that requirement."]);
    assign.isPending = true;
    show([lead("l1", "Deepa One")]);
    expect(screen.getByText("You do not work on that requirement.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Assigning…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
