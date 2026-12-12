// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateBulkOutcome } from "./candidate-bulk-outcome";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: mocks.post } }));
vi.mock("sonner", () => ({ toast }));
// Radix Select does not open in jsdom: a native select with the same value contract (channel first, then outcome).
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
      <option value="">Choose</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

const candidate = (id: string, name: string, code: number) => ({ id, name, code }) as unknown as Candidate;
const ROWS = [candidate("c1", "Deepa One", 1), candidate("c2", "Deepa Two", 2), candidate("c3", "Deepa Three", 3)];

const ok = (data: unknown) => ({ data, error: undefined, response: new Response(null, { status: 200 }) });
const refuse = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: new Response(null, { status }) });
const result = (errors: Record<string, string | null>) => {
  const results = Object.entries(errors).map(([candidateId, error]) => ({ candidateId, error }));
  const logged = results.filter((r) => r.error === null).length;
  return { logged, failed: results.length - logged, results };
};

function setup(candidates: readonly Candidate[] = ROWS) {
  const onLogged = vi.fn();
  const onOpenChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CandidateBulkOutcome candidates={candidates} onOpenChange={onOpenChange} onLogged={onLogged} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), onLogged, onOpenChange };
}

async function fill(user: ReturnType<typeof userEvent.setup>, outcome = "NO_RESPONSE", note = "Rang twice") {
  const [, outcomeSelect] = screen.getAllByRole("combobox");
  await user.selectOptions(outcomeSelect, outcome);
  if (note) await user.type(screen.getByLabelText(/Reason/), note);
}

beforeEach(() => {
  installDomPolyfills();
  mocks.post.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("Log outcome dialog (T-2458)", () => {
  it("is closed with no candidates", () => {
    setup([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers only the bulk outcomes, labelled from the shared list", () => {
    setup();
    const [, outcomeSelect] = screen.getAllByRole("combobox");
    const labels = Array.from((outcomeSelect as HTMLSelectElement).options).map((o) => o.textContent);
    expect(labels).toEqual(["Choose", "No response", "Not connected", "Call back later", "Not interested", "Connected"]);
  });

  it("waits for an outcome and a reason before it can send", async () => {
    const { user } = setup();
    const send = screen.getByRole("button", { name: "Log for 3 candidates" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await fill(user, "NO_RESPONSE", "");
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), "   ");
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), "Rang");
    expect(send.disabled).toBe(false);
  });

  it("sends one request for every ticked candidate, then closes with a toast", async () => {
    mocks.post.mockResolvedValue(ok(result({ c1: null, c2: null, c3: null })));
    const { user, onLogged, onOpenChange } = setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Log for 3 candidates" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/candidate-contacts/bulk", {
      body: { candidateIds: ["c1", "c2", "c3"], channel: "CALL", outcome: "NO_RESPONSE", note: "Rang twice" },
    });
    expect(onLogged).toHaveBeenCalledWith(ROWS);
    expect(toast.success).toHaveBeenCalledWith("3 candidates logged as No response.");
  });

  it("keeps the refused ones with the API's sentence, and sends only them again", async () => {
    mocks.post
      .mockResolvedValueOnce(ok(result({ c1: null, c2: "This candidate is in a live pipeline. Work them through their requirement.", c3: null })))
      .mockResolvedValueOnce(ok(result({ c2: null })));
    const { user, onLogged, onOpenChange } = setup();
    await fill(user, "NOT_INTERESTED", "Not looking");
    await user.click(screen.getByRole("button", { name: "Log for 3 candidates" }));
    expect(await screen.findByText("1 candidate not logged")).toBeTruthy();
    expect(screen.getByText("This candidate is in a live pipeline. Work them through their requirement.")).toBeTruthy();
    expect(onLogged).toHaveBeenCalledWith([ROWS[0], ROWS[2]]);
    expect(toast.success).toHaveBeenCalledWith("2 candidates logged as Not interested.");
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Log for 1 candidate" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.post).toHaveBeenLastCalledWith("/candidate-contacts/bulk", expect.objectContaining({ body: expect.objectContaining({ candidateIds: ["c2"] }) }));
  });

  it("shows no toast when every candidate is refused", async () => {
    mocks.post.mockResolvedValue(ok(result({ c1: "This candidate was not found." })));
    const { user, onLogged } = setup([ROWS[0]]);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Log for 1 candidate" }));
    expect(await screen.findByText("This candidate was not found.")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
    expect(onLogged).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the whole request is refused", async () => {
    mocks.post.mockResolvedValue(refuse(400, "Log a contact for at most 100 candidates at once."));
    const { user, onOpenChange } = setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Log for 3 candidates" }));
    expect(await screen.findByText("Log a contact for at most 100 candidates at once.")).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("asks to untick past the cap and does not send", async () => {
    const many = Array.from({ length: 101 }, (_, i) => candidate(`c${i}`, `Deepa ${i}`, i));
    const { user } = setup(many);
    expect(screen.getByText("Log an outcome for at most 100 candidates at once. Untick 1.")).toBeTruthy();
    await fill(user);
    expect((screen.getByRole("button", { name: "Log for 101 candidates" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
