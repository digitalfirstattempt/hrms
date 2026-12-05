// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RegisterForm } from "./register-form";

const mocks = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("./queries", () => ({
  useRegisterAgency: () => ({
    mutate: (body: Record<string, unknown>, options: { onSuccess: () => void }) => {
      mocks.bodies.push(body);
      options.onSuccess();
    },
    error: null,
    isPending: false,
  }),
  useResendVerification: () => ({ mutate: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.bodies = [];
});
afterEach(cleanup);

async function fill(email: string, phone: string) {
  const user = userEvent.setup();
  render(<RegisterForm />);
  await user.type(screen.getByLabelText(/Agency name/), "Deepa Staffing");
  await user.type(screen.getByLabelText(/Your name/), "Deepa");
  await user.type(screen.getByLabelText(/Work email/), email);
  if (phone) await user.type(screen.getByLabelText(/Mobile number/), phone);
  await user.type(screen.getByLabelText(/Password/), "long-enough-password");
  await user.click(screen.getByRole("button", { name: "Register" }));
}

describe("RegisterForm email and phone (T-2441a)", () => {
  it("shows the shared sentences by the fields and sends nothing", async () => {
    await fill("deepa@example", "022 2345 6789");
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/Work email/).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText(/Mobile number/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.bodies).toEqual([]);
  });

  it("sends valid details, with no phone as null", async () => {
    await fill("deepa@example.test", "");
    expect(mocks.bodies).toEqual([{ agencyName: "Deepa Staffing", ownerName: "Deepa", email: "deepa@example.test", phone: null, password: "long-enough-password" }]);
    expect(screen.getByText("Check your email")).toBeTruthy();
  });

  it("sends a mobile with +91 as typed (the API stores the 10 digits)", async () => {
    await fill("deepa@example.test", "+91 98765 43210");
    expect(mocks.bodies[0].phone).toBe("+91 98765 43210");
  });
});
