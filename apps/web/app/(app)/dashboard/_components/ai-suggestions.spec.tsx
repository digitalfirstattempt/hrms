// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { AiSuggestions } from "./ai-suggestions";

const hooks = vi.hoisted(() => ({ useSuggestions: vi.fn(), useAssistantStatus: vi.fn(), useCurrentUser: vi.fn() }));
vi.mock("@/lib/assistant", () => ({ useSuggestions: hooks.useSuggestions, useAssistantStatus: hooks.useAssistantStatus }));
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));

const refetch = vi.fn();

function setup({
  role = "MANAGER",
  ai = { enabled: false, aiOff: true },
  suggestions = { data: undefined, error: null, isFetching: false } as Record<string, unknown>,
} = {}) {
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useSuggestions.mockReturnValue({ refetch, ...suggestions });
  hooks.useAssistantStatus.mockReturnValue({ data: ai });
  render(<AiSuggestions />);
  return userEvent.setup();
}

beforeEach(() => {
  refetch.mockReset();
  hooks.useSuggestions.mockReset();
});
afterEach(cleanup);

describe("AiSuggestions", () => {
  it.each(["RECRUITER", "ACCOUNTS"])("shows nothing for %s and asks nothing", (role) => {
    setup({ role });
    expect(screen.queryByText("First Attempt AI")).toBeNull();
    expect(hooks.useSuggestions).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER", "TL"])("shows the card for %s", (role) => {
    setup({ role, suggestions: { data: { day: "d", generatedAt: "2026-11-01T04:00:00Z", items: ["One."] }, error: null, isFetching: false } });
    expect(screen.getByRole("heading", { name: "First Attempt AI" })).toBeTruthy();
  });

  it("shows rule-based items without calling them AI when AI is off for the agency (T-1910)", () => {
    setup({ suggestions: { data: { day: "d", generatedAt: "2026-11-01T04:00:00Z", items: ["Prepare for 2 interviews today."], source: "RULES" }, error: null, isFetching: false } });
    expect(screen.getByText("Prepare for 2 interviews today.")).toBeTruthy();
    expect(screen.getByText(/Worked out from your own counts at .*AI is off for your agency\.$/)).toBeTruthy();
    expect(screen.queryByText(/Written by AI/)).toBeNull();
  });

  it("gives the missing server key as the reason, and no reason once AI is on (T-2508)", () => {
    const suggestions = { data: { day: "d", generatedAt: "2026-11-01T04:00:00Z", items: ["One."], source: "RULES" }, error: null, isFetching: false };
    setup({ ai: { enabled: false, aiOff: false }, suggestions });
    expect(screen.getByText(/AI is not set up on the server yet\.$/)).toBeTruthy();
    cleanup();
    setup({ ai: { enabled: true, aiOff: false }, suggestions });
    expect(screen.queryByText(/AI is/)).toBeNull();
  });

  it("lists the items with who wrote them", () => {
    setup({
      suggestions: { data: { day: "2026-11-01", generatedAt: "2026-11-01T04:00:00Z", items: ["Move the 3 stale submissions.", "Prepare for 2 interviews."], source: "AI" }, error: null, isFetching: false },
    });
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Move the 3 stale submissions.", "Prepare for 2 interviews."]);
    expect(screen.getByText(/Written by AI from your own counts/)).toBeTruthy();
  });

  it("says so when nothing needs attention", () => {
    setup({ suggestions: { data: { day: "d", generatedAt: "2026-11-01T04:00:00Z", items: [] }, error: null, isFetching: false } });
    expect(screen.getByText("Nothing needs your attention today.")).toBeTruthy();
  });

  it("shows the API's sentence for a failure and tries again on the button", async () => {
    const user = setup({ suggestions: { data: undefined, error: new ApiError(502, ["The AI service did not answer. Try again in a moment."]), isFetching: false } });
    expect(screen.getByRole("alert").textContent).toBe("The AI service did not answer. Try again in a moment.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
