// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { AssignedRequirement, VendorSubmission } from "./queries";

const mocks = vi.hoisted(() => ({ items: [] as unknown[], mutate: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("./queries", () => ({
  PICKER_SIZE: 20,
  usePutForward: () => ({ mutate: mocks.mutate, isPending: false }),
  useSubmissionLimits: () => ({ data: undefined }),
  useRequirementChoices: () => ({ data: { items: mocks.items, total: mocks.items.length } }),
}));

import { PutForwardDialog } from "./put-forward-dialog";

const job: AssignedRequirement = {
  id: "r1",
  title: "Cook",
  clientName: null,
  requiredSubmissionFields: [],
  location: "Pune",
  salaryMinPaise: null,
  salaryMaxPaise: null,
  salaryBasis: "MONTHLY_CTC",
  description: null,
  prescreenQuestions: [],
  requiredCustomFields: [],
  clientFields: [
    { id: "c1", label: "Shift", type: "TEXT", options: [], required: true },
    { id: "c2", label: "Own bike?", type: "CHOICE", options: ["Yes", "No"], required: false },
  ],
  jdFile: null,
  myResponse: null,
};
const show = () => <PutForwardDialog submission={{ id: "cand-1", name: "Deepa" } as VendorSubmission} onOpenChange={vi.fn()} />;

async function chooseJob() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: /Requirement/ }));
  await user.click(await screen.findByRole("option", { name: "Cook · Pune" }));
  return user;
}

beforeEach(() => {
  installDomPolyfills();
  mocks.items = [job];
  mocks.mutate.mockReset();
});
afterEach(cleanup);

describe("PutForwardDialog client questions (T-2457a, D-22502)", () => {
  it("asks them, required ones starred, holds a blank one back by name, then sends the answers", async () => {
    render(show());
    expect(screen.queryByText("This client asks")).toBeNull();
    const user = await chooseJob();
    expect(document.querySelector('label[for="vendor-client-field-c1"]')?.textContent).toContain("*");
    expect(document.querySelector('label[for="vendor-client-field-c2"]')?.textContent).not.toContain("*");
    // Not marked before the first try.
    expect(screen.queryByText('Answer "Shift".')).toBeNull();
    await user.click(screen.getByRole("button", { name: "Put forward" }));
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('Answer "Shift".')).toBeTruthy();
    const input = screen.getByLabelText(/Shift/);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await user.type(input, " Night ");
    expect(screen.queryByText('Answer "Shift".')).toBeNull();
    await user.click(screen.getByRole("button", { name: "Put forward" }));
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ id: "cand-1", requirement: { id: "r1", answers: [], clientFieldAnswers: { c1: "Night" } } });
  });

  it("asks a question staff added since the job was chosen, once the live list has it", async () => {
    mocks.items = [{ ...job, clientFields: [] }];
    const { rerender } = render(show());
    const user = await chooseJob();
    expect(screen.queryByText("This client asks")).toBeNull();
    mocks.items = [job];
    rerender(show());
    await waitFor(() => expect(screen.getByLabelText(/Shift/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Put forward" }));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("a job whose client asks nothing is sent without the key", async () => {
    mocks.items = [{ ...job, clientFields: [] }];
    render(show());
    const user = await chooseJob();
    await user.click(screen.getByRole("button", { name: "Put forward" }));
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ id: "cand-1", requirement: { id: "r1", answers: [] } });
  });
});
