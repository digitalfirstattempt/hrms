// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { AiSuggestions } from "./ai-suggestions";

const hooks = vi.hoisted(() => ({ useAssistantStatus: vi.fn(), useSuggestions: vi.fn(), useCurrentUser: vi.fn() }));
vi.mock("@/lib/assistant", () => ({ useAssistantStatus: hooks.useAssistantStatus, useSuggestions: hooks.useSuggestions }));
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));

const refetch = vi.fn();

function setup({
  role = "MANAGER",
  status = { data: { enabled: true } } as Record<string, unknown>,
  suggestions = { data: undefined, error: null, isFetching: false } as Record<string, unknown>,
} = {}) {
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useAssistantStatus.mockReturnValue(status);
  hooks.useSuggestions.mockReturnValue({ refetch, ...suggestions });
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
    expect(hooks.useAssistantStatus).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER", "TL"])("shows the card for %s", (role) => {
    setup({ role, suggestions: { data: { day: "d", generatedAt: "2026-11-01T04:00:00Z", items: ["One."] }, error: null, isFetching: false } });
    expect(screen.getByRole("heading", { name: "First Attempt AI" })).toBeTruthy();
  });

  it("says AI is not set up, and does not ask for suggestions, when the server has no key", () => {
    setup({ status: { data: { enabled: false } } });
    expect(screen.getByText(/AI suggestions are not set up yet/)).toBeTruthy();
    expect(hooks.useSuggestions).toHaveBeenCalledWith(false);
  });

  it("waits for the status, then asks for suggestions", () => {
    setup({ status: { data: undefined } });
    expect(hooks.useSuggestions).toHaveBeenCalledWith(false);
    cleanup();
    setup();
    expect(hooks.useSuggestions).toHaveBeenLastCalledWith(true);
  });

  it("lists the items with who wrote them", () => {
    setup({
      suggestions: { data: { day: "2026-11-01", generatedAt: "2026-11-01T04:00:00Z", items: ["Move the 3 stale submissions.", "Prepare for 2 interviews."] }, error: null, isFetching: false },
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

  it("shows the status error as it is", () => {
    setup({ status: { data: undefined, error: new ApiError(403, ["You do not have permission to do this."]) } });
    expect(screen.getByRole("alert").textContent).toBe("You do not have permission to do this.");
  });
});
