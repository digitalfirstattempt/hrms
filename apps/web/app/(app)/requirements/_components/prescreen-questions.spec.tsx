// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PrescreenQuestions } from "./prescreen-questions";

const queries = vi.hoisted(() => ({
  useCreatePrescreenQuestion: vi.fn(),
  useUpdatePrescreenQuestion: vi.fn(),
  useArchivePrescreenQuestion: vi.fn(),
}));
const answers = vi.hoisted(() => ({ usePrescreenQuestions: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => queries);
vi.mock("@/components/patterns/prescreen-answers", () => answers);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const create = vi.fn();
const update = vi.fn();
const archive = vi.fn();
type Cbs = { onSuccess?: () => void; onError?: (e: unknown) => void };

const question = (over: Record<string, unknown> = {}) => ({
  id: "q1",
  text: "Can you work night shifts?",
  type: "YES_NO",
  mandatory: false,
  knockout: false,
  expectedYes: null,
  minNumber: null,
  score: 0,
  ...over,
});

type Over = {
  role?: string;
  canEdit?: boolean;
  items?: unknown[];
  total?: number;
  error?: unknown;
  loading?: boolean;
  createError?: unknown;
  updateError?: unknown;
  createPending?: boolean;
  archivePending?: boolean;
};

function setup(over: Over = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: over.role ?? "MANAGER" });
  const items = over.items ?? [];
  answers.usePrescreenQuestions.mockReturnValue({
    data: over.loading || over.error ? undefined : { items, total: over.total ?? items.length, page: 1, pageSize: 20 },
    error: over.error ?? null,
  });
  queries.useCreatePrescreenQuestion.mockReturnValue({ mutate: create, isPending: over.createPending ?? false, error: over.createError ?? null });
  queries.useUpdatePrescreenQuestion.mockReturnValue({ mutate: update, isPending: false, error: over.updateError ?? null });
  queries.useArchivePrescreenQuestion.mockReturnValue({ mutate: archive, isPending: over.archivePending ?? false });
  render(<PrescreenQuestions requirementId="r1" canEdit={over.canEdit ?? true} />);
  return userEvent.setup();
}

