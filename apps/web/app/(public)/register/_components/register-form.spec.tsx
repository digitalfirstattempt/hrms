// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { RegisterForm } from "./register-form";

type Options = { onSuccess?: () => void; onError?: (error: unknown) => void };

const mocks = vi.hoisted(() => ({
  register: { mutate: vi.fn(), error: null as unknown, isPending: false },
  resend: { mutate: vi.fn(), isPending: false },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("./queries", () => ({ useRegisterAgency: () => mocks.register, useResendVerification: () => mocks.resend }));

beforeEach(() => {
  mocks.register.mutate.mockReset();
  mocks.register.error = null;
  mocks.register.isPending = false;
  mocks.resend.mutate.mockReset();
  mocks.resend.isPending = false;
  mocks.toast.success.mockReset();
  mocks.toast.error.mockReset();
});
afterEach(cleanup);

async function fill(user: ReturnType<typeof userEvent.setup>, phone = "") {
  await user.type(screen.getByLabelText(/^Agency name/), "  Deepa Staffing ");
  await user.type(screen.getByLabelText(/^Your name/), "Deepa");
  await user.type(screen.getByLabelText(/^Work email/), "deepa@example.com");
  if (phone) await user.type(screen.getByLabelText(/^Mobile number/), phone);
  await user.type(screen.getByLabelText(/^Password/), "a-long-password");
}

describe("RegisterForm", () => {
  it("sends the trimmed details, with no phone as null", async () => {
    render(<RegisterForm />);
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Register" }));
    expect(mocks.register.mutate).toHaveBeenCalledWith(
      { agencyName: "Deepa Staffing", ownerName: "Deepa", email: "deepa@example.com", phone: null, password: "a-long-password" },
      expect.any(Object),
    );
  });

  it("sends a typed phone number", async () => {
    render(<RegisterForm />);
    const user = userEvent.setup();
    await fill(user, "9876543210");
    await user.click(screen.getByRole("button", { name: "Register" }));
    expect(mocks.register.mutate.mock.calls[0][0].phone).toBe("9876543210");
  });

  it("links back to sign in", () => {
    render(<RegisterForm />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
  });

  it("shows the API's field sentence and Sending while it runs", () => {
    mocks.register.error = new ApiError(400, ["Email is not valid."], undefined, { email: ["Email is not valid."] });
    mocks.register.isPending = true;
    render(<RegisterForm />);
    expect(screen.getByText("Email is not valid.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("after sending, says to check the email without saying whether the address was known", async () => {
    mocks.register.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.());
    render(<RegisterForm />);
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Register" }));
    expect(screen.getByText("Check your email")).toBeTruthy();
    expect(screen.getByText(/If the details are valid/)).toBeTruthy();
    expect(screen.getByText("deepa@example.com")).toBeTruthy();
    expect(screen.queryByLabelText(/^Agency name/)).toBeNull();
  });

  describe("resend", () => {
    async function sent() {
      mocks.register.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.());
      render(<RegisterForm />);
      const user = userEvent.setup();
      await fill(user);
      await user.click(screen.getByRole("button", { name: "Register" }));
      return user;
    }

    it("sends the link again and toasts", async () => {
      mocks.resend.mutate.mockImplementation((_email: string, options: Options) => options.onSuccess?.());
      const user = await sent();
      await user.click(screen.getByRole("button", { name: "Send the link again" }));
      expect(mocks.resend.mutate).toHaveBeenCalledWith("deepa@example.com", expect.any(Object));
      expect(mocks.toast.success).toHaveBeenCalledWith("If a link is still needed, we sent a new one.");
    });

    it("toasts the API's sentence when the resend is refused", async () => {
      mocks.resend.mutate.mockImplementation((_email: string, options: Options) => options.onError?.(new ApiError(429, ["Wait a minute."])));
      const user = await sent();
      await user.click(screen.getByRole("button", { name: "Send the link again" }));
      expect(mocks.toast.error).toHaveBeenCalledWith("Wait a minute.");
    });

    it("disables the button while it runs", async () => {
      mocks.resend.isPending = true;
      await sent();
      expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
