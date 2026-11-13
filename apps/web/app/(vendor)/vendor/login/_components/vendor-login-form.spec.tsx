// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VendorLoginPage from "../page";
import { VendorLoginForm } from "./vendor-login-form";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  replace: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("next/image", () => ({ default: () => null }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function renderForm(ui = <VendorLoginForm />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.api.GET.mockResolvedValue(fail(401, "Not signed in."));
});
afterEach(cleanup);

describe("VendorLoginForm", () => {
  it("sends the email and password to the vendor login and opens the portal", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "v1", name: "Deepa Staffing", isMain: true }));
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "deepa@agency.example");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/auth/login", { body: { email: "deepa@agency.example", password: "secret-pass" } }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/vendor"));
  });

  it("shows the API's sentence for a wrong password and stays on the page", async () => {
    mocks.api.POST.mockResolvedValue(fail(401, "Wrong email or password."));
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "deepa@agency.example");
    await user.type(screen.getByLabelText("Password"), "nope-nope");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Wrong email or password.")).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("shows a 429 throttle sentence and a 403 for a switched-off seat", async () => {
    mocks.api.POST.mockResolvedValueOnce(fail(429, "Too many attempts. Try again later.")).mockResolvedValueOnce(fail(403, "This sign-in is switched off."));
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "deepa@agency.example");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Too many attempts. Try again later.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("This sign-in is switched off.")).toBeTruthy();
  });

  it("disables the button and says Signing in while the request runs", async () => {
    mocks.api.POST.mockReturnValue(new Promise(() => undefined));
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "deepa@agency.example");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("button", { name: "Signing in…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends someone already signed in as a vendor straight to the portal", async () => {
    mocks.api.GET.mockResolvedValue(ok({ id: "v1", name: "Deepa Staffing", isMain: false }));
    renderForm();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/vendor"));
  });

  it("does not redirect without a vendor session", async () => {
    renderForm();
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-portal/auth/me"));
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

describe("the vendor sign-in page", () => {
  it("names the portal and tells the vendor where the login comes from", () => {
    renderForm(<VendorLoginPage />);
    expect(screen.getByText("Vendor sign in", { selector: "[data-slot=card-title]" })).toBeTruthy();
    expect(screen.getByText("Use the email and password your First Attempt contact gave you.")).toBeTruthy();
    expect(screen.getByText("First Attempt · Vendor portal")).toBeTruthy();
  });
});
