// @vitest-environment jsdom
import { ROLES, type Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MarkInterestedAction, markInterestedShown } from "./mark-interested-action";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), role: "RECRUITER" as string, success: vi.fn(), error: vi.fn(), isPending: false }));

vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("./queries", () => ({
  useLogCandidateContact: () => ({ mutate: mocks.mutate, isPending: mocks.isPending, error: null }),
}));
// The sheet itself is tested in add-submission-sheet.spec.tsx; here only whether it opens and for whom.
vi.mock("../pipeline/_components/add-submission-sheet", () => ({
  AddSubmissionSheet: ({
    open,
    candidate,
    onOpenChange,
    onSaved,
  }: {
    open: boolean;
    candidate: { id: string; name: string };
    onOpenChange: (open: boolean) => void;
    onSaved: () => void;
  }) =>
    open ? (
      <div>
        <p>{`Add to requirement for ${candidate.name} (${candidate.id})`}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close sheet
        </button>
        <button type="button" onClick={onSaved}>
          Save sheet
        </button>
      </div>
    ) : null,
}));
// Radix Select does not open in jsdom: a native select with the same value contract.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label="How you reached them" value={value} onChange={(event) => onValueChange(event.target.value)}>
      <option value="">Choose</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

const deepa = { id: "cand1", name: "Deepa", archivedAt: null, vendor: null };

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "RECRUITER";
  mocks.isPending = false;
  mocks.success.mockReset();
  mocks.error.mockReset();
  mocks.mutate.mockReset().mockImplementation((_body: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
});
afterEach(cleanup);

async function markInterested(note = "") {
  const user = userEvent.setup();
  render(<MarkInterestedAction candidate={deepa} />);
  await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "How you reached them" }), "CALL");
  if (note) await user.type(screen.getByRole("textbox"), note);
  await user.click(screen.getByRole("button", { name: "Mark interested" }));
  return user;
}

describe("markInterestedShown (T-2443)", () => {
  it("is true for the recruiting roles on a live candidate and false for Accounts", () => {
    const shown: Record<Role, boolean> = { BOSS: true, MANAGER: true, TL: true, RECRUITER: true, ACCOUNTS: false };
    for (const role of ROLES) expect(markInterestedShown(role, deepa)).toBe(shown[role]);
  });

  it("is false for an archived candidate, whatever the role", () => {
    for (const role of ROLES) expect(markInterestedShown(role, { ...deepa, archivedAt: "2026-12-01T10:00:00.000Z" })).toBe(false);
  });
});

describe("a partner agency's candidate (T-2520)", () => {
  it("has no such action for any role: the API always refuses it", () => {
    for (const role of ROLES) expect(markInterestedShown(role, { archivedAt: null, vendor: { id: "v1" } })).toBe(false);
  });
});

describe("MarkInterestedAction (T-2443)", () => {
  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"])("shows the row action to %s", (role) => {
    mocks.role = role;
    render(<MarkInterestedAction candidate={deepa} />);
    expect(screen.getByRole("button", { name: "Mark Deepa interested" })).toBeTruthy();
  });

  it("hides it from Accounts, who cannot add to the pipeline", () => {
    mocks.role = "ACCOUNTS";
    const { container } = render(<MarkInterestedAction candidate={deepa} />);
    expect(container.innerHTML).toBe("");
  });

  it("hides it on an archived candidate", () => {
    const { container } = render(<MarkInterestedAction candidate={{ ...deepa, archivedAt: "2026-12-01T10:00:00.000Z" }} />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps the save button off until a channel is chosen", async () => {
    const user = userEvent.setup();
    render(<MarkInterestedAction candidate={deepa} />);
    await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
    const save = screen.getByRole("button", { name: "Mark interested" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("disables the save button while the request runs", async () => {
    mocks.isPending = true;
    const user = userEvent.setup();
    render(<MarkInterestedAction candidate={deepa} />);
    await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("logs an Interested contact for this candidate and opens Add to requirement prefilled with them", async () => {
    await markInterested("Keen on the role");
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({ id: "cand1", channel: "CALL", outcome: "INTERESTED", note: "Keen on the role" }, expect.anything());
    expect(mocks.success).toHaveBeenCalledWith("Deepa marked interested. Now pick the client and requirement.");
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
    // The small dialog is closed once the sheet takes over.
    expect(screen.queryByRole("button", { name: "Mark interested" })).toBeNull();
  });

  it("sends an empty note when none is typed", async () => {
    await markInterested();
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ note: "" }), expect.anything());
  });

  it("closes the sheet when it is saved or dismissed", async () => {
    const user = await markInterested();
    await user.click(screen.getByRole("button", { name: "Save sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    cleanup();
    const again = await markInterested();
    await again.click(screen.getByRole("button", { name: "Close sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
  });

  it("shows the API's refusal as an error toast and does not open the sheet", async () => {
    mocks.mutate
      .mockReset()
      .mockImplementation((_body: unknown, opts: { onError: (e: unknown) => void }) =>
        opts.onError(new ApiError(409, ["This candidate was contacted recently. Try again after the cool-down."])),
      );
    await markInterested();
    expect(mocks.error).toHaveBeenCalledWith("This candidate was contacted recently. Try again after the cool-down.");
    expect(mocks.success).not.toHaveBeenCalled();
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    // The dialog stays open so the person can cancel or retry.
    expect(screen.getByRole("button", { name: "Mark interested" })).toBeTruthy();
  });

  it("clears the chosen channel when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    render(<MarkInterestedAction candidate={deepa} />);
    await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "How you reached them" }), "EMAIL");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
    expect((screen.getByRole("combobox", { name: "How you reached them" }) as HTMLSelectElement).value).toBe("");
  });
});

describe("a candidate the caller only reads (T-2529)", () => {
  it("has no such action: the API refuses the contact outside the write scope", () => {
    const row = { archivedAt: null, vendor: null };
    expect(markInterestedShown("RECRUITER", { ...row, canEdit: false })).toBe(false);
    expect(markInterestedShown("RECRUITER", { ...row, canEdit: true })).toBe(true);
  });
});

describe("a candidate already on a job (T-2548)", () => {
  it("is offered while the API allows a contact, and not when it refuses every one", () => {
    expect(markInterestedShown("RECRUITER", { ...deepa, canContact: true })).toBe(true);
    expect(markInterestedShown("RECRUITER", { ...deepa, canContact: false })).toBe(false);
    const { container } = render(<MarkInterestedAction candidate={{ ...deepa, canContact: false }} />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps Add to requirement open after Interested, when the row can no longer be contacted", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<MarkInterestedAction candidate={{ ...deepa, canContact: true }} />);
    await user.click(screen.getByRole("button", { name: "Mark Deepa interested" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "How you reached them" }), "CALL");
    await user.click(screen.getByRole("button", { name: "Mark interested" }));
    // The list refreshes: they are on a job and Interested now, so the button goes and the sheet stays.
    rerender(<MarkInterestedAction candidate={{ ...deepa, canContact: false }} />);
    expect(screen.queryByRole("button", { name: "Mark Deepa interested" })).toBeNull();
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save sheet" }));
    expect(container.innerHTML).toBe("");
  });
});
