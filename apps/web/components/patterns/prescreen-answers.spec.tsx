// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstUnanswered, PrescreenAnswers, type PrescreenQuestion } from "./prescreen-answers";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

const Q = (id: string, type: string, text: string, mandatory: boolean) => ({ id, type, text, mandatory }) as unknown as PrescreenQuestion;
const QUESTIONS = [Q("q1", "YES_NO", "Can you relocate?", true), Q("q2", "NUMBER", "Notice period in days", false), Q("q3", "TEXT", "Current city", true)];

beforeEach(() => {
  api.GET.mockReset();
});
afterEach(cleanup);

function setup(props: { requirementId?: string | null; answers?: Record<string, string>; showErrors?: boolean } = {}) {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PrescreenAnswers requirementId={props.requirementId === undefined ? "r1" : props.requirementId} answers={props.answers ?? {}} onChange={onChange} showErrors={props.showErrors ?? false} />
    </QueryClientProvider>,
  );
  return { onChange, user: userEvent.setup() };
}

describe("firstUnanswered", () => {
  it("finds the first mandatory question left blank", () => {
    expect(firstUnanswered(QUESTIONS, { q1: "YES" })?.id).toBe("q3");
  });

  it("treats whitespace as blank and ignores optional questions", () => {
    expect(firstUnanswered(QUESTIONS, { q1: "NO", q3: "  " })?.id).toBe("q3");
    expect(firstUnanswered(QUESTIONS, { q1: "NO", q3: "Pune" })).toBeNull();
  });
});

describe("PrescreenAnswers", () => {
  it("renders nothing and asks nothing until a requirement is chosen", () => {
    setup({ requirementId: null });
    expect(api.GET).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("renders nothing for a requirement with no questions", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    setup();
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    expect(screen.queryByText("Pre-screening")).toBeNull();
  });

  it("shows a load error", async () => {
    api.GET.mockResolvedValue(fail(500, "Could not load questions"));
    setup();
    expect(await screen.findByText("Could not load questions")).toBeTruthy();
  });

  it("renders an input per question type and records answers", async () => {
    api.GET.mockResolvedValue(ok({ items: QUESTIONS }));
    const { onChange, user } = setup({ answers: { q3: "Pune" } });
    expect(await screen.findByText("Pre-screening")).toBeTruthy();
    await user.click(screen.getByLabelText("Yes"));
    expect(onChange).toHaveBeenLastCalledWith({ q3: "Pune", q1: "YES" });
    await user.type(screen.getByLabelText(/Notice period in days/), "3");
    expect(onChange).toHaveBeenLastCalledWith({ q3: "Pune", q2: "3" });
    expect((screen.getByLabelText(/Notice period in days/) as HTMLInputElement).type).toBe("number");
    expect((screen.getByLabelText(/Current city/) as HTMLInputElement).value).toBe("Pune");
  });

  it("shows the chosen yes or no", async () => {
    api.GET.mockResolvedValue(ok({ items: [QUESTIONS[0]] }));
    setup({ answers: { q1: "NO" } });
    await screen.findByText("Pre-screening");
    expect((screen.getByLabelText("No") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Yes") as HTMLInputElement).checked).toBe(false);
  });

  it("marks blank mandatory questions after a submit attempt, and only those", async () => {
    api.GET.mockResolvedValue(ok({ items: QUESTIONS }));
    setup({ showErrors: true, answers: { q3: "Pune" } });
    await screen.findByText("Pre-screening");
    expect(screen.getAllByText("Answer this question.").length).toBe(1);
  });

  it("does not mark anything before a submit attempt", async () => {
    api.GET.mockResolvedValue(ok({ items: QUESTIONS }));
    setup();
    await screen.findByText("Pre-screening");
    expect(screen.queryByText("Answer this question.")).toBeNull();
  });
});
