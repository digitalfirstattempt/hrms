// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateFormSheet } from "./candidate-form-sheet";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({ calls: [] as { kind: string; input: Record<string, unknown> }[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: [] } }) }));
vi.mock("./queries", () => {
  const mutation = (kind: string) => () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: (saved: unknown) => void }) => {
      mocks.calls.push({ kind, input });
      options.onSuccess({ id: "c1", name: "Deepa" });
    },
    error: null,
    isPending: false,
  });
  return {
    useCreateCandidate: mutation("create"),
    useUpdateCandidate: mutation("update"),
    useUploadResume: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useParseResume: () => ({ mutate: vi.fn(), isPending: false }),
    useCheckDuplicates: () => ({ mutate: vi.fn() }),
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.calls = [];
});
afterEach(cleanup);

// A stand-in for an address saved before the shared rule (T-2441a).
const stored = {
  id: "c1",
  name: "Deepa",
  phone: "9876543210",
  email: "deepa@example",
  gender: null,
  source: null,
  experienceMonths: null,
  ownsTwoWheeler: null,
  customFields: {},
  vendor: null,
  resume: null,
} as unknown as Candidate;

const open = (candidate: Candidate | null) => render(<CandidateFormSheet candidate={candidate} open onOpenChange={() => undefined} onSaved={() => undefined} />);
const replace = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, value: string) => {
  await user.clear(screen.getByLabelText(label));
  if (value) await user.type(screen.getByLabelText(label), value);
};

describe("CandidateFormSheet phone and email (T-2441a)", () => {
  it("leaves an unchanged stored phone and email out on edit and saves", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /Current company/, "Deepa Pvt Ltd");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByText(EMAIL_MESSAGE)).toBeNull();
    expect(mocks.calls).toHaveLength(1);
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("phone");
    expect(body.currentCompany).toBe("Deepa Pvt Ltd");
  });

  it("checks a changed email on edit and sends it once valid", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /^Email/, "deepa@example.c");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
    await replace(user, /^Email/, "deepa@example.test");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body.email).toBe("deepa@example.test");
    expect(body).not.toHaveProperty("phone");
  });

  it("refuses a bad mobile on add with the shared sentence", async () => {
    const user = userEvent.setup();
    open(null);
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile number/), "5876543210");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
  });

  it("sends phone and email on add", async () => {
    const user = userEvent.setup();
    open(null);
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile number/), "98765 43210");
    await user.type(screen.getByLabelText(/^Email/), "deepa@example.test");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(mocks.calls[0]).toMatchObject({ kind: "create", input: { phone: "98765 43210", email: "deepa@example.test" } });
  });
});
