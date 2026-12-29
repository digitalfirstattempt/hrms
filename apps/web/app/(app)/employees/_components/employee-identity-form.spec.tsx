// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAN_MESSAGE } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeIdentityForm } from "./employee-identity-form";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("./queries", () => ({ useUpdateEmployeeIdentity: () => ({ mutate, isPending: false, error: null }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const identity = { aadhaar: null, pan: "XXXXXX234F", bankAccount: null, uan: null, esicNumber: null, bankName: "Test Bank", ifsc: null, accountHolderName: null };
const plain = { bankName: "Test Bank", ifsc: null, accountHolderName: null };
const pan = () => screen.getByLabelText("PAN");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save details" }));
const sent = () => (mutate.mock.calls[0]?.[0] as { body: unknown }).body;
const show = () => render(<EmployeeIdentityForm employeeId="u1" employeeName="Deepa" identity={identity as never} onDone={vi.fn()} />);

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("EmployeeIdentityForm PAN (T-2441b)", () => {
  it("shows the shared sentence by the field and sends nothing for a PAN that is not one", () => {
    show();
    fireEvent.change(pan(), { target: { value: "ABCD1234F" } });
    save();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText(PAN_MESSAGE).id).toBe("identity-pan-error");
    expect(pan().getAttribute("aria-invalid")).toBe("true");
  });

  it("sends a PAN the API takes, spaces and small letters included, and clears the sentence", () => {
    show();
    fireEvent.change(pan(), { target: { value: "bad" } });
    save();
    fireEvent.change(pan(), { target: { value: "abcde 1234 f" } });
    save();
    expect(sent()).toEqual({ ...plain, pan: "abcde 1234 f" });
    expect(screen.queryByText(PAN_MESSAGE)).toBeNull();
  });

  it("saves with the stored PAN left alone: the empty input is neither checked nor sent", () => {
    show();
    save();
    expect(sent()).toEqual(plain);
  });

  it("removes the stored PAN even after a wrong one was typed", () => {
    show();
    fireEvent.change(pan(), { target: { value: "bad" } });
    save();
    fireEvent.click(screen.getByRole("button", { name: "Remove PAN" }));
    expect(screen.queryByText(PAN_MESSAGE)).toBeNull();
    save();
    expect(sent()).toEqual({ ...plain, pan: null });
  });
});
