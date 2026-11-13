// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { VendorGate } from "./vendor-gate";

const mocks = vi.hoisted(() => ({
  session: { data: undefined as unknown, error: null as unknown, refetch: vi.fn(), isRefetching: false },
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/lib/vendor-session", () => ({ useVendorSession: () => mocks.session }));

beforeEach(() => {
  mocks.session = { data: undefined, error: null, refetch: vi.fn(), isRefetching: false };
  mocks.replace.mockReset();
});
afterEach(cleanup);

describe("VendorGate", () => {
  it("shows a loading state until the vendor is known", () => {
    render(<VendorGate>Portal</VendorGate>);
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.queryByText("Portal")).toBeNull();
  });

  it("renders the portal for a signed-in vendor", () => {
    mocks.session.data = { id: "v1" };
    render(<VendorGate>Portal</VendorGate>);
    expect(screen.getByText("Portal")).toBeTruthy();
  });

  it("sends a 401 to the vendor sign-in", () => {
    mocks.session.error = new ApiError(401, ["Not signed in"]);
    render(<VendorGate>Portal</VendorGate>);
    expect(mocks.replace).toHaveBeenCalledWith("/vendor/login");
    expect(screen.queryByText("Portal")).toBeNull();
  });

  it("does not redirect or render the portal for any other state without a 401", () => {
    render(<VendorGate>Portal</VendorGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("shows the error with a retry button for another failure", async () => {
    mocks.session.error = new ApiError(500, ["Server broke"]);
    render(<VendorGate>Portal</VendorGate>);
    expect(screen.getByText("Server broke")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.session.refetch).toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("disables the retry while it runs", () => {
    mocks.session.error = new ApiError(500, ["Server broke"]);
    mocks.session.isRefetching = true;
    render(<VendorGate>Portal</VendorGate>);
    expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
