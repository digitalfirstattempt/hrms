// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers } from "@/lib/testing/paged-picker";
import { CandidateReassign } from "./candidate-reassign";

const queries = vi.hoisted(() => ({
  useReassignOptions: vi.fn(),
  useReassignCandidate: vi.fn(),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();
const reset = vi.fn();
const OPTIONS = [
  { id: "r1", name: "Deepa Recruiter", role: "RECRUITER" },
  { id: "t1", name: "Deepa Lead", role: "TL" },
];

function setup(role: string, mutation: { isPending?: boolean; error?: unknown } = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  queries.useReassignOptions.mockReturnValue({ data: { pages: [{ items: OPTIONS }] }, error: null, isPending: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() });
  queries.useReassignCandidate.mockReturnValue({ mutate, reset, isPending: mutation.isPending ?? false, error: mutation.error ?? null });
  render(<CandidateReassign candidateId="c1" name="Deepa" ownerName="Deepa Owner" />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  reset.mockReset();
  toast.success.mockReset();
  queries.useReassignOptions.mockReset();
});
afterEach(cleanup);

describe("Reassign on the candidate detail", () => {
  it.each(["TL", "RECRUITER", "ACCOUNTS"])("is hidden from a %s, who never asks for the options", (role) => {
    setup(role);
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
    expect(queries.useReassignOptions).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER"])("shows a %s the Reassign button, and asks for options only once the dialog opens", async (role) => {
    const user = setup(role);
    expect(queries.useReassignOptions).toHaveBeenLastCalledWith("c1", "", false);
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    expect(queries.useReassignOptions).toHaveBeenLastCalledWith("c1", "", true);
    expect(screen.getByText("Owned by Deepa Owner now. The new owner works the candidate from here on; the change is logged.")).toBeTruthy();
  });

  it("lists exactly the people the API offers, with their role", async () => {
    const user = setup("MANAGER");
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    openPickers();
    expect(screen.getByText("Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("Deepa Lead")).toBeTruthy();
    expect(screen.getByText("Recruiter")).toBeTruthy();
    expect(screen.getByText("Team Lead")).toBeTruthy();
  });

  it("keeps the submit off until someone is picked, then sends their id", async () => {
    const user = setup("BOSS");
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    const submit = screen.getByRole("button", { name: "Reassign candidate" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    openPickers();
    await user.click(screen.getByText("Deepa Lead"));
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await user.click(submit);
    expect(mutate).toHaveBeenCalledWith({ id: "c1", ownerId: "t1" }, expect.objectContaining({ onSuccess: expect.any(Function) }));
    const { onSuccess } = mutate.mock.calls[0][1] as { onSuccess: (saved: { owner: { name: string } }) => void };
    onSuccess({ owner: { name: "Deepa Lead" } });
    expect(toast.success).toHaveBeenCalledWith("Deepa reassigned to Deepa Lead.");
  });

  it("shows the API's refusal in the dialog", async () => {
    const error = new ApiError(400, ["Choose an active Manager, Team Lead or Recruiter you may hand candidates to."], "REASSIGN_TARGET_INVALID");
    const user = setup("MANAGER", { error });
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    expect(screen.getByText("Choose an active Manager, Team Lead or Recruiter you may hand candidates to.")).toBeTruthy();
  });

  it("disables the submit while the request runs", async () => {
    const user = setup("BOSS", { isPending: true });
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    expect((screen.getByRole("button", { name: "Reassigning…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an empty hint when the API offers no one", async () => {
    const user = setup("MANAGER");
    queries.useReassignOptions.mockReturnValue({ data: { pages: [{ items: [] }] }, error: null, isPending: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() });
    await user.click(screen.getByRole("button", { name: "Reassign" }));
    openPickers();
    expect(screen.getByText("No one you can hand this candidate to matches.")).toBeTruthy();
  });
});
