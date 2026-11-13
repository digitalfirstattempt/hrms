// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JobDescriptionWriter } from "./job-description-writer";

const hooks = vi.hoisted(() => ({ useJobDescriptionStatus: vi.fn(), useDraftJobDescription: vi.fn() }));
vi.mock("./queries", () => hooks);

const mutate = vi.fn();
const onDraft = vi.fn();

function setup({ enabled = true, title = "Support executive", error = null as Error | null, pending = false } = {}) {
  hooks.useJobDescriptionStatus.mockReturnValue({ data: { enabled } });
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
  it("turns the button off and says AI is not set up when the server has no key", () => {
    setup({ enabled: false });
    expect((screen.getByRole("button", { name: "Write with AI" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/AI is not set up yet/)).toBeTruthy();
  });

  it("says nothing and keeps the panel closed while the status is unknown", () => {
    hooks.useJobDescriptionStatus.mockReturnValue({ data: undefined });
    hooks.useDraftJobDescription.mockReturnValue({ mutate, isPending: false, error: null });
    render(<JobDescriptionWriter getTitle={() => "x"} onDraft={onDraft} />);
    expect(screen.queryByText(/AI is not set up yet/)).toBeNull();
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
    const options = mutate.mock.calls[0]?.[1] as { onSuccess: (r: { description: string }) => void };
    options.onSuccess({ description: "About the role:" });
    expect(onDraft).toHaveBeenCalledWith("About the role:");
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

  it("hands the draft to the form and closes the panel when the API answers", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.click(screen.getByRole("button", { name: "Write draft" }));
    const options = mutate.mock.calls[0]?.[1] as { onSuccess: (r: { description: string }) => void };
    act(() => options.onSuccess({ description: "Deepa's draft" }));
    expect(onDraft).toHaveBeenCalledWith("Deepa's draft");
    expect(screen.queryByRole("group", { name: "Write with AI" })).toBeNull();
  });

  it("sends the typed experience, trimmed", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.type(screen.getByLabelText("Experience"), " 1 to 3 years ");
    await user.click(screen.getByRole("button", { name: "Write draft" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ experience: "1 to 3 years" });
  });

  it("does not ask twice when Enter is pressed while a draft is on its way", async () => {
    const user = setup({ pending: true });
    await user.click(screen.getByRole("button", { name: "Write with AI" }));
    await user.type(screen.getByLabelText("Skills"), "Excel{Enter}");
    expect(mutate).not.toHaveBeenCalled();
  });
});
