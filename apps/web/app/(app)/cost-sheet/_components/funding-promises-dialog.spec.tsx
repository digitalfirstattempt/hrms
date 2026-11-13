// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FundingPromisesDialog } from "./funding-promises-dialog";

type Options = { onSuccess?: () => void; onError?: (e: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  promises: vi.fn(),
  record: undefined as unknown,
  cancel: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({
  useFundingPromises: mocks.promises,
  useRecordFundingPromise: () => mocks.record,
  useCancelFundingPromise: () => mocks.cancel,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

let record: Mutation;
let cancel: Mutation;
const promise = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  amountPaise: 250050,
  expectedOn: "2026-10-30",
  note: "Called Deepa",
  createdByName: "Deepa Accounts",
  archivedAt: null,
  ...over,
});
const list = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10 },
  error: null,
  isPending: false,
  ...extra,
});
const client = { id: "c1", name: "Deepa Foods" };
const open = () => render(<FundingPromisesDialog client={client} month="2026-10" payoutOn="2026-11-05" onClose={vi.fn()} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T10:00:00Z") });
  record = mut();
  cancel = mut();
  mocks.record = record;
  mocks.cancel = cancel;
  mocks.promises.mockReturnValue(list([promise()]));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FundingPromisesDialog", () => {
  it("renders nothing without a client", () => {
    render(<FundingPromisesDialog client={null} month="2026-10" payoutOn="2026-11-05" onClose={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for the client's promises of the month and describes the payout day", () => {
    open();
    expect(mocks.promises).toHaveBeenCalledWith("c1", "2026-10", 1, true);
    expect(screen.getByText("Funding promises · Deepa Foods")).toBeTruthy();
    expect(screen.getByText(/5 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/October 2026 payroll/)).toBeTruthy();
  });

  it("lists a promise in INR with the day, who and the note", () => {
    open();
    const items = within(screen.getByRole("list", { name: "Promises" })).getAllByRole("listitem");
    expect(items[0].textContent).toContain("₹2,500.50 by 30 Oct 2026");
    expect(items[0].textContent).toContain("Recorded by Deepa Accounts · Called Deepa");
  });

  it("shows a cancelled promise struck through with no Cancel button, and no note when empty", () => {
    mocks.promises.mockReturnValue(list([promise({ archivedAt: "2026-10-21T00:00:00Z", note: null })]));
    open();
    expect(screen.queryByRole("button", { name: "Cancel promise" })).toBeNull();
    expect(screen.getByText(/Cancelled · Recorded by Deepa Accounts$/)).toBeTruthy();
  });

  it("cancels a promise, toasting success and the API's error", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    open();
    await user.click(screen.getByRole("button", { name: "Cancel promise" }));
    expect(cancel.mutate).toHaveBeenCalledWith("p1", expect.any(Object));
    const options = cancel.mutate.mock.calls[0]?.[1] as Options;
    options.onSuccess?.();
    expect(mocks.toast.success).toHaveBeenCalledWith("Promise cancelled.");
    options.onError?.(new ApiError(409, ["Already cancelled."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Already cancelled.");
  });

  it("disables Cancel while a cancel runs and prints a cancel error under the form", () => {
    cancel.isPending = true;
    cancel.error = new ApiError(409, ["Already cancelled."]);
    open();
    expect(screen.getByRole("button", { name: "Cancel promise" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Already cancelled.")).toBeTruthy();
  });

  it("shows loading, an empty list and a load error", () => {
    mocks.promises.mockReturnValue({ data: undefined, error: null, isPending: true });
    const a = open();
    expect(screen.getByText("Loading promises…")).toBeTruthy();
    a.unmount();
    mocks.promises.mockReturnValue(list([]));
    const b = open();
    expect(screen.getByText("No promise recorded for this month.")).toBeTruthy();
    b.unmount();
    mocks.promises.mockReturnValue({ data: undefined, error: new ApiError(403, ["No access."]), isPending: false });
    open();
    expect(screen.getByText(/No access/)).toBeTruthy();
  });

  it("will not record a missing or zero amount", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    open();
    await user.type(screen.getByLabelText(/Promised amount/), "0");
    await user.click(screen.getByRole("button", { name: "Record promise" }));
    expect(screen.getByText("Enter the promised amount in rupees.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("will not record text that is not an amount", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    open();
    await user.type(screen.getByLabelText(/Promised amount/), "ten");
    await user.click(screen.getByRole("button", { name: "Record promise" }));
    expect(screen.getByText("Enter the promised amount in rupees.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("records the exact body in paise, defaulting the day to today in India, and resets the form", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    open();
    expect((screen.getByLabelText(/Promised by/) as HTMLInputElement).value).toBe("2026-10-20");
    await user.type(screen.getByLabelText(/Promised amount/), "1,500.5");
    await user.type(screen.getByLabelText("Note"), "Finance will pay");
    await user.click(screen.getByRole("button", { name: "Record promise" }));
    expect(record.mutate).toHaveBeenCalledWith(
      { clientId: "c1", month: "2026-10", amountPaise: 150050, expectedOn: "2026-10-20", note: "Finance will pay" },
      expect.any(Object),
    );
    const options = record.mutate.mock.calls[0]?.[1] as Options;
    options.onSuccess?.();
    expect(mocks.toast.success).toHaveBeenCalledWith("Promise recorded.");
  });

  it("sends a null note when none is typed", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    open();
    await user.type(screen.getByLabelText(/Promised amount/), "100");
    await user.click(screen.getByRole("button", { name: "Record promise" }));
    expect(record.mutate).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 10000, note: null }), expect.any(Object));
  });

  it("shows the API's 422 and locks the button while saving", () => {
    record.error = new ApiError(422, ["The promise day is before today."]);
    record.isPending = true;
    open();
    expect(screen.getByText("The promise day is before today.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("calls onClose when the dialog is dismissed with Escape", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onClose = vi.fn();
    render(<FundingPromisesDialog client={client} month="2026-10" payoutOn="2026-11-05" onClose={onClose} />);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
