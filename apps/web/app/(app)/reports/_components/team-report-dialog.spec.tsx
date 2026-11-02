// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TeamReportButton } from "./team-report-dialog";

const hooks = vi.hoisted(() => ({
  useAssistantStatus: vi.fn(),
  useTeamReport: vi.fn(),
  useCurrentUser: vi.fn(),
}));
vi.mock("@/lib/assistant", () => ({
  useAssistantStatus: hooks.useAssistantStatus,
  useTeamReport: hooks.useTeamReport,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mutate = vi.fn();

function setup({
  role = "MANAGER",
  enabled = true,
  write = {} as Record<string, unknown>,
} = {}) {
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useAssistantStatus.mockReturnValue({ data: { enabled } });
  hooks.useTeamReport.mockReturnValue({
    mutate,
    isPending: false,
    error: null,
    data: undefined,
    ...write,
  });
  render(<TeamReportButton />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  hooks.useAssistantStatus.mockReset();
});
afterEach(cleanup);

describe("TeamReportButton", () => {
  it.each(["RECRUITER", "ACCOUNTS"])("is not shown to %s", (role) => {
    setup({ role });
    expect(screen.queryByRole("button", { name: /Team report/ })).toBeNull();
    expect(hooks.useAssistantStatus).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER", "TL"])(
    "is shown to %s and asks nothing until opened",
    (role) => {
      setup({ role });
      expect(screen.getByRole("button", { name: /Team report/ })).toBeTruthy();
      expect(hooks.useAssistantStatus).not.toHaveBeenCalled();
    },
  );

  it("says AI is not set up when the server has no key, with no way to write", async () => {
    const user = setup({ enabled: false });
    await user.click(screen.getByRole("button", { name: /Team report/ }));
    expect(screen.getByText(/AI is not set up yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write report" })).toBeNull();
  });

  it("writes the report for this week by default", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Team report/ }));
    await user.click(screen.getByRole("button", { name: "Write report" }));
    expect(mutate).toHaveBeenCalledWith({ period: "WEEK" });
  });

  it("shows the report with its dates and a copy button, and writes again", async () => {
    const user = setup({
      write: {
        data: {
          period: "MONTH",
          from: "2026-11-01",
          to: "2026-11-10",
          report: "Submissions rose from 6 to 8.",
        },
      },
    });
    await user.click(screen.getByRole("button", { name: /Team report/ }));
    expect(screen.getByTestId("team-report-text").textContent).toBe(
      "Submissions rose from 6 to 8.",
    );
    expect(
      screen.getByText(/This month: 1 Nov 2026 to 10 Nov 2026/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write again" })).toBeTruthy();
  });

  it("shows the API's sentence when the report fails", async () => {
    const user = setup({
      write: {
        error: new ApiError(429, [
          "Your last question is still being answered. Wait for it, then ask again.",
        ]),
      },
    });
    await user.click(screen.getByRole("button", { name: /Team report/ }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Your last question is still being answered. Wait for it, then ask again.",
    );
  });
});
