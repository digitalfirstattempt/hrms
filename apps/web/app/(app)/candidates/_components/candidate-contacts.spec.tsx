// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateContacts } from "./candidate-contacts";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), onLogged: vi.fn(), log: {} as object }));

vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "RECRUITER" }) }));
vi.mock("./queries", () => ({
  useCandidateContacts: () => ({ data: { canContact: true, blockedReason: null, allowedOutcomes: undefined, ...mocks.log, items: [], total: 0, page: 1, pageSize: 10 }, isPending: false, error: null }),
  useLogCandidateContact: () => ({ mutate: mocks.mutate, isPending: false, error: null }),
  useReverseCandidateContact: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
// The sheet itself is tested in add-submission-sheet.spec.tsx; here only whether it opens and for whom.
vi.mock("../pipeline/_components/add-submission-sheet", () => ({
  AddSubmissionSheet: ({ open, candidate, onOpenChange }: { open: boolean; candidate: { id: string; name: string }; onOpenChange: (open: boolean) => void }) =>
    open ? (
      <div>
        <p>{`Add to requirement for ${candidate.name} (${candidate.id})`}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close sheet
        </button>
      </div>
    ) : null,
}));
// Radix Select does not open in jsdom: a native select with the same value contract.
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

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset().mockImplementation((_body: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
  mocks.onLogged.mockReset();
  mocks.log = {};
});
afterEach(cleanup);

async function logContact(outcome: string, note = "") {
  const user = userEvent.setup();
  render(<CandidateContacts candidateId="cand1" candidateName="Deepa" canAdd onLogged={mocks.onLogged} />);
  const [channel, result] = screen.getAllByRole("combobox");
  await user.selectOptions(channel!, "CALL");
  await user.selectOptions(result!, outcome);
  if (note) await user.type(screen.getByRole("textbox"), note);
  await user.click(screen.getByRole("button", { name: "Log contact" }));
  return user;
}

describe("CandidateContacts Interested (T-2356)", () => {
  it("opens Add to requirement for this candidate after logging Interested, and reports logged only once it closes", async () => {
    const user = await logContact("INTERESTED");
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "cand1", outcome: "INTERESTED" }), expect.anything());
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
    // A dialog around the log would close on `onLogged` and take the sheet with it, so it waits.
    expect(mocks.onLogged).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Close sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    expect(mocks.onLogged).toHaveBeenCalledTimes(1);
  });

  it("does not open it for any other outcome", async () => {
    await logContact("CONTACTED", "Will think it over");
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    expect(mocks.onLogged).toHaveBeenCalledTimes(1);
    cleanup();
    mocks.onLogged.mockReset();
    await logContact("CALL_BACK_LATER", "Busy today");
    expect(mocks.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "CALL_BACK_LATER", note: "Busy today" }), expect.anything());
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    expect(mocks.onLogged).toHaveBeenCalledTimes(1);
  });

  it("does not open it when logging fails", async () => {
    mocks.mutate.mockReset().mockImplementation((_body: unknown, opts: { onError: () => void }) => opts.onError());
    await logContact("INTERESTED");
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    expect(mocks.onLogged).not.toHaveBeenCalled();
  });
});

describe("CandidateContacts allowed outcomes (T-2520)", () => {
  const show = () => render(<CandidateContacts candidateId="cand1" candidateName="Deepa" canAdd />);

  it("offers only the outcomes the API allows and says why", () => {
    mocks.log = { blockedReason: "Tried 3 times.", allowedOutcomes: ["INTERESTED", "NOT_INTERESTED"] };
    show();
    expect(screen.getByText("Tried 3 times.")).toBeTruthy();
    const values = [...screen.getAllByRole("combobox")[1]!.querySelectorAll("option")].map((o) => o.value);
    expect(values).toEqual(["", "INTERESTED", "NOT_INTERESTED"]);
  });

  it("shows only the reason when nothing may be logged", () => {
    mocks.log = { canContact: false, blockedReason: "Marked do not contact.", allowedOutcomes: [] };
    show();
    expect(screen.getByText("Marked do not contact.")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
