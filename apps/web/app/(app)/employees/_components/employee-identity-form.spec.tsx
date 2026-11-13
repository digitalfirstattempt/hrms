// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeIdentityForm } from "./employee-identity-form";

const q = vi.hoisted(() => ({ useUpdateEmployeeIdentity: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let update: Mutation;
const onDone = vi.fn();

const base = { aadhaar: null, pan: "ABXXXXX34F", bankAccount: null, uan: null, esicNumber: null, bankName: "HDFC Bank", ifsc: "HDFC0001234", accountHolderName: null };
const show = (over: Record<string, unknown> = {}) =>
  render(<EmployeeIdentityForm employeeId="emp-1" employeeName="Deepa" identity={{ ...base, ...over } as never} onDone={onDone} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  update = { mutate: vi.fn(), isPending: false, error: null };
  q.useUpdateEmployeeIdentity.mockReturnValue(update);
});
afterEach(cleanup);

describe("EmployeeIdentityForm", () => {
  it("starts secret inputs empty, plain fields with saved text and explains a saved secret", () => {
    show();
    expect((screen.getByLabelText("PAN") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Bank name") as HTMLInputElement).value).toBe("HDFC Bank");
    expect((screen.getByLabelText("Account holder name") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Saved as ABXXXXX34F. Leave empty to keep it./)).toBeTruthy();
    // Only the stored secret gets a Remove control.
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
  });

  it("sends only the plain fields when no secret is typed", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(update.mutate.mock.calls[0][0]).toEqual({
      employeeId: "emp-1",
      body: { bankName: "HDFC Bank", ifsc: "HDFC0001234", accountHolderName: null },
    });
  });

  it("sends a typed secret trimmed and an emptied plain field as null, then toasts and closes", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText("Bank account number"), "  123456789012 ");
    await user.type(screen.getByLabelText("Account holder name"), "Deepa");
    await user.clear(screen.getByLabelText("Bank name"));
    await user.click(screen.getByRole("button", { name: "Save details" }));
    const [args, opts] = update.mutate.mock.calls[0];
    expect(args.body).toEqual({ bankName: null, ifsc: "HDFC0001234", accountHolderName: "Deepa", bankAccount: "123456789012" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Details saved for Deepa.");
    expect(onDone).toHaveBeenCalled();
  });

  it("removes a saved secret with null, disables its input, and Keep it undoes that", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Remove PAN" }));
    expect(screen.getByText("PAN will be removed when you save.")).toBeTruthy();
    expect((screen.getByLabelText("PAN") as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(update.mutate.mock.calls[0][0].body.pan).toBeNull();

    await user.click(screen.getByRole("button", { name: "Keep PAN" }));
    expect((screen.getByLabelText("PAN") as HTMLInputElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(update.mutate.mock.calls[1][0].body).not.toHaveProperty("pan");
  });

  it("shows the API's 400 sentence next to the field it names", () => {
    update.error = new ApiError(400, ["PAN is not valid."], undefined, { pan: ["PAN is not valid."] });
    show();
    expect(screen.getByText("PAN is not valid.")).toBeTruthy();
  });

  it("shows a conflict as a form-level note", () => {
    update.error = new ApiError(409, ["Someone else changed these details."]);
    show();
    expect(screen.getByText("Someone else changed these details.")).toBeTruthy();
  });

  it("disables Save while saving and Cancel calls onDone", async () => {
    const user = userEvent.setup();
    update.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});
