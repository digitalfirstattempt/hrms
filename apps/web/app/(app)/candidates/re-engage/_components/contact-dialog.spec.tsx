// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ReengagementItem } from "../../_components/queries";
import { ContactDialog } from "./contact-dialog";

vi.mock("../../_components/candidate-contacts", () => ({
  CandidateContacts: ({ candidateId, canAdd, onLogged }: { candidateId: string; canAdd: boolean; onLogged?: () => void }) => (
    <div>
      <p>{`contacts of ${candidateId}, canAdd ${String(canAdd)}`}</p>
      <button type="button" onClick={onLogged}>
        Log it
      </button>
    </div>
  ),
}));

const row = (over: Partial<ReengagementItem> = {}) => ({ id: "c1", name: "Deepa", canContact: true, ...over }) as ReengagementItem;

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("ContactDialog", () => {
  it("renders nothing without a row", () => {
    render(<ContactDialog row={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("invites a call and a log when the candidate can be contacted", () => {
    render(<ContactDialog row={row()} onOpenChange={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Deepa" })).toBeTruthy();
    expect(screen.getByText("Call or message them, then log how it went. The log is what stops a second contact.")).toBeTruthy();
    expect(screen.getByText("contacts of c1, canAdd true")).toBeTruthy();
  });

  it("says a new contact is not allowed during the cool-down", () => {
    render(<ContactDialog row={row({ canContact: false })} onOpenChange={vi.fn()} />);
    expect(screen.getByText("A new contact is not allowed now. The log below says why.")).toBeTruthy();
  });

  it("closes the dialog once a contact is logged", async () => {
    const onOpenChange = vi.fn();
    render(<ContactDialog row={row()} onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Log it" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
