// @vitest-environment jsdom
import { ROLES, type Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LogCallAction, logCallShown } from "./log-call-action";

const mocks = vi.hoisted(() => ({ role: "RECRUITER" as string, form: vi.fn() }));

vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
// The form itself is tested through candidate-contacts.spec.tsx; here only what the action does with its outcome.
vi.mock("./log-contact-form", () => ({
  LogContactForm: (props: { candidateId: string; idPrefix: string; onLogged: (outcome: string) => void }) => {
    mocks.form(props);
    return (
      <div>
        <button type="button" onClick={() => props.onLogged("INTERESTED")}>
          Log Interested
        </button>
        <button type="button" onClick={() => props.onLogged("NO_RESPONSE")}>
          Log No response
        </button>
      </div>
    );
  },
}));
vi.mock("../pipeline/_components/add-submission-sheet", () => ({
  AddSubmissionSheet: ({ open, candidate, onSaved }: { open: boolean; candidate: { id: string; name: string }; onSaved: () => void }) =>
    open ? (
      <div>
        <p>{`Add to requirement for ${candidate.name} (${candidate.id})`}</p>
        <button type="button" onClick={onSaved}>
          Save sheet
        </button>
      </div>
    ) : null,
}));

const deepa = { id: "cand1", name: "Deepa", archivedAt: null, vendor: null };

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "RECRUITER";
  mocks.form.mockReset();
});
afterEach(cleanup);

describe("logCallShown (T-2458)", () => {
  it("is true for the roles that log contacts on a live candidate", () => {
    expect(ROLES.filter((role) => logCallShown(role, deepa))).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("is false on an archived candidate, for every role", () => {
    expect(ROLES.some((role) => logCallShown(role, { ...deepa, archivedAt: "2026-12-01T00:00:00.000Z" }))).toBe(false);
  });
});

describe("a partner agency's candidate (T-2520)", () => {
  it("has no such action for any role: the API always refuses it", () => {
    for (const role of ROLES) expect(logCallShown(role, { archivedAt: null, vendor: { id: "v1" } })).toBe(false);
  });
});

describe("LogCallAction (T-2458)", () => {
  it("renders nothing for Accounts or an archived candidate", () => {
    mocks.role = "ACCOUNTS";
    const { container, rerender } = render(<LogCallAction candidate={deepa} />);
    expect(container.innerHTML).toBe("");
    mocks.role = "TL";
    rerender(<LogCallAction candidate={{ ...deepa, archivedAt: "2026-12-01T00:00:00.000Z" }} />);
    expect(container.innerHTML).toBe("");
  });

  it.each<Role>(["BOSS", "MANAGER", "TL", "RECRUITER"])("opens the contact form for the candidate as %s", async (role) => {
    mocks.role = role;
    const user = userEvent.setup();
    render(<LogCallAction candidate={deepa} />);
    expect(screen.queryByText("Log Interested")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Log a call with Deepa" }));
    expect(screen.getByRole("dialog", { name: "Log a call with Deepa" })).toBeTruthy();
    expect(mocks.form).toHaveBeenCalledWith(expect.objectContaining({ candidateId: "cand1", idPrefix: "log-call-cand1" }));
  });

  it("goes on to Add to requirement after Interested, and closes when it is saved", async () => {
    const user = userEvent.setup();
    render(<LogCallAction candidate={deepa} />);
    await user.click(screen.getByRole("button", { name: "Log a call with Deepa" }));
    await user.click(screen.getByRole("button", { name: "Log Interested" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
  });

  it("just closes after any other outcome", async () => {
    const user = userEvent.setup();
    render(<LogCallAction candidate={deepa} />);
    await user.click(screen.getByRole("button", { name: "Log a call with Deepa" }));
    await user.click(screen.getByRole("button", { name: "Log No response" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
  });
});

describe("a candidate the caller only reads (T-2529)", () => {
  it("has no such action: the API refuses the contact outside the write scope", () => {
    const row = { archivedAt: null, vendor: null };
    expect(logCallShown("RECRUITER", { ...row, canEdit: false })).toBe(false);
    expect(logCallShown("RECRUITER", { ...row, canEdit: true })).toBe(true);
  });
});

describe("a candidate already on a job (T-2548)", () => {
  it("is offered while the API allows a contact, and not when it refuses every one", () => {
    expect(logCallShown("RECRUITER", { ...deepa, canContact: true })).toBe(true);
    expect(logCallShown("RECRUITER", { ...deepa, canContact: false })).toBe(false);
    const { container } = render(<LogCallAction candidate={{ ...deepa, canContact: false }} />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps Add to requirement open after Interested, when the row can no longer be contacted", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<LogCallAction candidate={{ ...deepa, canContact: true }} />);
    await user.click(screen.getByRole("button", { name: "Log a call with Deepa" }));
    await user.click(screen.getByRole("button", { name: "Log Interested" }));
    // The list refreshes: they are on a job and Interested now, so the button goes and the sheet stays.
    rerender(<LogCallAction candidate={{ ...deepa, canContact: false }} />);
    expect(screen.queryByRole("button", { name: "Log a call with Deepa" })).toBeNull();
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save sheet" }));
    expect(container.innerHTML).toBe("");
  });
});
