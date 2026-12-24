// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";

type Field = { id: string; label: string; type: "TEXT" | "NUMBER"; options: string[]; hint: string | null; hiddenFromRoles: string[]; requiredAtSubmission: boolean };

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  error: null as unknown,
  fields: [] as Field[],
  asked: [] as { id: string; label: string; type: "TEXT"; required: boolean; options: string[] }[],
  otherAsked: [] as { id: string; label: string; type: "TEXT"; required: boolean; options: string[] }[],
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("../../_components/queries", () => ({
  useConvertAndSubmitApplication: () => ({ mutate: mocks.mutate, isPending: false, error: mocks.error }),
}));
// The applied job is read for its client's questions (T-2519).
vi.mock("../../../requirements/_components/queries", () => ({
  useRequirement: () => ({ data: { client: { submissionCustomFields: mocks.asked } }, error: null }),
}));
vi.mock("@/lib/candidate-fields", () => ({
  useCandidateFields: () => ({ data: { items: mocks.fields }, isPending: false }),
}));
// The requirement picker is covered in its own spec: here it offers one other job and the job applied for.
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: ({ onSelect }: { onSelect: (o: { id: string; title: string; detail: string; clientFields?: unknown[] }) => void }) => (
    <div>
      <button type="button" onClick={() => onSelect({ id: "r-2", title: "Accountant", detail: "REQ-0008 · Deepa Foods", clientFields: mocks.otherAsked })}>
        Choose Accountant
      </button>
      <button type="button" onClick={() => onSelect({ id: "r-1", title: "Telecaller", detail: "REQ-0003 · Deepa Textiles" })}>
        Choose Telecaller
      </button>
    </div>
  ),
}));
// No pre-screening questions on this job: the questions themselves are covered in prescreen-answers.
vi.mock("@/components/patterns/prescreen-answers", () => ({
  usePrescreenQuestions: () => ({ data: { items: [] } }),
  firstUnanswered: () => null,
  PrescreenAnswers: () => null,
}));

import { PutForwardDialog } from "./put-forward-dialog";

const row = {
  id: "app-1",
  name: "Deepa",
  requirement: { id: "r-1", code: 3, title: "Telecaller" },
} as Parameters<typeof PutForwardDialog>[0]["row"];

const field = (id: string, label: string, type: Field["type"], requiredAtSubmission: boolean): Field => ({
  id,
  label,
  type,
  options: [],
  hint: null,
  hiddenFromRoles: [],
  requiredAtSubmission,
});

async function fillAndSend(extra?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
  const user = userEvent.setup();
  render(<PutForwardDialog row={row} open onOpenChange={() => {}} />);
  await user.click(screen.getByRole("combobox", { name: /How you reached them/ }));
  await user.click(await screen.findByRole("option", { name: "Call" }));
  await user.click(screen.getByRole("checkbox"));
  await extra?.(user);
  await user.click(screen.getByRole("button", { name: "Make candidate and add" }));
  return user;
}

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.error = null;
  mocks.fields = [];
  mocks.asked = [];
  mocks.otherAsked = [];
});
afterEach(cleanup);

