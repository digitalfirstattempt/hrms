// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JobDescriptionWriter } from "./job-description-writer";

const hooks = vi.hoisted(() => ({ useJobDescriptionStatus: vi.fn(), useDraftJobDescription: vi.fn() }));
vi.mock("./queries", () => hooks);

const mutate = vi.fn();
const onDraft = vi.fn();

function setup({ enabled = true, title = "Support executive", error = null as Error | null, pending = false, aiOff = true } = {}) {
  hooks.useJobDescriptionStatus.mockReturnValue({ data: { enabled, aiOff: !enabled && aiOff } });
  hooks.useDraftJobDescription.mockReturnValue({ mutate, isPending: pending, error });
  render(<JobDescriptionWriter getTitle={() => title} onDraft={onDraft} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  onDraft.mockReset();
});
afterEach(cleanup);

describe("JobDescriptionWriter", () => {
  it("offers a template, not AI, when AI is off for the agency (T-1910)", async () => {
    const user = setup({ enabled: false });
    expect(screen.queryByRole("button", { name: "Write with AI" })).toBeNull();
    expect(screen.getByText(/AI is off for your agency/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fill from template" }));
    expect(screen.getByText(/Nothing goes to an AI service/)).toBeTruthy();
    await user.type(screen.getByLabelText("Skills"), "Tally");
    await user.click(screen.getByRole("button", { name: "Fill template" }));
    expect(mutate.mock.calls[0]?.[0]).toEqual({ title: "Support executive", skills: "Tally", experience: null, notes: null });
  });

  it("says the server has no AI key when that is the reason (T-2508)", () => {
    setup({ enabled: false, aiOff: false });
    expect(screen.getByText(/AI is not set up on the server yet/)).toBeTruthy();
    expect(screen.queryByText(/AI is off for your agency/)).toBeNull();
  });

  it("says nothing and keeps the panel closed while the status is unknown", () => {
    hooks.useJobDescriptionStatus.mockReturnValue({ data: undefined });
    hooks.useDraftJobDescription.mockReturnValue({ mutate, isPending: false, error: null });
    render(<JobDescriptionWriter getTitle={() => "x"} onDraft={onDraft} />);
    expect(screen.queryByText(/AI is off for your agency/)).toBeNull();
  });

  it("opens a panel and asks for a draft from the title and the three typed values only", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.type(screen.getByLabelText("Skills"), "  Hindi, Excel ");
    await user.type(screen.getByLabelText("Client notes"), "Night shift");
    await user.click(screen.getByRole("button", { name: "Write draft" }));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual({ title: "Support executive", skills: "Hindi, Excel", experience: null, notes: "Night shift" });
  });

  it("hands the draft to the form and closes the panel", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.click(screen.getByRole("button", { name: "Write draft" }));
    const options = mutate.mock.calls[0]?.[1] as { onSuccess: (r: { description: string; source: "AI" | "RULES" }) => void };
    options.onSuccess({ description: "About the role:", source: "AI" });
    expect(onDraft).toHaveBeenCalledWith("About the role:", "AI");
  });

  it("asks for the job title first and sends nothing without one", async () => {
    const user = setup({ title: "" });
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.click(screen.getByRole("button", { name: "Write draft" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter the job title first.");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("does not submit the requirement form on Enter in a field: it asks for the draft", async () => {
    const submit = vi.fn((e: Event) => e.preventDefault());
    hooks.useJobDescriptionStatus.mockReturnValue({ data: { enabled: true } });
    hooks.useDraftJobDescription.mockReturnValue({ mutate, isPending: false, error: null });
    const user = userEvent.setup();
    render(
      <form onSubmit={submit as unknown as React.FormEventHandler}>
        <JobDescriptionWriter getTitle={() => "Support"} onDraft={onDraft} />
      </form>,
    );
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.type(screen.getByLabelText("Skills"), "Excel{Enter}");
    expect(submit).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it("shows the API's sentence when the draft fails", async () => {
    const user = setup({ error: new ApiError(502, ["The AI service did not answer. Try again in a moment."]) });
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    expect(screen.getByRole("alert").textContent).toBe("The AI service did not answer. Try again in a moment.");
  });

  it("turns the write button off while a draft is on its way", async () => {
    const user = setup({ pending: true });
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    expect((screen.getByRole("button", { name: "Writing…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
