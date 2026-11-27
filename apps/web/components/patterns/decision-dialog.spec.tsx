// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { canConfirmDecision, DecisionDialog, needsReason } from "./decision-dialog";

beforeEach(installDomPolyfills);
afterEach(cleanup);

type Props = React.ComponentProps<typeof DecisionDialog>;

function setup(props: Partial<Props> = {}) {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <DecisionDialog
      open
      onOpenChange={onOpenChange}
      action="approve"
      name="Career Hollic"
      description="The vendor can sign in and submit candidates."
      pending={false}
      error={null}
      onSubmit={onSubmit}
      {...props}
    />,
  );
  return { onSubmit, onOpenChange, user: userEvent.setup() };
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("needsReason", () => {
  it("asks a reason for reject and request changes, never for approve", () => {
    expect(needsReason("approve")).toBe(false);
    expect(needsReason("reject")).toBe(true);
    expect(needsReason("request-changes")).toBe(true);
  });
});

describe("canConfirmDecision", () => {
  const base = { pending: false, ready: true, blocker: null, allowWhenBlocked: false };
  it("allows a ready, unblocked, idle decision", () => {
    expect(canConfirmDecision(base)).toBe(true);
    expect(canConfirmDecision({ ...base, blocker: "" })).toBe(true);
    expect(canConfirmDecision({ ...base, blocker: undefined })).toBe(true);
  });
  it("refuses while pending or a required field is empty", () => {
    expect(canConfirmDecision({ ...base, pending: true })).toBe(false);
    expect(canConfirmDecision({ ...base, ready: false })).toBe(false);
    expect(canConfirmDecision({ ...base, pending: true, allowWhenBlocked: true, blocker: "x" })).toBe(false);
  });
  it("refuses while blocked unless the caller allows it", () => {
    expect(canConfirmDecision({ ...base, blocker: "KYC is not verified." })).toBe(false);
    expect(canConfirmDecision({ ...base, blocker: "KYC is not verified.", allowWhenBlocked: true })).toBe(true);
    expect(canConfirmDecision({ ...base, blocker: "KYC is not verified.", allowWhenBlocked: true, ready: false })).toBe(false);
  });
});

describe("DecisionDialog approve (PT-10)", () => {
  it("titles 'Approve <name>?', shows what it does and a green Approve with no reason box", async () => {
    const { onSubmit, user } = setup();
    expect(screen.getByRole("heading", { name: "Approve Career Hollic?" })).toBeTruthy();
    expect(screen.getByText("The vendor can sign in and submit candidates.")).toBeTruthy();
    expect(screen.queryByLabelText(/Reason/)).toBeNull();
    expect(screen.queryByLabelText("Remarks (internal, optional)")).toBeNull();
    expect(button("Approve").className).toContain("bg-success");
    await user.click(button("Approve"));
    expect(onSubmit).toHaveBeenCalledWith({ reason: "", remarks: "" });
  });

  it("shows the amber blocker and disables Approve while it shows", async () => {
    const { onSubmit, user } = setup({ blocker: "KYC is not fully verified yet. Approval will be refused until then." });
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain("KYC is not fully verified yet");
    expect(banner.className).toContain("bg-warning-soft");
    expect(button("Approve").disabled).toBe(true);
    await user.click(button("Approve"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("enables Approve under a blocker with allowWhenBlocked", async () => {
    const { onSubmit, user } = setup({ blocker: "KYC is not fully verified yet.", allowWhenBlocked: true });
    expect(button("Approve").disabled).toBe(false);
    await user.click(button("Approve"));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("renders the caller's required field and stays disabled until it is ready", () => {
    setup({
      ready: false,
      children: (
        <label>
          Assign a recruiter <select name="recruiterId" />
        </label>
      ),
    });
    expect(screen.getByLabelText("Assign a recruiter")).toBeTruthy();
    expect(button("Approve").disabled).toBe(true);
  });

  it("sends the trimmed remarks, which are optional", async () => {
    const { onSubmit, user } = setup({ remarks: true });
    const remarks = screen.getByLabelText("Remarks (internal, optional)");
    await user.click(button("Approve"));
    expect(onSubmit).toHaveBeenLastCalledWith({ reason: "", remarks: "" });
    await user.type(remarks, "  Checked the GST copy  ");
    await user.click(button("Approve"));
    expect(onSubmit).toHaveBeenLastCalledWith({ reason: "", remarks: "Checked the GST copy" });
  });

  it("disables the button and shows 'Approving…' while pending", () => {
    setup({ pending: true });
    expect(button("Approving…").disabled).toBe(true);
  });

  it("closes on Cancel without submitting", async () => {
    const { onSubmit, onOpenChange, user } = setup();
    await user.click(button("Cancel"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows the mutation's error above the buttons", () => {
    setup({ error: new ApiError(409, ["This vendor was already decided."]) });
    expect(screen.getByRole("alert").textContent).toBe("This vendor was already decided.");
  });
});

describe("DecisionDialog reject and request changes", () => {
  it("rejects with a destructive button and needs a reason", async () => {
    const { onSubmit, user } = setup({ action: "reject" });
    expect(screen.getByRole("heading", { name: "Reject Career Hollic?" })).toBeTruthy();
    expect(button("Reject").className).toContain("text-destructive");
    await user.click(button("Reject"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
  });

  it("treats a blank reason as missing and sends a trimmed one", async () => {
    const { onSubmit, user } = setup({ action: "reject", remarks: true });
    const reason = screen.getByLabelText(/Reason/);
    await user.type(reason, "   ");
    await user.click(button("Reject"));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(reason, " Documents are forged ");
    await user.click(button("Reject"));
    expect(onSubmit).toHaveBeenCalledWith({ reason: "Documents are forged", remarks: "" });
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
  });

  it("asks what needs to change for request changes", async () => {
    const { onSubmit, user } = setup({ action: "request-changes" });
    expect(screen.getByRole("heading", { name: "Request changes to Career Hollic?" })).toBeTruthy();
    await user.click(button("Request changes"));
    expect(screen.getByText("Say what needs to change.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Upload the PAN card");
    await user.click(button("Request changes"));
    expect(onSubmit).toHaveBeenCalledWith({ reason: "Upload the PAN card", remarks: "" });
  });

  it("shows the API's reason error next to the reason box", () => {
    setup({ action: "reject", error: new ApiError(400, ["reason must be shorter"], undefined, { reason: ["reason must be shorter"] }) });
    expect(screen.getByText("reason must be shorter").id).toBe("decision-reason-error");
  });

  it("shows 'Rejecting…' and 'Sending…' while pending", () => {
    setup({ action: "reject", pending: true });
    expect(button("Rejecting…").disabled).toBe(true);
    cleanup();
    setup({ action: "request-changes", pending: true });
    expect(button("Sending…").disabled).toBe(true);
  });
});
