// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubmissionPicker } from "./submission-picker";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const SUBMISSIONS = [
  { id: "s1", stage: "SUBMITTED", candidate: { name: "Deepa Rao" }, requirement: { title: "Accountant", client: { name: "Deepa Textiles" } } },
  { id: "s2", stage: "SUBMITTED", candidate: { name: "Deepa Nair" }, requirement: { title: "Analyst", client: { name: "Deepa Foods" } } },
];

beforeEach(() => {
  api.GET.mockReset();
});
afterEach(cleanup);

function setup(props: Partial<React.ComponentProps<typeof SubmissionPicker>> = {}) {
  const onChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SubmissionPicker id="sub" value="" onChange={onChange} {...props} />
    </QueryClientProvider>,
  );
  return { onChange, user: userEvent.setup() };
}

describe("SubmissionPicker", () => {
  it("shows Loading, then the candidates with job and client, and picks one", async () => {
    api.GET.mockResolvedValue(ok({ items: SUBMISSIONS }));
    const { onChange, user } = setup();
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(await screen.findByText("Deepa Rao")).toBeTruthy();
    expect(screen.getByText("Accountant · Deepa Textiles")).toBeTruthy();
    await user.click(screen.getByText("Deepa Nair"));
    expect(onChange).toHaveBeenCalledWith("s2");
  });

  it("marks the chosen candidate", async () => {
    api.GET.mockResolvedValue(ok({ items: SUBMISSIONS }));
    setup({ value: "s1" });
    await screen.findByText("Deepa Rao");
    const buttons = screen.getAllByRole("button");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("false");
  });

  it("searches by the typed text and narrows to one stage", async () => {
    api.GET.mockResolvedValue(ok({ items: SUBMISSIONS }));
    const { user } = setup({ stage: "INTERVIEW" as never });
    await screen.findByText("Deepa Rao");
    await user.type(screen.getByPlaceholderText("Search candidate, job or client"), "Dee");
    await waitFor(() => expect(api.GET).toHaveBeenLastCalledWith("/submissions", { params: { query: { stage: "INTERVIEW", q: "Dee", page: 1, pageSize: 6 } } }));
  });

  it("says when nothing matches", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    setup();
    expect(await screen.findByText("No candidates found.")).toBeTruthy();
  });

  it("says when the list cannot load", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "x" }, response: { ok: false, status: 500 } });
    setup();
    expect(await screen.findByText("Could not load candidates. Try again.")).toBeTruthy();
  });

  it("marks the search box invalid when the field has an error", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    setup({ error: "Pick a candidate." });
    expect(screen.getByPlaceholderText("Search candidate, job or client").getAttribute("aria-invalid")).toBe("true");
  });
});
