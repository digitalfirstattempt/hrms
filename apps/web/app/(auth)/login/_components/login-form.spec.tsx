// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { LoginForm } from "./login-form";

type Options = { onSuccess?: (value: unknown) => void; onError?: (error: unknown) => void };
type Hook = { mutate: ReturnType<typeof vi.fn>; error: unknown; isPending: boolean; isError: boolean };

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  adopt: vi.fn(),
  login: { mutate: vi.fn(), error: null, isPending: false, isError: false } as Hook,
  start: { mutate: vi.fn(), error: null, isPending: false, isError: false } as Hook,
  verify: { mutate: vi.fn(), error: null, isPending: false, isError: false } as Hook,
  confirm: { mutate: vi.fn(), error: null, isPending: false, isError: false } as Hook,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/session", () => ({
  useLogin: () => mocks.login,
  isMfaChallenge: (outcome: object) => "challenge" in outcome,
}));
vi.mock("@/lib/mfa", () => ({
  useAdoptSession: () => mocks.adopt,
  useMfaEnrolStart: () => mocks.start,
  useMfaVerify: () => mocks.verify,
  useMfaEnrolConfirm: () => mocks.confirm,
}));

const reset = (hook: Hook) => Object.assign(hook, { mutate: vi.fn(), error: null, isPending: false, isError: false });

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.adopt.mockReset();
  for (const hook of [mocks.login, mocks.start, mocks.verify, mocks.confirm]) reset(hook);
});
afterEach(cleanup);

async function submitPassword(user: ReturnType<typeof userEvent.setup>, agency?: string) {
  await user.type(screen.getByLabelText("Work email"), "deepa@example.com");
  await user.type(screen.getByLabelText("Password"), "secret-pass");
  if (agency) await user.type(screen.getByLabelText("Agency code"), agency);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("LoginForm password step", () => {
  it("sends the email and password and opens next after a finished sign-in", async () => {
    mocks.login.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ id: "u1" }));
    render(<LoginForm next="/clients" />);
    await submitPassword(userEvent.setup());
    expect(mocks.login.mutate).toHaveBeenCalledWith({ email: "deepa@example.com", password: "secret-pass" }, expect.any(Object));
    expect(mocks.replace).toHaveBeenCalledWith("/clients");
  });

  it("does not show the agency code until the API asks for it", () => {
    render(<LoginForm next="/" />);
    expect(screen.queryByLabelText("Agency code")).toBeNull();
  });

  it("shows the agency code after the API says the email is used in several agencies, and sends it trimmed", async () => {
    mocks.login.mutate.mockImplementationOnce((_body: unknown, options: Options) => options.onError?.(new ApiError(400, ["Which agency?"], "AGENCY_REQUIRED")));
    render(<LoginForm next="/" />);
    const user = userEvent.setup();
    await submitPassword(user);
    expect(await screen.findByLabelText("Agency code")).toBeTruthy();
    await user.type(screen.getByLabelText("Agency code"), " AGY-0002 ");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(mocks.login.mutate).toHaveBeenLastCalledWith({ email: "deepa@example.com", password: "secret-pass", agency: "AGY-0002" }, expect.any(Object));
  });

  it("ignores other errors in the agency check, and shows the API's sentence", async () => {
    mocks.login.error = new ApiError(401, ["Wrong email or password."]);
    mocks.login.isError = true;
    mocks.login.mutate.mockImplementation((_body: unknown, options: Options) => options.onError?.(mocks.login.error));
    render(<LoginForm next="/" />);
    expect(screen.getByText("Wrong email or password.")).toBeTruthy();
    await submitPassword(userEvent.setup());
    expect(screen.queryByLabelText("Agency code")).toBeNull();
  });

  it("shows Signing in and disables the button while signing in or starting the setup", () => {
    mocks.login.isPending = true;
    const { unmount } = render(<LoginForm next="/" />);
    expect((screen.getByRole("button", { name: "Signing in…" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    mocks.login.isPending = false;
    mocks.start.isPending = true;
    render(<LoginForm next="/" />);
    expect((screen.getByRole("button", { name: "Signing in…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("LoginForm second step", () => {
  const challenge = (over: object) => (_body: unknown, options: Options) => options.onSuccess?.({ challenge: "ch1", enrolmentRequired: false, ...over });

  it("asks for a code when the account has two-step verification, then adopts the user and opens next", async () => {
    mocks.login.mutate.mockImplementation(challenge({}));
    mocks.verify.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ id: "u1" }));
    render(<LoginForm next="/dashboard" />);
    const user = userEvent.setup();
    await submitPassword(user);
    expect(mocks.replace).not.toHaveBeenCalled();
    await user.type(await screen.findByLabelText(/Authentication code/), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect(mocks.verify.mutate).toHaveBeenCalledWith({ challenge: "ch1", code: "123456" }, expect.any(Object));
    expect(mocks.adopt).toHaveBeenCalledWith({ id: "u1" });
    expect(mocks.replace).toHaveBeenCalledWith("/dashboard");
  });

  it("shows a wrong code's sentence, Checking while it runs, and goes back to the password", async () => {
    mocks.login.mutate.mockImplementation(challenge({}));
    mocks.verify.error = new ApiError(400, ["That code is not right."]);
    mocks.verify.isPending = true;
    render(<LoginForm next="/" />);
    const user = userEvent.setup();
    await submitPassword(user);
    expect(await screen.findByText("That code is not right.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Checking…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(screen.getByLabelText("Work email")).toBeTruthy();
  });

  it("starts the setup for a person who must enrol, then shows the recovery codes and continues only after they are saved", async () => {
    mocks.login.mutate.mockImplementation(challenge({ enrolmentRequired: true }));
    mocks.start.mutate.mockImplementation((_challenge: string, options: Options) => options.onSuccess?.({ secret: "SECRETKEY", otpauthUrl: "otpauth://totp/x" }));
    mocks.confirm.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ user: { id: "u9" }, recoveryCodes: ["aaaa-bbbb", "cccc-dddd"] }));
    render(<LoginForm next="/settings" />);
    const user = userEvent.setup();
    await submitPassword(user);
    expect(mocks.start.mutate).toHaveBeenCalledWith("ch1", expect.any(Object));
    expect(await screen.findByText(/needs two-step verification/)).toBeTruthy();
    expect(screen.getByTestId("mfa-secret").textContent).toBe("SECRETKEY");

    await user.type(screen.getByLabelText(/6-digit code/), "654321");
    await user.click(screen.getByRole("button", { name: "Turn on and sign in" }));
    expect(mocks.confirm.mutate).toHaveBeenCalledWith({ challenge: "ch1", code: "654321" }, expect.any(Object));

    expect(await screen.findByText("aaaa-bbbb")).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await user.click(screen.getByLabelText("I have saved these codes"));
    await user.click(next);
    expect(mocks.adopt).toHaveBeenCalledWith({ id: "u9" });
    expect(mocks.replace).toHaveBeenCalledWith("/settings");
  });

  it("goes back from the setup to the password", async () => {
    mocks.login.mutate.mockImplementation(challenge({ enrolmentRequired: true }));
    mocks.start.mutate.mockImplementation((_challenge: string, options: Options) => options.onSuccess?.({ secret: "S", otpauthUrl: "otpauth://x" }));
    render(<LoginForm next="/" />);
    const user = userEvent.setup();
    await submitPassword(user);
    await user.click(await screen.findByRole("button", { name: "Back to sign in" }));
    expect(screen.getByLabelText("Work email")).toBeTruthy();
  });
});
