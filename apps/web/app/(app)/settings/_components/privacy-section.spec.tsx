// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PrivacySection } from "./privacy-section";

const hooks = vi.hoisted(() => ({ usePrivacyRequests: vi.fn(), usePrivacyReview: vi.fn(), useResolvePrivacyRequest: vi.fn(), exportPrivacyData: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./privacy-queries", () => hooks);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

const resolve = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as Error | null };

const request = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  kind: "ACCESS",
  status: "OPEN",
  overdue: false,
  candidate: { code: "CAND-0001", name: "Deepa Candidate", erased: false },
  requestedBy: { name: "Deepa Recruiter" },
  createdAt: "2026-11-01T19:00:00.000Z",
  dueAt: "2026-12-01T19:00:00.000Z",
  resolvedBy: null,
  note: null,
  resolutionNote: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const review = (items: unknown[] = [], extra: Record<string, unknown> = {}) => page(items, { days: 730, ...extra });

function setup(requests: unknown = page([request()]), reviewResult: unknown = review()) {
  hooks.usePrivacyRequests.mockReturnValue(requests);
  hooks.usePrivacyReview.mockReturnValue(reviewResult);
  hooks.useResolvePrivacyRequest.mockReturnValue(resolve);
  render(<PrivacySection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  resolve.isPending = false;
  resolve.error = null;
});
afterEach(cleanup);

describe("request queue", () => {
  it("starts on Open requests and prints who, when (India time) and the due date", () => {
    setup();
    expect(hooks.usePrivacyRequests).toHaveBeenCalledWith("OPEN", 1);
    expect(screen.getByText(/Logged 2 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/by Deepa Recruiter · due 2 Dec 2026/)).toBeTruthy();
    expect(screen.getByText("CAND-0001")).toBeTruthy();
    expect(screen.getAllByText("Open").length).toBe(2);
  });

  it("flags an overdue request in the badge", () => {
    setup(page([request({ overdue: true })]));
    expect(screen.getByText("Overdue")).toBeTruthy();
  });

  it("shows an erased candidate as (erased) rather than a name", () => {
    setup(page([request({ candidate: { code: "CAND-0002", name: "", erased: true } })]));
    expect(screen.getByText(/\(erased\)/)).toBeTruthy();
  });

  it("shows who resolved a closed request and both notes, and offers no actions", () => {
    setup(page([request({ status: "COMPLETED", resolvedBy: { name: "Deepa Owner" }, note: "Please send my data", resolutionNote: "Emailed on 3 Nov" })]));
    expect(screen.getByText(/done by Deepa Owner/)).toBeTruthy();
    expect(screen.getByText("Please send my data")).toBeTruthy();
    expect(screen.getByText("Emailed on 3 Nov")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark done" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it("leaves the resolver out for a closed request with none", () => {
    setup(page([request({ status: "REJECTED" })]));
    expect(screen.getByText(/^Logged .* by Deepa Recruiter$/)).toBeTruthy();
  });

  it("offers Download data only for an access request and Erase data for an erasure", () => {
    setup(page([request(), request({ id: "r2", kind: "ERASURE" })]));
    expect(screen.getAllByRole("button", { name: /Download data/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Erase data" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark done" })).toBeTruthy();
  });

  it("changes the status filter and goes back to page 1", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "Request status" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[1]);
    expect(hooks.usePrivacyRequests).toHaveBeenLastCalledWith(expect.not.stringMatching(/^OPEN$/), 1);
  });

  it("shows empty, loading and error states, and pages", async () => {
    setup(page([], { total: 0 }));
    expect(screen.getByText("No requests")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Requests failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(page([request()], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(hooks.usePrivacyRequests).toHaveBeenLastCalledWith("OPEN", 2);
  });
});

describe("downloading the data copy", () => {
  it("fetches the export and saves it as a JSON file named for the candidate", async () => {
    const create = vi.fn(() => "blob:copy");
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    hooks.exportPrivacyData.mockResolvedValue({ name: "Deepa Candidate" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Download data/ }));
    expect(hooks.exportPrivacyData).toHaveBeenCalledWith("r1");
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("toasts the API's sentence when the export fails", async () => {
    hooks.exportPrivacyData.mockRejectedValue(new ApiError(403, ["Owner only."]));
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Download data/ }));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
  });
});

describe("review card", () => {
  it("prints the review period, each candidate with owner and last change in India time", () => {
    setup(page([request()]), review([{ id: "c1", code: "CAND-0009", name: "Deepa Old", owner: { name: "Deepa Recruiter" }, lastChangedAt: "2024-01-01T19:00:00.000Z" }]));
    expect(screen.getByText(/Nobody has touched these candidates for 730 days/)).toBeTruthy();
    expect(screen.getByText(/CAND-0009/)).toBeTruthy();
    expect(screen.getByText(/Last changed 2 Jan 2024/)).toBeTruthy();
  });

  it("shows empty, loading, error and a pager", async () => {
    setup(page([request()]), review([], { total: 0 }));
    expect(screen.getByText("No candidate is due for review.")).toBeTruthy();
    cleanup();
    setup(page([request()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(screen.getByText("Candidates nobody has touched for the review period.")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup(page([request()]), { data: undefined, error: new ApiError(500, ["Review failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(page([request()]), review([{ id: "c1", code: "C", name: "N", owner: { name: "O" }, lastChangedAt: "2024-01-01T00:00:00.000Z" }], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(hooks.usePrivacyReview).toHaveBeenLastCalledWith(2);
  });
});

describe("resolving a request", () => {
  it("marks an access request done with an optional trimmed note", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Mark done" }));
    expect(screen.getByText("Mark this request done?")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Note/), "  Emailed the copy  ");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark done" }));
    const call = resolve.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "r1", action: "complete", note: "Emailed the copy" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request marked done.");
    expect(resolve.reset).toHaveBeenCalled();
  });

  it("sends a null note when blank", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Mark done" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark done" }));
    expect(resolve.mutate.mock.calls[0][0].note).toBeNull();
  });

  it("warns that an erasure cannot be undone, uses the destructive action and toasts", async () => {
    const user = setup(page([request({ kind: "ERASURE" })]));
    await user.click(screen.getByRole("button", { name: "Erase data" }));
    expect(screen.getByText("Erase this candidate’s data?")).toBeTruthy();
    expect(screen.getByText(/cannot be brought back/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Erase data" }));
    const call = resolve.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "r1", action: "complete", note: null });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Candidate data erased.");
  });

  it("keeps Decline request off until a reason is typed, then declines with it", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByText("Decline this request?")).toBeTruthy();
    const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: "Decline request" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Reason/), "Identity not verified");
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    const call = resolve.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "r1", action: "reject", note: "Identity not verified" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request declined.");
  });

  it("shows the API's sentence by the note, a saving label, and Cancel closes without saving", async () => {
    resolve.error = new ApiError(409, ["Already resolved."]);
    resolve.isPending = true;
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Mark done" }));
    expect(screen.getByText("Already resolved.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(resolve.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
