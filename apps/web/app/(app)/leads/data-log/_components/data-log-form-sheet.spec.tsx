// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DataLogFormSheet } from "./data-log-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({ useCreateDataLogEntry: vi.fn(), useUpdateDataLogEntry: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();
const entry = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  name: "Deepa One",
  phone: "9876543210",
  source: "APNA",
  status: "CALLBACK",
  nextFollowUpOn: "2026-11-20",
  remark: "Call after 5",
  ...over,
});
const show = (e: unknown = null) => render(<DataLogFormSheet entry={e as never} open onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateDataLogEntry.mockReturnValue(create);
  q.useUpdateDataLogEntry.mockReturnValue(update);
});
afterEach(cleanup);

describe("DataLogFormSheet add", () => {
  it("needs a source", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "Deepa New");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Add to data log" }));
    expect(screen.getByText("Choose where the person came from.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends the exact body with a default status of New and nulls for empty fields", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), " Deepa New ");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await user.click(screen.getAllByRole("combobox")[0]!);
    await user.click(screen.getByRole("option", { name: "Naukri" }));
    await user.click(screen.getByRole("button", { name: "Add to data log" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { name: "Deepa New", phone: "9876543210", source: "NAUKRI", status: "NEW", nextFollowUpOn: null, remark: null },
      expect.any(Object),
    );
    (create.mutate.mock.calls[0]![1] as { onSuccess: (e: unknown) => void }).onSuccess({ name: "Deepa New" });
    expect(toast.success).toHaveBeenCalledWith("Deepa New added to your data log.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a chosen status, follow-up date and remark", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "Deepa New");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await user.click(screen.getAllByRole("combobox")[0]!);
    await user.click(screen.getByRole("option", { name: "Apna" }));
    await user.click(screen.getAllByRole("combobox")[1]!);
    await user.click(screen.getByRole("option", { name: "Interested" }));
    fireEvent.change(screen.getByLabelText("Next follow-up"), { target: { value: "2026-11-25" } });
    await user.type(screen.getByLabelText("Remark"), "Wants Pune");
    await user.click(screen.getByRole("button", { name: "Add to data log" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({ name: "Deepa New", phone: "9876543210", source: "APNA", status: "INTERESTED", nextFollowUpOn: "2026-11-25", remark: "Wants Pune" });
  });

  it("shows API sentences, the saving state, and Cancel closes", async () => {
    create.error = new ApiError(409, ["That number is already in your data log."]);
    create.isPending = true;
    show();
    expect(screen.getByText("That number is already in your data log.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("DataLogFormSheet edit", () => {
  it("starts from the row and sends an update by id", async () => {
    const user = userEvent.setup();
    show(entry());
    expect(screen.getByText("Edit row", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText("Next follow-up") as HTMLInputElement).value).toBe("2026-11-20");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      { id: "d1", body: { name: "Deepa One", phone: "9876543210", source: "APNA", status: "CALLBACK", nextFollowUpOn: "2026-11-20", remark: "Call after 5" } },
      expect.any(Object),
    );
    (update.mutate.mock.calls[0]![1] as { onSuccess: (e: unknown) => void }).onSuccess({ name: "Deepa One" });
    expect(toast.success).toHaveBeenCalledWith("Deepa One updated.");
  });

  it("handles a row with no date or remark", () => {
    show(entry({ nextFollowUpOn: null, remark: null }));
    expect((screen.getByLabelText("Remark") as HTMLTextAreaElement).value).toBe("");
  });
});