describe("Make candidate and add to job (T-2406)", () => {
  it("shows the API's sentence for a 409 in the dialog", () => {
    mocks.error = new ApiError(409, ["This phone number is already a candidate."]);
    render(<PutForwardDialog row={row} open onOpenChange={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe("This phone number is already a candidate.");
  });

  it("shows the API's sentence for a 400 that no input shows (a required field still empty)", () => {
    mocks.error = new ApiError(400, ["Fill in Qualification on the candidate before submitting."]);
    render(<PutForwardDialog row={row} open onOpenChange={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe("Fill in Qualification on the candidate before submitting.");
  });

  it("asks for only the fields required at submission and sends them as customFields", async () => {
    mocks.fields = [field("f-qual", "Qualification", "TEXT", true), field("f-lang", "Languages", "TEXT", false)];
    await fillAndSend(async (user) => {
      expect(screen.queryByLabelText(/Languages/)).toBeNull();
      await user.type(screen.getByLabelText(/Qualification/), " B.Com ");
    });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({
      id: "app-1",
      body: { interestedConfirmed: true, channel: "CALL", answers: [], customFields: { "f-qual": "B.Com" } },
    });
  });

  it("sends no customFields when the agency requires none", async () => {
    mocks.fields = [field("f-lang", "Languages", "TEXT", false)];
    await fillAndSend();
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ id: "app-1", body: { interestedConfirmed: true, channel: "CALL", answers: [] } });
  });

  it("holds the send while a required number field is not a number, naming it", async () => {
    mocks.fields = [field("f-bikes", "Bikes", "NUMBER", true)];
    await fillAndSend(async (user) => {
      await user.type(screen.getByLabelText(/Bikes/), "two");
    });
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a number for Bikes.")).toBeTruthy();
  });

  it("a 400 naming a custom field shows by its input, not twice", () => {
    mocks.fields = [field("f-qual", "Qualification", "TEXT", true)];
    mocks.error = new ApiError(400, ["Enter text for Qualification."], undefined, { "customFields.f-qual": ["Enter text for Qualification."] });
    render(<PutForwardDialog row={row} open onOpenChange={() => {}} />);
    expect(screen.getAllByText("Enter text for Qualification.")).toHaveLength(1);
  });
});

describe("the client form (T-2519)", () => {
  const ask = (id: string, label: string, required: boolean) => ({ id, label, type: "TEXT" as const, required, options: [] });

  it("asks the questions of the applied job's client and sends the answers", async () => {
    mocks.asked = [ask("q1", "Shift", true), ask("q2", "Reference by", false)];
    await fillAndSend(async (user) => user.type(screen.getByLabelText(/Shift/), " Day "));
    expect((mocks.mutate.mock.calls[0]?.[0] as { body: unknown }).body).toMatchObject({ clientFieldAnswers: { q1: "Day" } });
  });

  it("holds the send while a required question has no answer", async () => {
    mocks.asked = [ask("q1", "Shift", true)];
    await fillAndSend();
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('Answer "Shift".')).toBeTruthy();
  });

  it("sends without answers when every question is optional", async () => {
    mocks.asked = [ask("q2", "Reference by", false)];
    await fillAndSend();
    expect((mocks.mutate.mock.calls[0]?.[0] as { body: object }).body).not.toHaveProperty("clientFieldAnswers");
  });

  it("asks the other job's client instead once another job is chosen, and forgets the first answers", async () => {
    mocks.asked = [ask("q1", "Shift", true)];
    mocks.otherAsked = [ask("q9", "Notice", true)];
    await fillAndSend(async (user) => {
      await user.type(screen.getByLabelText(/Shift/), "Day");
      await user.click(screen.getByRole("button", { name: "Put forward to another job" }));
      await user.click(screen.getByRole("button", { name: "Choose Accountant" }));
      expect(screen.queryByLabelText(/Shift/)).toBeNull();
      await user.type(screen.getByLabelText(/Notice/), "30 days");
    });
    expect((mocks.mutate.mock.calls[0]?.[0] as { body: { clientFieldAnswers: unknown } }).body.clientFieldAnswers).toEqual({ q9: "30 days" });
  });
});

describe("put forward to another job (T-2473)", () => {
  it("shows the job applied for and no picker until asked", () => {
    render(<PutForwardDialog row={row} open onOpenChange={() => {}} />);
    expect(screen.getByText("REQ-0003 · Telecaller (applied for)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Choose Accountant" })).toBeNull();
  });

  it("sends another chosen job as requirementId", async () => {
    await fillAndSend(async (user) => {
      await user.click(screen.getByRole("button", { name: "Put forward to another job" }));
      await user.click(screen.getByRole("button", { name: "Choose Accountant" }));
    });
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({
      id: "app-1",
      body: { interestedConfirmed: true, channel: "CALL", answers: [], requirementId: "r-2" },
    });
  });

  it("choosing the job applied for in the picker sends no requirementId", async () => {
    await fillAndSend(async (user) => {
      await user.click(screen.getByRole("button", { name: "Put forward to another job" }));
      await user.click(screen.getByRole("button", { name: "Choose Telecaller" }));
    });
    expect(mocks.mutate.mock.calls[0]?.[0].body).not.toHaveProperty("requirementId");
  });

  it("going back to the job applied for drops the other job", async () => {
    await fillAndSend(async (user) => {
      await user.click(screen.getByRole("button", { name: "Put forward to another job" }));
      await user.click(screen.getByRole("button", { name: "Choose Accountant" }));
      await user.click(screen.getByRole("button", { name: "Use the job applied for" }));
    });
    expect(mocks.mutate.mock.calls[0]?.[0].body).not.toHaveProperty("requirementId");
  });
});

describe("answers the applicant gave (T-2511)", () => {
  it("prefill a required field; they are sent unless changed", async () => {
    mocks.fields = [field("f-product", "Product", "TEXT", true)];
    const answered = { ...row, customFields: { "f-product": "Home loans", other: "x" } };
    const user = userEvent.setup();
    render(<PutForwardDialog row={answered} open onOpenChange={() => {}} />);
    expect((screen.getByLabelText(/Product/) as HTMLInputElement).value).toBe("Home loans");
    await user.click(screen.getByRole("combobox", { name: /How you reached them/ }));
    await user.click(await screen.findByRole("option", { name: "Call" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Make candidate and add" }));
    expect((mocks.mutate.mock.calls[0]?.[0] as { body: unknown }).body).toMatchObject({ customFields: { "f-product": "Home loans" } });
    await user.clear(screen.getByLabelText(/Product/));
    await user.type(screen.getByLabelText(/Product/), "Cards");
    await user.click(screen.getByRole("button", { name: "Make candidate and add" }));
    expect((mocks.mutate.mock.calls[1]?.[0] as { body: unknown }).body).toMatchObject({ customFields: { "f-product": "Cards" } });
  });
});
