// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { ExpenseFormSheet } from "./expense-form-sheet";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });

const mocks = vi.hoisted(() => ({
  create: undefined as unknown,
  decide: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useCreateExpense: () => mocks.create, useDecideExpense: () => mocks.decide }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let create: Mutation;
let decide: Mutation;

const expense = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  code: 12,
  title: "Cab to Deepa Foods",
  category: "TRAVEL",
  amountPaise: 45050,
  spentOn: "2026-10-05",
  status: "PENDING",
  notes: "Receipt 77\nfor Deepa",
  canDecide: true,
  submittedBy: { name: "Deepa Recruiter", role: "RECRUITER" },
  history: [
    { id: "h1", fromStatus: null, toStatus: "PENDING", changedBy: { name: "Deepa Recruiter" }, createdAt: "2026-10-05T04:30:00.000Z", note: null },
    { id: "h2", fromStatus: "PENDING", toStatus: "REJECTED", changedBy: { name: "Deepa Manager" }, createdAt: "2026-10-06T18:45:00.000Z", note: "Too high" },
  ],
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  decide = mut();
  mocks.create = create;
  mocks.decide = decide;
});
afterEach(cleanup);

describe("ExpenseFormSheet", () => {
  const open = () => render(<ExpenseFormSheet open onOpenChange={vi.fn()} />);
  const chooseCategory = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
    await user.click(screen.getByRole("combobox", { name: /Category/ }));
    await user.click(await screen.findByRole("option", { name: label }));
  };

  it("renders nothing when closed", () => {
    render(<ExpenseFormSheet open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Log expense" })).toBeNull();
  });

  it("starts the date on today in India", () => {
    open();
    expect((screen.getByLabelText(/Date spent/) as HTMLInputElement).value).toBe("2026-10-12");
  });

  it("asks for a category and a valid amount before sending anything", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/What was it for/), "Cab");
    await user.type(screen.getByLabelText(/Amount/), "abc");
    await user.click(screen.getByRole("button", { name: "Log expense" }));
    expect(screen.getByText("Choose a category.")).toBeTruthy();
    expect(screen.getByText("Enter an amount in rupees, like 450 or 450.50.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("rejects a zero amount", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/What was it for/), "Cab");
    await chooseCategory(user, "Food");
    await user.type(screen.getByLabelText(/Amount/), "0");
    await user.click(screen.getByRole("button", { name: "Log expense" }));
    expect(screen.getByText(/Enter an amount in rupees/)).toBeTruthy();
    expect(screen.queryByText("Choose a category.")).toBeNull();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends the exact body with the amount in paise and null notes when left empty", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/What was it for/), "Cab to client");
    await chooseCategory(user, "Travel");
    await user.type(screen.getByLabelText(/Amount/), "1,200.50");
    await user.click(screen.getByRole("button", { name: "Log expense" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { title: "Cab to client", category: "TRAVEL", amountPaise: 120050, spentOn: "2026-10-12", notes: null },
      expect.any(Object),
    );
  });

  it("sends the notes when given, then toasts and closes on success", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ExpenseFormSheet open onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/What was it for/), "Lunch");
    await chooseCategory(user, "Food");
    await user.type(screen.getByLabelText(/Amount/), "450");
    await user.type(screen.getByLabelText(/Notes/), "Receipt 9");
    await user.click(screen.getByRole("button", { name: "Log expense" }));
    const [body, options] = create.mutate.mock.calls[0] as [Record<string, unknown>, Options];
    expect(body).toMatchObject({ amountPaise: 45000, notes: "Receipt 9" });
    options.onSuccess?.({ title: "Lunch" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Lunch logged for approval.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API message and disables the button while saving", () => {
    create.error = new ApiError(422, ["Amount is over the daily limit."]);
    create.isPending = true;
    open();
    expect(screen.getByText("Amount is over the daily limit.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("Cancel closes the sheet", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ExpenseFormSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("ExpenseDetailSheet", () => {
  it("renders nothing without an expense", () => {
    render(<ExpenseDetailSheet expense={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows code, INR amount, who logged it, notes and the history in India time", () => {
    render(<ExpenseDetailSheet expense={expense() as never} onOpenChange={vi.fn()} />);
    expect(screen.getByText("EXP-0012")).toBeTruthy();
    expect(screen.getByText("₹450.50")).toBeTruthy();
    expect(screen.getByText(/Travel · spent 5 Oct 2026/)).toBeTruthy();
    expect(screen.getByText(/Deepa Recruiter · Recruiter/)).toBeTruthy();
    expect(screen.getByText(/Receipt 77/)).toBeTruthy();
    const history = screen.getByRole("list");
    expect(within(history).getByText("Logged")).toBeTruthy();
    expect(within(history).getByText("Rejected")).toBeTruthy();
    expect(within(history).getByText(/7 Oct 2026/)).toBeTruthy();
    expect(within(history).getByText("“Too high”")).toBeTruthy();
  });

  it("hides notes and the decision controls when there are none and the user cannot decide", () => {
    render(<ExpenseDetailSheet expense={expense({ notes: null, canDecide: false, status: "APPROVED" }) as never} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Notes")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.queryByLabelText("Note")).toBeNull();
  });

  it("approves without a note, sending an empty note, then toasts and closes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ExpenseDetailSheet expense={expense() as never} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: /Approve/ }));
    const [body, options] = decide.mutate.mock.calls[0] as [Record<string, unknown>, Options];
    expect(body).toEqual({ id: "e1", decision: "approve", note: "" });
    options.onSuccess?.({ title: "Cab", status: "APPROVED" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Cab approved.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("will not reject without a reason, then rejects with the trimmed note", async () => {
    const user = userEvent.setup();
    render(<ExpenseDetailSheet expense={expense() as never} onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(decide.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Note"), "  Not business  ");
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
    expect(decide.mutate).toHaveBeenCalledWith({ id: "e1", decision: "reject", note: "Not business" }, expect.any(Object));
  });

  it("shows a 403 from the API and locks both buttons while deciding", () => {
    decide.isError = true;
    decide.isPending = true;
    decide.error = new ApiError(403, ["You cannot decide your own expense."]);
    render(<ExpenseDetailSheet expense={expense() as never} onOpenChange={vi.fn()} />);
    expect(screen.getByText("You cannot decide your own expense.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approve/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /Reject/ }).hasAttribute("disabled")).toBe(true);
  });
});
