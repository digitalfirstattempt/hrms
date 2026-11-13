// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningDocumentsSheet } from "./joining-documents-sheet";
import type { Joining } from "./queries";

const q = vi.hoisted(() => ({ useJoiningDocuments: vi.fn(), useSetJoiningDocument: vi.fn() }));
vi.mock("./queries", () => q);
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("@/lib/session", () => session);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("sonner", () => ({ toast }));

const joining = { id: "j1", joiningDate: "2026-12-01", submission: { candidate: { name: "Deepa Candidate" } } } as unknown as Joining;
const onOpenChange = vi.fn();
const set = { mutate: vi.fn(), isPending: false };

const kit = (items: unknown[], pendingCount: number) => ({ data: { items, pendingCount }, isPending: false, error: null });
const doc = (documentType: string, status: string, over: Record<string, unknown> = {}) => ({ documentType, status, tickedBy: null, tickedAt: null, ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  set.isPending = false;
  q.useSetJoiningDocument.mockReturnValue(set);
  session.useCurrentUser.mockReturnValue({ id: "u1", role: "MANAGER" });
  q.useJoiningDocuments.mockReturnValue(kit([doc("ID_PROOF", "PENDING"), doc("PHOTO", "RECEIVED", { tickedBy: { name: "Deepa Manager" }, tickedAt: "2026-11-10T04:30:00.000Z" })], 1));
});
afterEach(cleanup);

describe("Joining documents sheet", () => {
  it("renders nothing while no joining is chosen", () => {
    render(<JoiningDocumentsSheet joining={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the joiner and date, lists each document with its status and who ticked it", () => {
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(screen.getByRole("dialog", { name: "Joining documents: Deepa Candidate" })).toBeTruthy();
    expect(screen.getByText(/Joining on 1 Dec 2026/)).toBeTruthy();
    expect(q.useJoiningDocuments).toHaveBeenCalledWith("j1");
    expect(screen.getByText("1 of 2 still pending.")).toBeTruthy();
    expect(screen.getByText("Deepa Manager · 10 Nov 2026, 10:00 am")).toBeTruthy();
    const photo = screen.getByRole("group", { name: "Passport photo status" });
    expect(within(photo).getByRole("button", { name: "Received" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("says every document is in when none is pending", () => {
    q.useJoiningDocuments.mockReturnValue(kit([doc("PHOTO", "WAIVED")], 0));
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Every document is in.")).toBeTruthy();
  });

  it("lets a writer set a document, sending its type and the chosen status", async () => {
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    await userEvent.setup().click(within(screen.getByRole("group", { name: "ID proof status" })).getByRole("button", { name: "Waived" }));
    expect(set.mutate).toHaveBeenCalledWith({ documentType: "ID_PROOF", status: "WAIVED" }, expect.anything());
  });

  it("ignores a click on the status the document already has", async () => {
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    await userEvent.setup().click(within(screen.getByRole("group", { name: "ID proof status" })).getByRole("button", { name: "Pending" }));
    expect(set.mutate).not.toHaveBeenCalled();
  });

  it("toasts the API's sentence when a change is refused", async () => {
    set.mutate.mockImplementation((_vars: unknown, options: { onError: (e: unknown) => void }) => options.onError(new ApiError(409, ["Already joined."])));
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    await userEvent.setup().click(within(screen.getByRole("group", { name: "ID proof status" })).getByRole("button", { name: "Received" }));
    expect(toast.error).toHaveBeenCalledWith("Already joined.");
  });

  it("disables the buttons while a change is saving", () => {
    set.isPending = true;
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(within(screen.getByRole("group", { name: "ID proof status" })).getByRole("button", { name: "Received" })).toHaveProperty("disabled", true);
  });

  it("is read-only for Accounts: no status buttons", () => {
    session.useCurrentUser.mockReturnValue({ id: "u2", role: "ACCOUNTS" });
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("group", { name: /status/ })).toBeNull();
    expect(screen.getByText("ID proof")).toBeTruthy();
  });

  it("shows a skeleton while loading and the API's sentence on a failed read", () => {
    q.useJoiningDocuments.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(document.body.querySelectorAll('[data-slot="skeleton"]').length).toBe(4);
    expect(container).toBeTruthy();
    cleanup();
    q.useJoiningDocuments.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Could not load documents."]) });
    render(<JoiningDocumentsSheet joining={joining} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Could not load documents.")).toBeTruthy();
  });
});
