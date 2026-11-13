// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientApproval } from "./client-approval";
import { ClientHistory } from "./client-history";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useClientApprovalChanges: vi.fn(), useDecideApproval: vi.fn(), useClientChanges: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

let decide: Mutation;

const client = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  approvalStatus: "PENDING",
  approvalDecidedBy: null,
  approvalDecidedAt: null,
  approvalReason: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  decide = { mutate: vi.fn(), isPending: false, error: null };
  q.useDecideApproval.mockReturnValue(decide);
  q.useClientApprovalChanges.mockReturnValue(page([]));
});
afterEach(cleanup);

describe("ClientApproval", () => {
  it("a pending client can be approved in one click, with a toast", async () => {
    const user = userEvent.setup();
    render(<ClientApproval client={client() as never} canDecide />);
    expect(screen.getByText("Pending approval")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Approve/ }));
    expect(decide.mutate).toHaveBeenCalledWith({ decision: "APPROVED" }, expect.any(Object));
    (decide.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Client approved.");
  });

  it("rejecting needs a reason, sends it trimmed, toasts and closes the form", async () => {
    const user = userEvent.setup();
    render(<ClientApproval client={client() as never} canDecide />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByRole("form", { name: "Reject client" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    await user.type(screen.getByLabelText(/^Reason for rejection/), "  Documents missing ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(decide.mutate).toHaveBeenCalledWith({ decision: "REJECTED", reason: "Documents missing" }, expect.any(Object));
    (decide.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Client rejected.");
  });

  it("Cancel leaves the rejection form", async () => {
    const user = userEvent.setup();
    render(<ClientApproval client={client() as never} canDecide />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
  });

  it("shows who decided and the rejection reason; an approved client cannot be approved again, a rejected one cannot be rejected again", () => {
    const rejected = render(
      <ClientApproval
        client={client({ approvalStatus: "REJECTED", approvalDecidedBy: { id: "u1", name: "Deepa Owner" }, approvalDecidedAt: "2026-11-12T19:00:00.000Z", approvalReason: "Not a fit" }) as never}
        canDecide
      />,
    );
    expect(screen.getByText(/Decided by Deepa Owner · 13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Not a fit")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Reject/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
    rejected.unmount();
    render(<ClientApproval client={client({ approvalStatus: "APPROVED" }) as never} canDecide />);
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Reject/ })).toBeTruthy();
  });

  it("someone who cannot decide sees the status only", () => {
    render(<ClientApproval client={client() as never} canDecide={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Pending approval")).toBeTruthy();
  });

  it("shows an approve error beside the buttons and a pending state disables Approve", () => {
    decide.error = new ApiError(403, ["Only the client's Manager can decide."]);
    decide.isPending = true;
    render(<ClientApproval client={client() as never} canDecide />);
    expect(screen.getByText("Only the client's Manager can decide.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approve/ }).hasAttribute("disabled")).toBe(true);
  });

  it("shows the rejection form's saving state and API error", async () => {
    const user = userEvent.setup();
    const view = render(<ClientApproval client={client() as never} canDecide />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    view.unmount();
    decide.error = new ApiError(400, ["A reason is required."]);
    decide.isPending = true;
    render(<ClientApproval client={client() as never} canDecide />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByText("A reason is required.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("lists the trail with from and to badges, reason, who and India time, and pages when long", async () => {
    q.useClientApprovalChanges.mockReturnValue(
      page([{ id: "x1", fromStatus: "PENDING", toStatus: "REJECTED", reason: "Not a fit", changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-12T19:00:00.000Z" }, { id: "x2", fromStatus: "REJECTED", toStatus: "APPROVED", reason: null, changedBy: { name: "Deepa Manager" }, createdAt: "2026-11-13T04:30:00.000Z" }], { total: 30 }),
    );
    render(<ClientApproval client={client() as never} canDecide={false} />);
    expect(q.useClientApprovalChanges).toHaveBeenCalledWith("c1", 1);
    expect(screen.getByText(/Deepa Owner · 13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Not a fit")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientApprovalChanges).toHaveBeenLastCalledWith("c1", 2);
  });

  it("shows a skeleton while the trail loads, and its error", () => {
    q.useClientApprovalChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientApproval client={client() as never} canDecide={false} />);
    expect(screen.queryByRole("list")).toBeNull();
    loading.unmount();
    q.useClientApprovalChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Trail failed."]) });
    render(<ClientApproval client={client() as never} canDecide={false} />);
    expect(screen.getByText(/Trail failed\./)).toBeTruthy();
  });
});

describe("ClientHistory", () => {
  const manager = (id: string, name: string) => ({ id, name });
  const change = (over: Record<string, unknown> = {}) => ({
    id: "h1",
    fromManager: manager("m1", "Deepa One"),
    toManager: manager("m2", "Deepa Two"),
    fromStatus: "ACTIVE",
    toStatus: "ON_HOLD",
    fromContractStartsOn: "2026-01-01",
    toContractStartsOn: "2026-02-01",
    fromContractEndsOn: null,
    toContractEndsOn: "2027-01-31",
    changedBy: { name: "Deepa Owner" },
    createdAt: "2026-11-12T19:00:00.000Z",
    ...over,
  });

  it("the first row says the client was added and who runs it, with the contract dates", () => {
    q.useClientChanges.mockReturnValue(page([change({ fromManager: null, fromStatus: null, toStatus: "ACTIVE" })]));
    render(<ClientHistory clientId="c1" />);
    expect(q.useClientChanges).toHaveBeenCalledWith("c1", 1);
    expect(screen.getByText("Client added")).toBeTruthy();
    expect(screen.getByText(/Run by Deepa Two/)).toBeTruthy();
    expect(screen.getByText(/1 Feb 2026 to 31 Jan 2027/)).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 13 Nov 2026/)).toBeTruthy();
  });

  it("an added row without contract dates shows no contract line", () => {
    q.useClientChanges.mockReturnValue(page([change({ fromManager: null, fromStatus: null, toContractStartsOn: null, toContractEndsOn: null })]));
    render(<ClientHistory clientId="c1" />);
    expect(screen.queryByText("Contract")).toBeNull();
  });

  it("a later row prints only what moved: manager, status and both contract dates", () => {
    q.useClientChanges.mockReturnValue(page([change()]));
    render(<ClientHistory clientId="c1" />);
    expect(screen.getByText(/Deepa One → Deepa Two/)).toBeTruthy();
    expect(screen.getByText("Active to")).toBeTruthy();
    expect(screen.getByText(/1 Jan 2026 → 1 Feb 2026/)).toBeTruthy();
    expect(screen.getByText(/— → 31 Jan 2027/)).toBeTruthy();
  });

  it("leaves out whatever did not change", () => {
    q.useClientChanges.mockReturnValue(
      page([change({ toManager: manager("m1", "Deepa One"), toStatus: "ACTIVE", toContractStartsOn: "2026-01-01", toContractEndsOn: null })]),
    );
    render(<ClientHistory clientId="c1" />);
    expect(screen.queryByText("Manager")).toBeNull();
    expect(screen.queryByText("Status")).toBeNull();
    expect(screen.queryByText("Contract starts")).toBeNull();
    expect(screen.queryByText("Contract ends")).toBeNull();
  });

  it("has empty, loading and error states", () => {
    q.useClientChanges.mockReturnValue(page([]));
    const empty = render(<ClientHistory clientId="c1" />);
    expect(screen.getByText(/No changes recorded/)).toBeTruthy();
    empty.unmount();
    q.useClientChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientHistory clientId="c1" />);
    expect(screen.queryByText(/No changes recorded/)).toBeNull();
    loading.unmount();
    q.useClientChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Not your client."]) });
    render(<ClientHistory clientId="c1" />);
    expect(screen.getByText("Not your client.")).toBeTruthy();
  });

  it("pages when there are more rows than a page", async () => {
    q.useClientChanges.mockReturnValue(page([change()], { total: 25 }));
    render(<ClientHistory clientId="c1" />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientChanges).toHaveBeenLastCalledWith("c1", 2);
  });
});
