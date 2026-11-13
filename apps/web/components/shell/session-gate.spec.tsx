// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { SessionGate } from "./session-gate";

const mocks = vi.hoisted(() => ({
  session: { data: undefined as unknown, error: null as unknown, refetch: vi.fn(), isRefetching: false },
  replace: vi.fn(),
  logout: vi.fn(),
  logoutPending: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/lib/session", () => ({
  useSession: () => mocks.session,
  useLogout: () => ({ mutate: mocks.logout, isPending: mocks.logoutPending }),
}));

beforeEach(() => {
  mocks.session = { data: undefined, error: null, refetch: vi.fn(), isRefetching: false };
  mocks.replace.mockReset();
  mocks.logout.mockReset();
  mocks.logoutPending = false;
});
afterEach(cleanup);

describe("SessionGate", () => {
  it("shows a loading skeleton while the user is not known", () => {
    render(<SessionGate>App</SessionGate>);
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.queryByText("App")).toBeNull();
  });

  it("renders the app once the user is known", () => {
    mocks.session.data = { id: "u1" };
    render(<SessionGate>App</SessionGate>);
    expect(screen.getByText("App")).toBeTruthy();
  });

  it("sends a 401 to the sign-in page with the current address as next", () => {
    mocks.session.error = new ApiError(401, ["Not signed in"]);
    window.history.pushState({}, "", "/clients?page=2");
    render(<SessionGate>App</SessionGate>);
    expect(mocks.replace).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/clients?page=2")}`);
    expect(screen.queryByText("App")).toBeNull();
  });

  it("does not render the app for a 401 even when old data is cached", () => {
    mocks.session.data = { id: "u1" };
    mocks.session.error = new ApiError(401, ["Expired"]);
    render(<SessionGate>App</SessionGate>);
    expect(screen.queryByText("App")).toBeNull();
  });

  it("shows the account error with a retry for another failure", async () => {
    mocks.session.error = new ApiError(500, ["Server broke"]);
    render(<SessionGate>App</SessionGate>);
    expect(screen.getByText("Can't load your account")).toBeTruthy();
    expect(screen.getByText("Server broke")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.session.refetch).toHaveBeenCalled();
  });

  it("disables the retry while it runs", () => {
    mocks.session.error = new ApiError(500, ["Server broke"]);
    mocks.session.isRefetching = true;
    render(<SessionGate>App</SessionGate>);
    expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the shift message in place of the app, with retry and sign out", async () => {
    mocks.session.data = { id: "u1" };
    mocks.session.error = new ApiError(403, ["Your shift is 09:00 to 18:00."], "OUTSIDE_SHIFT");
    render(<SessionGate>App</SessionGate>);
    expect(screen.getByText("You're outside your shift")).toBeTruthy();
    expect(screen.getByText(/Your shift is 09:00 to 18:00\./)).toBeTruthy();
    expect(screen.queryByText("App")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.session.refetch).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.logout).toHaveBeenCalled();
  });

  it("disables the shift buttons while retrying or signing out", () => {
    mocks.session.error = new ApiError(403, ["Outside"], "OUTSIDE_SHIFT");
    mocks.session.isRefetching = true;
    mocks.logoutPending = true;
    render(<SessionGate>App</SessionGate>);
    expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
