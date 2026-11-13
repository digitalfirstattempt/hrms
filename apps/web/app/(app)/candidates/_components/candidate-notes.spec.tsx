// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateNotes } from "./candidate-notes";

const queries = vi.hoisted(() => ({ useCandidateNotes: vi.fn(), useAddCandidateNote: vi.fn(), useArchiveCandidateNote: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const note = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  body: "Call after 5.",
  createdAt: "2026-11-06T10:00:00.000Z",
  author: { id: "me", name: "Deepa Me" },
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, ...over },
  error: null,
  isPending: false,
});

const add = { mutate: vi.fn(), isPending: false, error: null as unknown };
const archive = { mutate: vi.fn(), isPending: false };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  add.isPending = false;
  add.error = null;
  archive.isPending = false;
  session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
  queries.useAddCandidateNote.mockReturnValue(add);
  queries.useArchiveCandidateNote.mockReturnValue(archive);
  queries.useCandidateNotes.mockReturnValue(page([]));
});
afterEach(cleanup);

describe("CandidateNotes list", () => {
  it("shows the API's sentence when the notes cannot load", () => {
    queries.useCandidateNotes.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Not allowed."]) });
    render(<CandidateNotes candidateId="c1" canAdd />);
    expect(screen.getByText("Not allowed.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidateNotes.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidateNotes candidateId="c1" canAdd />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("says there are no notes yet", () => {
    render(<CandidateNotes candidateId="c1" canAdd />);
    expect(screen.getByText("No notes yet.")).toBeTruthy();
  });

  it("calls your note You and others by name, and only you can archive yours", () => {
    queries.useCandidateNotes.mockReturnValue(page([note(), note({ id: "n2", body: "Wants Pune.", author: { id: "u2", name: "Deepa Other" } })]));
    render(<CandidateNotes candidateId="c1" canAdd />);
    expect(screen.getByText(/^You · /)).toBeTruthy();
    expect(screen.getByText(/^Deepa Other · /)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Archive note" })).toHaveLength(1);
  });

  it("hides the add form and archive buttons for an archived candidate", () => {
    queries.useCandidateNotes.mockReturnValue(page([note()]));
    render(<CandidateNotes candidateId="c1" canAdd={false} />);
    expect(screen.queryByLabelText("Add a note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive note" })).toBeNull();
    expect(screen.getByText("Call after 5.")).toBeTruthy();
  });

  it("pages through a long log", async () => {
    const user = userEvent.setup();
    queries.useCandidateNotes.mockReturnValue(page([note()], { total: 25 }));
    render(<CandidateNotes candidateId="c1" canAdd />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useCandidateNotes).toHaveBeenLastCalledWith("c1", 2);
  });
});

describe("CandidateNotes add", () => {
  it("keeps Add note off until there is text, then sends the body and goes back to page 1", async () => {
    const user = userEvent.setup();
    queries.useCandidateNotes.mockReturnValue(page([note()], { total: 25 }));
    render(<CandidateNotes candidateId="c1" canAdd />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    const submit = screen.getByRole("button", { name: "Add note" });
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("Add a note"), "Interested in Pune");
    await user.click(submit);
    const [body, opts] = add.mutate.mock.calls[0];
    expect(body).toEqual({ id: "c1", body: "Interested in Pune" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Note added.");
    await vi.waitFor(() => expect(queries.useCandidateNotes).toHaveBeenLastCalledWith("c1", 1));
  });

  it("shows the API's refusal and a busy label", () => {
    add.error = new ApiError(400, ["Note is too long."]);
    add.isPending = true;
    render(<CandidateNotes candidateId="c1" canAdd />);
    expect(screen.getAllByText("Note is too long.").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Adding…" })).toHaveProperty("disabled", true);
  });
});

describe("CandidateNotes archive", () => {
  const open = async () => {
    const user = userEvent.setup();
    queries.useCandidateNotes.mockReturnValue(page([note()]));
    render(<CandidateNotes candidateId="c1" canAdd />);
    await user.click(screen.getByRole("button", { name: "Archive note" }));
    return user;
  };

  it("confirms, archives that note and toasts", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Archive note" }));
    const [arg, opts] = archive.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "c1", noteId: "n1" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Note archived.");
  });

  it("toasts the API's sentence when archiving fails", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Archive note" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(404, ["Note not found."]));
    expect(toast.error).toHaveBeenCalledWith("Note not found.");
  });

  it("Cancel closes the confirm without archiving", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
  });
});
