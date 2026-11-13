// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AccessSettings } from "./access-settings";
import { SellerProfile } from "./seller-profile";

const hooks = vi.hoisted(() => ({
  useSellerProfile: vi.fn(),
  useUpdateSellerProfile: vi.fn(),
  useAccessSettings: vi.fn(),
  useUpdateAccessSettings: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mutate.mockReset();
  hooks.useUpdateSellerProfile.mockReturnValue({ mutate, isPending: false, error: null });
  hooks.useUpdateAccessSettings.mockReturnValue({ mutate, isPending: false, error: null });
});
afterEach(cleanup);

const profile = { legalName: "First Attempt Pvt Ltd", gstin: "29ABCDE1234F1Z5", placeOfSupply: "Karnataka", address: "12 MG Road, Bengaluru", sacCode: "998313" };

describe("SellerProfile", () => {
  it("shows a skeleton while loading and no seller text", () => {
    hooks.useSellerProfile.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    render(<SellerProfile />);
    expect(screen.queryByText("Seller details")).toBeNull();
  });

  it("shows the API's sentence with a retry when the load fails", async () => {
    const refetch = vi.fn();
    hooks.useSellerProfile.mockReturnValue({ data: undefined, error: new ApiError(500, ["Seller failed to load."]), refetch });
    render(<SellerProfile />);
    expect(screen.getByText(/Seller failed to load\./)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("tells the operator nothing is set and offers Add seller details", () => {
    hooks.useSellerProfile.mockReturnValue({ data: { legalName: null, gstin: null, placeOfSupply: null, address: null, sacCode: null }, error: null, refetch: vi.fn() });
    render(<SellerProfile />);
    expect(screen.getByText(/Platform invoices can't be issued until you add the seller details/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add seller details/ })).toBeTruthy();
  });

  it("prints the stored details, with the place of supply and SAC when present", () => {
    hooks.useSellerProfile.mockReturnValue({ data: profile, error: null, refetch: vi.fn() });
    render(<SellerProfile />);
    expect(screen.getByText("First Attempt Pvt Ltd")).toBeTruthy();
    expect(screen.getByText(/Karnataka/)).toBeTruthy();
    expect(screen.getByText("SAC 998313")).toBeTruthy();
  });

  it("leaves the place of supply and SAC out when the API sends none", () => {
    hooks.useSellerProfile.mockReturnValue({ data: { ...profile, placeOfSupply: null, sacCode: null }, error: null, refetch: vi.fn() });
    render(<SellerProfile />);
    expect(screen.queryByText(/SAC/)).toBeNull();
    expect(screen.queryByText(/Karnataka/)).toBeNull();
  });

  it("sends trimmed details, turns a blank SAC into null, toasts and closes", async () => {
    mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    hooks.useSellerProfile.mockReturnValue({ data: { legalName: null, gstin: null, placeOfSupply: null, address: null, sacCode: null }, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<SellerProfile />);
    await user.click(screen.getByRole("button", { name: /Add seller details/ }));
    await user.type(screen.getByLabelText(/^Legal name/), "  First Attempt  ");
    await user.type(screen.getByLabelText(/^GSTIN/), "29ABCDE1234F1Z5");
    await user.type(screen.getByLabelText(/^Address/), "12 MG Road");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate).toHaveBeenCalledWith({ legalName: "First Attempt", gstin: "29ABCDE1234F1Z5", address: "12 MG Road", sacCode: null }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Seller details saved.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prefills the form from the stored profile, sends the SAC and cancels without saving", async () => {
    hooks.useSellerProfile.mockReturnValue({ data: profile, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<SellerProfile />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect((screen.getByLabelText(/^GSTIN/) as HTMLInputElement).value).toBe("29ABCDE1234F1Z5");
    expect((screen.getByLabelText(/SAC code/) as HTMLInputElement).value).toBe("998313");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0]).toMatchObject({ sacCode: "998313" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's field sentence by the GSTIN and disables Save while saving", async () => {
    hooks.useUpdateSellerProfile.mockReturnValue({ mutate, isPending: true, error: new ApiError(400, ["GSTIN is not valid."], undefined, { gstin: ["GSTIN is not valid."] }) });
    hooks.useSellerProfile.mockReturnValue({ data: profile, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<SellerProfile />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getAllByText("GSTIN is not valid.").length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("AccessSettings", () => {
  const settings = { graceDays: 7, restrictedDays: 1, custom: true };

  it("shows a skeleton, then a load error with retry", async () => {
    hooks.useAccessSettings.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    const { unmount } = render(<AccessSettings />);
    expect(screen.queryByText("Lapse periods")).toBeNull();
    unmount();
    const refetch = vi.fn();
    hooks.useAccessSettings.mockReturnValue({ data: undefined, error: new ApiError(500, ["Settings failed."]), refetch });
    render(<AccessSettings />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("words one day in the singular and says shipped defaults when not customised", () => {
    hooks.useAccessSettings.mockReturnValue({ data: { graceDays: 1, restrictedDays: 14, custom: false }, error: null, refetch: vi.fn() });
    render(<AccessSettings />);
    expect(screen.getByText(/1 day$/)).toBeTruthy();
    expect(screen.getByText(/14 days/)).toBeTruthy();
    expect(screen.getByText("Shipped defaults.")).toBeTruthy();
  });

  it("hides the shipped-defaults note once the values are custom", () => {
    hooks.useAccessSettings.mockReturnValue({ data: settings, error: null, refetch: vi.fn() });
    render(<AccessSettings />);
    expect(screen.queryByText("Shipped defaults.")).toBeNull();
  });

  it("sends both periods as numbers, toasts and closes the dialog", async () => {
    mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    hooks.useAccessSettings.mockReturnValue({ data: settings, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<AccessSettings />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    const grace = screen.getByLabelText(/Grace period/);
    await user.clear(grace);
    await user.type(grace, "10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate).toHaveBeenCalledWith({ graceDays: 10, restrictedDays: 1 }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Lapse periods saved.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends NaN for a blank field so the API answers with its own sentence", async () => {
    hooks.useAccessSettings.mockReturnValue({ data: settings, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<AccessSettings />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.clear(screen.getByLabelText(/Read-only period/));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(Number.isNaN(mutate.mock.calls[0][0].restrictedDays)).toBe(true);
  });

  it("cancels without saving and shows a pending label while saving", async () => {
    hooks.useUpdateAccessSettings.mockReturnValue({ mutate, isPending: true, error: new ApiError(400, ["Grace is too long."]) });
    hooks.useAccessSettings.mockReturnValue({ data: settings, error: null, refetch: vi.fn() });
    const user = userEvent.setup();
    render(<AccessSettings />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByText("Grace is too long.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
