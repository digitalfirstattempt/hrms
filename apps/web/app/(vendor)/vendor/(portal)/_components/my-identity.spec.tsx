// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  identity: {
    vendorType: "FREELANCER",
    editable: true,
    lockedReason: null as string | null,
    aadhaar: "XXXX XXXX 0123" as string | null,
    pan: null as string | null,
    companyPan: null as string | null,
    bankAccount: "XXXXXX9012" as string | null,
    authorizedPersonName: null as string | null,
    bankName: "Deepa Bank" as string | null,
    ifsc: "HDFC0001234" as string | null,
    accountHolderName: null as string | null,
  },
  mutate: vi.fn(),
}));

vi.mock("./queries", () => ({
  usePortalIdentity: () => ({ data: mocks.identity, error: null, isPending: false }),
  useUpdatePortalIdentity: () => ({ mutate: mocks.mutate, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { MyIdentity } from "./my-identity";

beforeEach(() => {
  mocks.identity.editable = true;
  mocks.identity.lockedReason = null;
  mocks.mutate.mockReset();
});
afterEach(cleanup);

describe("MyIdentity (T-2340, D-22340)", () => {
  it("shows the freelancer's details masked, with no company PAN or authorised person", () => {
    render(<MyIdentity />);
    expect(screen.getByText("XXXX XXXX 0123")).toBeTruthy();
    expect(screen.getByText("XXXXXX9012")).toBeTruthy();
    expect(screen.getByText("PAN").nextElementSibling?.textContent).toBe("Not added");
    expect(screen.queryByText("Company PAN")).toBeNull();
    expect(screen.queryByText("Authorised person's name")).toBeNull();
  });

  it("sends only what was typed, never the masked value", async () => {
    const user = userEvent.setup();
    render(<MyIdentity />);
    await user.click(screen.getByRole("button", { name: /Edit details/ }));
    // A stored number is never put back in its input.
    expect((screen.getByLabelText("Aadhaar number") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Saved as XXXX XXXX 0123/)).toBeTruthy();
    await user.type(screen.getByLabelText("PAN"), " ABCDE1234F ");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ pan: "ABCDE1234F", ifsc: "HDFC0001234", bankName: "Deepa Bank" });
  });

  it("hides numbers while typed until Show numbers is pressed", async () => {
    const user = userEvent.setup();
    render(<MyIdentity />);
    await user.click(screen.getByRole("button", { name: /Edit details/ }));
    expect((screen.getByLabelText("PAN") as HTMLInputElement).type).toBe("password");
    expect((screen.getByLabelText("IFSC code") as HTMLInputElement).type).toBe("text");
    await user.click(screen.getByRole("button", { name: /Show numbers/ }));
    expect((screen.getByLabelText("PAN") as HTMLInputElement).type).toBe("text");
  });

  it("offers no edit when locked and says why", () => {
    mocks.identity.editable = false;
    mocks.identity.lockedReason = "Your details are approved. Ask your Kumar Staffing contact to change them.";
    render(<MyIdentity />);
    expect(screen.queryByRole("button", { name: /Edit details/ })).toBeNull();
    expect(screen.getByText(/Your details are approved/)).toBeTruthy();
  });
});
