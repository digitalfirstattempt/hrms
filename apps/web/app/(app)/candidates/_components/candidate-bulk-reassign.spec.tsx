// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorMessage } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers } from "@/lib/testing/paged-picker";
import { CandidateBulkReassign } from "./candidate-bulk-reassign";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({ post: vi.fn(), useReassignOptions: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: mocks.post } }));
vi.mock("sonner", () => ({ toast }));
// The real bulk hook runs (assignEach over the mocked API); only the options read is stubbed.
vi.mock("./queries", async (original) => ({
  ...(await original<typeof import("./queries")>()),
  useReassignOptions: mocks.useReassignOptions,
}));

const candidate = (id: string, name: string, code: number) => ({ id, name, code }) as unknown as Candidate;
const ROWS = [candidate("c1", "Deepa One", 1), candidate("c2", "Deepa Two", 2), candidate("c3", "Deepa Three", 3)];
const OPTIONS = [{ id: "r1", name: "Deepa Recruiter", role: "RECRUITER" }];

/** `openapi-fetch`'s answer: data on 2xx, the error body otherwise. */
const ok = (id: string) => ({ data: { id, code: 1, owner: { id: "r1", name: "Deepa Recruiter" } }, error: undefined, response: new Response(null, { status: 200 }) });
const refuse = (status: number, code: string, message: string) => ({ data: undefined, error: { statusCode: status, code, message }, response: new Response(null, { status }) });

function setup(candidates: readonly Candidate[] = ROWS) {
  const onReassigned = vi.fn();
  const onOpenChange = vi.fn();
  mocks.useReassignOptions.mockReturnValue({ data: { pages: [{ items: OPTIONS }] }, error: null, isPending: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CandidateBulkReassign candidates={candidates} onOpenChange={onOpenChange} onReassigned={onReassigned} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), onReassigned, onOpenChange };
}

async function pickAndSubmit(user: ReturnType<typeof userEvent.setup>, label: string) {
  openPickers();
  await user.click(screen.getByText("Deepa Recruiter"));
  await user.click(screen.getByRole("button", { name: label }));
}

beforeEach(() => {
  installDomPolyfills();
  mocks.post.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("Bulk reassign dialog (T-2446b)", () => {
  it("feeds the picker from the first ticked candidate's options", () => {
    setup();
    expect(mocks.useReassignOptions).toHaveBeenLastCalledWith("c1", "", true);
    expect(screen.getByText("Reassign 3 candidates", { selector: "h2" })).toBeTruthy();
  });

  it("keeps the submit off until someone is picked", () => {
    setup();
    expect((screen.getByRole("button", { name: "Reassign 3 candidates" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("posts the single-row reassign once per ticked candidate, in order, and closes when all went", async () => {
    mocks.post.mockImplementation((_path: string, init: { params: { path: { candidateId: string } } }) => Promise.resolve(ok(init.params.path.candidateId)));
    const { user, onReassigned, onOpenChange } = setup();
    await pickAndSubmit(user, "Reassign 3 candidates");
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.post).toHaveBeenCalledTimes(3);
    expect(mocks.post.mock.calls.map((c) => [c[0], c[1].params.path.candidateId, c[1].body])).toEqual([
      ["/candidates/{candidateId}/reassign", "c1", { ownerId: "r1" }],
      ["/candidates/{candidateId}/reassign", "c2", { ownerId: "r1" }],
      ["/candidates/{candidateId}/reassign", "c3", { ownerId: "r1" }],
    ]);
    expect(onReassigned).toHaveBeenCalledWith(ROWS);
    expect(toast.success).toHaveBeenCalledWith("3 candidates reassigned to Deepa Recruiter.");
  });

  it("names each refused candidate with the API's sentence and still reassigns the rest", async () => {
    mocks.post
      .mockResolvedValueOnce(ok("c1"))
      .mockResolvedValueOnce(refuse(400, "REASSIGN_SAME_OWNER", "This person already owns the candidate."))
      .mockResolvedValueOnce(refuse(409, "REASSIGN_OWNER_MOVED", "Someone else reassigned this candidate just now. Reload and try again."));
    const { user, onReassigned, onOpenChange } = setup();
    await pickAndSubmit(user, "Reassign 3 candidates");
    expect(await screen.findByText("2 candidates not reassigned")).toBeTruthy();
    expect(screen.getByText("This person already owns the candidate.")).toBeTruthy();
    expect(screen.getByText("Someone else reassigned this candidate just now. Reload and try again.")).toBeTruthy();
    expect(screen.getByText("Deepa Two")).toBeTruthy();
    expect(screen.getByText("Deepa Three")).toBeTruthy();
    expect(onReassigned).toHaveBeenCalledWith([ROWS[0]]);
    expect(toast.success).toHaveBeenCalledWith("1 candidate reassigned to Deepa Recruiter.");
    expect(onOpenChange).not.toHaveBeenCalled();
    // A second try sends only the refused ones.
    expect(screen.getByRole("button", { name: "Reassign 2 candidates" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("lists a 404 (out of scope or archived) as a refusal too", async () => {
    mocks.post.mockResolvedValueOnce(refuse(404, "NOT_FOUND", "This candidate was not found."));
    const { user, onReassigned } = setup([ROWS[0]]);
    await pickAndSubmit(user, "Reassign 1 candidate");
    expect(await screen.findByText("1 candidate not reassigned")).toBeTruthy();
    expect(screen.getByText("This candidate was not found.")).toBeTruthy();
    expect(onReassigned).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("stops on a 403 and says how many went through, keeping the rest to send again", async () => {
    mocks.post.mockResolvedValueOnce(ok("c1")).mockResolvedValueOnce(refuse(403, "FORBIDDEN", "You do not have permission to do this."));
    const { user, onReassigned } = setup();
    await pickAndSubmit(user, "Reassign 3 candidates");
    expect(await screen.findByText(/1 of 3 assigned\./)).toBeTruthy();
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(onReassigned).toHaveBeenCalledWith([ROWS[0]]);
    expect(screen.getByRole("button", { name: "Reassign 2 candidates" })).toBeTruthy();
  });

  it("stops on a network failure before anything went, and reassigns nothing", async () => {
    mocks.post.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user, onReassigned } = setup();
    await pickAndSubmit(user, "Reassign 3 candidates");
    expect(await screen.findByText(errorMessage(new TypeError("Failed to fetch")))).toBeTruthy();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Reassign 3 candidates" })).toBeTruthy();
    expect(onReassigned).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("renders nothing when no candidates are ticked", () => {
    setup([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