async function pick(user: ReturnType<typeof userEvent.setup>, trigger: RegExp | string, option: string) {
  await user.click(screen.getByRole("combobox", { name: trigger }));
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  installDomPolyfills();
  create.mockReset();
  update.mockReset();
  archive.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("Pre-screening questions list", () => {
  it("shows a loading skeleton", () => {
    setup({ loading: true });
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("No questions yet.")).toBeNull();
  });

  it("shows the API's message when the questions cannot load", () => {
    setup({ error: new ApiError(500, ["Questions are down."]) });
    expect(screen.getByText("Questions are down.")).toBeTruthy();
  });

  it("says there are no questions yet", () => {
    setup();
    expect(screen.getByText("No questions yet.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Pre-screening questions/ }).textContent).toContain("(0)");
  });

  it("shows the answer key to a Manager", () => {
    setup({
      items: [
        question({ mandatory: true, knockout: true, expectedYes: true, score: 10 }),
        question({ id: "q2", text: "Years of experience?", type: "NUMBER", minNumber: 3 }),
        question({ id: "q3", text: "Anything else?", type: "TEXT", expectedYes: false }),
      ],
    });
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByText("Knockout")).toBeTruthy();
    expect(screen.getByText("Expected: Yes")).toBeTruthy();
    expect(screen.getByText("10 points")).toBeTruthy();
    expect(screen.getByText("Minimum: 3")).toBeTruthy();
    expect(screen.getByText("Expected: No")).toBeTruthy();
  });

  it("hides the answer key from a Recruiter but still shows the question and its flags", () => {
    setup({ role: "RECRUITER", items: [question({ mandatory: true, expectedYes: true, score: 10 })] });
    expect(screen.getByText("Can you work night shifts?")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.queryByText("Expected: Yes")).toBeNull();
    expect(screen.queryByText("10 points")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  });

  it("shows a Team Lead the key but no edit buttons", () => {
    setup({ role: "TL", items: [question({ expectedYes: true })] });
    expect(screen.getByText("Expected: Yes")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive / })).toBeNull();
  });

  it("hides edit controls when the requirement cannot be edited", () => {
    setup({ canEdit: false, items: [question()] });
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  });

  it("replaces Add question with a note at the 20 question limit", () => {
    setup({ items: [question()], total: 20 });
    expect(screen.getByText("A requirement can have at most 20 questions.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
  });
});

describe("Archiving a question", () => {
  it("confirms, archives and toasts", async () => {
    archive.mockImplementation((_id: string, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ items: [question()] });
    await user.click(screen.getByRole("button", { name: "Archive Can you work night shifts?" }));
    expect(screen.getByRole("heading", { name: "Archive this question?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive question" }));
    expect(archive.mock.calls[0]?.[0]).toBe("q1");
    expect(toast.success).toHaveBeenCalledWith("Question archived.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's message when archiving fails and keeps the dialog", async () => {
    archive.mockImplementation((_id: string, cbs: Cbs) => cbs.onError?.(new ApiError(404, ["Question not found."])));
    const user = setup({ items: [question()] });
    await user.click(screen.getByRole("button", { name: "Archive Can you work night shifts?" }));
    await user.click(screen.getByRole("button", { name: "Archive question" }));
    expect(toast.error).toHaveBeenCalledWith("Question not found.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("cancels without archiving", async () => {
    const user = setup({ items: [question()] });
    await user.click(screen.getByRole("button", { name: "Archive Can you work night shifts?" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Adding a question", () => {
  it("adds a yes or no question with a passing answer, points and flags", async () => {
    create.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    expect(screen.getByRole("heading", { name: "Add question" })).toBeTruthy();
    await user.type(screen.getByLabelText(/^Question/), "  Can you relocate?  ");
    await pick(user, /Passing answer/, "Yes");
    await user.clear(screen.getByLabelText(/Points when it passes/));
    await user.type(screen.getByLabelText(/Points when it passes/), "15");
    await user.click(screen.getByRole("checkbox", { name: /Required/ }));
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[0]?.[0]).toEqual({
      text: "Can you relocate?",
      type: "YES_NO",
      mandatory: true,
      knockout: false,
      expectedYes: true,
      minNumber: null,
      score: 15,
    });
    expect(toast.success).toHaveBeenCalledWith("Question added.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends no expected answer for Any answer, and a No when chosen", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    await user.type(screen.getByLabelText(/^Question/), "Do you own a bike?");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ expectedYes: null, score: 0, mandatory: false });
    await pick(user, /Passing answer/, "No");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[1]?.[0]).toMatchObject({ expectedYes: false });
    await pick(user, /Passing answer/, "Any answer");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[2]?.[0]).toMatchObject({ expectedYes: null });
  });

  it("adds a number question with a lowest passing number", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    await user.type(screen.getByLabelText(/^Question/), "Years of experience?");
    await pick(user, /Answered as/, "Number");
    expect(screen.queryByRole("combobox", { name: /Passing answer/ })).toBeNull();
    await user.type(screen.getByLabelText(/Lowest passing number/), "3");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ type: "NUMBER", minNumber: 3, expectedYes: null });
  });

  it("sends no minimum when the number is left empty, and none for a text question", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    await user.type(screen.getByLabelText(/^Question/), "Years of experience?");
    await pick(user, /Answered as/, "Number");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ type: "NUMBER", minNumber: null });
    await pick(user, /Answered as/, "Text");
    expect(screen.queryByLabelText(/Lowest passing number/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[1]?.[0]).toMatchObject({ type: "TEXT", minNumber: null, expectedYes: null });
  });

  it("makes a knockout question required and locks the Required box", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    await user.type(screen.getByLabelText(/^Question/), "Do you have a licence?");
    await user.click(screen.getByRole("checkbox", { name: /Knockout/ }));
    const required = screen.getByRole("checkbox", { name: /Required/ }) as HTMLInputElement;
    expect(required.checked).toBe(true);
    expect(required.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ knockout: true, mandatory: true });
  });

  it("will not submit without a question text", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add question" }));
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(create).not.toHaveBeenCalled();
  });

  it("shows the API's validation sentence next to the form", async () => {
    const user = setup({ createError: new ApiError(409, ["A question with that text already exists."]) });
    await user.click(screen.getByRole("button", { name: "Add question" }));
    expect(screen.getByText("A question with that text already exists.")).toBeTruthy();
  });

  it("shows Saving while the request runs and cancels without saving", async () => {
    const user = setup({ createPending: true });
    await user.click(screen.getByRole("button", { name: "Add question" }));
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Editing a question", () => {
  it("fills the form from the question, locks the type and updates", async () => {
    update.mockImplementation((_arg: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ items: [question({ expectedYes: true, score: 5, mandatory: true })] });
    await user.click(screen.getByRole("button", { name: "Edit Can you work night shifts?" }));
    expect(screen.getByRole("heading", { name: "Edit question" })).toBeTruthy();
    expect((screen.getByLabelText(/^Question/) as HTMLInputElement).value).toBe("Can you work night shifts?");
    expect(screen.getByText("The type cannot change once the question is added.")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Answered as/ }).hasAttribute("disabled")).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Required/ }) as HTMLInputElement).checked).toBe(true);
    await user.clear(screen.getByLabelText(/^Question/));
    await user.type(screen.getByLabelText(/^Question/), "Can you work weekends?");
    await pick(user, /Passing answer/, "No");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(update.mock.calls[0]?.[0]).toEqual({
      id: "q1",
      body: { text: "Can you work weekends?", mandatory: true, knockout: false, expectedYes: false, minNumber: null, score: 5 },
    });
    expect(toast.success).toHaveBeenCalledWith("Question updated.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts a No-passing question and a number question from their saved values", async () => {
    const user = setup({
      items: [question({ expectedYes: false, knockout: true }), question({ id: "q2", text: "Years?", type: "NUMBER", minNumber: 2 })],
    });
    await user.click(screen.getByRole("button", { name: "Edit Can you work night shifts?" }));
    expect(screen.getByRole("combobox", { name: /Passing answer/ }).textContent).toContain("No");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Edit Years?" }));
    expect((screen.getByLabelText(/Lowest passing number/) as HTMLInputElement).value).toBe("2");
    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(update.mock.calls[0]?.[0]).toMatchObject({ id: "q2", body: { minNumber: 2 } });
  });

  it("shows the API's error from the update", async () => {
    const user = setup({ items: [question()], updateError: new ApiError(400, ["Score needs a passing answer."]) });
    await user.click(screen.getByRole("button", { name: "Edit Can you work night shifts?" }));
    expect(screen.getByText("Score needs a passing answer.")).toBeTruthy();
  });
});
