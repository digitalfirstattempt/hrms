// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientRateEscalations } from "./client-rate-escalations";
import { RateEscalationActions } from "./rate-escalation-actions";
import { RateEscalationForm } from "./rate-escalation-form";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({ useClientRateEscalations: vi.fn(), useEscalationChanges: vi.fn(), useCreateEscalation: vi.fn(), useEscalationStep: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./renewal-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-13" }));

let create: Mutation;
let step: Mutation;
const onDone = vi.fn();

const escalation = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  status: "ACTIVE",
  kind: "PERCENT",
  basisPoints: 500,
  nextOn: "2027-04-01",
  repeatMonths: 12,
  dueState: "SCHEDULED",
  proposeFrom: "2027-02-01",
  reason: "Annual review",
  createdBy: { name: "Deepa Owner" },
  terms: null,
  lastProposal: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  step = mut();
  q.useCreateEscalation.mockReturnValue(create);
  q.useEscalationStep.mockReturnValue(step);
  q.useEscalationChanges.mockReturnValue({ data: undefined, error: null });
  q.useClientRateEscalations.mockReturnValue(page([]));
});
afterEach(cleanup);

describe("ClientRateEscalations", () => {
  it("shows empty text by role and the Schedule button only to a writer", () => {
    const writer = render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.getByText(/Schedule one to have each rise proposed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Schedule/ })).toBeTruthy();
    writer.unmount();
    render(<ClientRateEscalations clientId="c1" canWrite={false} />);
    expect(screen.getByText("No rate escalation planned.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Schedule/ })).toBeNull();
  });

  it("opens the schedule form and closes it again", async () => {
    const user = userEvent.setup();
    render(<ClientRateEscalations clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Schedule/ }));
    expect(screen.getByRole("form", { name: "Schedule a rate escalation" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("hides Schedule while an active schedule exists", () => {
    q.useClientRateEscalations.mockReturnValue(page([escalation()]));
    render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.queryByRole("button", { name: /^Schedule$/ })).toBeNull();
  });

  it("offers Schedule again when every schedule has ended", () => {
    q.useClientRateEscalations.mockReturnValue(page([escalation({ status: "ENDED", dueState: null })]));
    render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Schedule/ })).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
  });

  it("prints the summary, the due state, reason, who, the day it can be proposed and the last proposal", () => {
    q.useClientRateEscalations.mockReturnValue(
      page([
        escalation({ dueState: "DUE", lastProposal: { effectiveFrom: "2026-04-01", proposedAt: "2026-03-01T04:30:00.000Z" } }),
        escalation({ id: "e2", dueState: "OVERDUE", kind: "FIXED_TERMS", basisPoints: null, repeatMonths: null, terms: { model: "PER_HEAD", feePaise: 300000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] } }),
        escalation({ id: "e3", dueState: "SCHEDULED" }),
      ]),
    );
    render(<ClientRateEscalations clientId="c1" canWrite={false} />);
    expect(screen.getAllByText("+5% on 1 Apr 2027, then every year")).toHaveLength(2);
    expect(screen.getByText("Ready to propose")).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Scheduled")).toBeTruthy();
    expect(screen.getAllByText(/Annual review · by Deepa Owner · can be proposed from 1 Feb 2027/)).toHaveLength(3);
    expect(screen.getByText(/Last proposed for 1 Apr 2026 on 1 Mar 2026/)).toBeTruthy();
    expect(screen.getByText(/3,000.* per head, per month/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Propose revision/ })).toBeNull();
  });

  it("an ended schedule leaves out the proposable day and the action buttons", () => {
    q.useClientRateEscalations.mockReturnValue(page([escalation({ status: "ENDED", dueState: null })]));
    render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.queryByText(/can be proposed from/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Skip|End schedule/ })).toBeNull();
  });

  it("loading, error and paging", async () => {
    q.useClientRateEscalations.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.queryByRole("button", { name: /Schedule/ })).toBeNull();
    loading.unmount();
    q.useClientRateEscalations.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Schedules failed."]) });
    const failed = render(<ClientRateEscalations clientId="c1" canWrite />);
    expect(screen.getByText(/Schedules failed\./)).toBeTruthy();
    failed.unmount();
    q.useClientRateEscalations.mockReturnValue(page([escalation()], { total: 25 }));
    render(<ClientRateEscalations clientId="c1" canWrite />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientRateEscalations).toHaveBeenLastCalledWith("c1", 2);
  });

  it("shows the history on demand with action, day, who, India time and note", async () => {
    const user = userEvent.setup();
    q.useClientRateEscalations.mockReturnValue(page([escalation()]));
    q.useEscalationChanges.mockReturnValue({
      data: {
        items: [
          { id: "h1", action: "PROPOSED", occurrenceOn: "2027-04-01", changedBy: { name: "Deepa Manager" }, createdAt: "2026-11-12T19:00:00.000Z", note: "Sent to approval" },
          { id: "h2", action: "CREATED", occurrenceOn: null, changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-13T04:30:00.000Z", note: null },
        ],
        total: 25,
        page: 1,
        pageSize: 10,
      },
      error: null,
    });
    render(<ClientRateEscalations clientId="c1" canWrite={false} />);
    expect(q.useEscalationChanges).toHaveBeenLastCalledWith("c1", "e1", 1, false);
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(q.useEscalationChanges).toHaveBeenLastCalledWith("c1", "e1", 1, true);
    expect(screen.getByText(/Revision proposed for 1 Apr 2027 · Deepa Manager · 13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/Sent to approval/)).toBeTruthy();
    expect(screen.getByText(/Scheduled · Deepa Owner/)).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /Next/ })[0]!);
    expect(q.useEscalationChanges).toHaveBeenLastCalledWith("c1", "e1", 2, true);
  });

  it("history shows a skeleton and the API error", async () => {
    const user = userEvent.setup();
    q.useClientRateEscalations.mockReturnValue(page([escalation()]));
    const loading = render(<ClientRateEscalations clientId="c1" canWrite={false} />);
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(screen.queryByText(/Revision proposed/)).toBeNull();
    loading.unmount();
    q.useEscalationChanges.mockReturnValue({ data: undefined, error: new ApiError(500, ["Log failed."]) });
    render(<ClientRateEscalations clientId="c1" canWrite={false} />);
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText(/Log failed\./)).toBeTruthy();
  });
});

describe("RateEscalationActions", () => {
  const show = (over: Record<string, unknown> = {}) => render(<RateEscalationActions clientId="c1" escalation={escalation(over) as never} />);

  it("renders nothing for an ended schedule", () => {
    const view = show({ status: "ENDED" });
    expect(view.container.textContent).toBe("");
  });

  it("Propose is off, with the day it opens, until the schedule is due", () => {
    show();
    const propose = screen.getByRole("button", { name: /Propose revision/ });
    expect(propose.hasAttribute("disabled")).toBe(true);
    expect(propose.getAttribute("title")).toBe("Can be proposed from 1 Feb 2027");
  });

  it("proposes a due revision from the schedule's own day without asking for a date", async () => {
    const user = userEvent.setup();
    show({ dueState: "DUE" });
    await user.click(screen.getByRole("button", { name: /Propose revision/ }));
    expect(screen.getByText(/Effective from/)).toBeTruthy();
    expect(screen.getByText("1 Apr 2027")).toBeTruthy();
    expect(screen.queryByLabelText(/^Effective from/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Propose revision" }));
    expect(step.mutate).toHaveBeenCalledWith({ id: "e1", step: { action: "propose", effectiveFrom: null } }, expect.any(Object));
    (step.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Revision proposed. It now waits for approval.");
  });

  it("an overdue schedule asks for a new day from today", async () => {
    const user = userEvent.setup();
    show({ dueState: "OVERDUE" });
    await user.click(screen.getByRole("button", { name: /Propose revision/ }));
    expect(screen.getByText(/which has passed\. Give a day from today\./)).toBeTruthy();
    const day = screen.getByLabelText(/^Effective from/);
    expect(day.getAttribute("min")).toBe("2026-11-13");
    fireEvent.change(day, { target: { value: "2026-12-01" } });
    await user.click(screen.getByRole("button", { name: "Propose revision" }));
    expect(step.mutate.mock.calls[0]![0]).toEqual({ id: "e1", step: { action: "propose", effectiveFrom: "2026-12-01" } });
  });

  it("skips and ends with an optional note, trimmed, null when empty", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Skip/ }));
    await user.type(screen.getByLabelText("Note"), "  Client asked to wait ");
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(step.mutate.mock.calls[0]![0]).toEqual({ id: "e1", step: { action: "skip", note: "Client asked to wait" } });
    await act(async () => (step.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Occurrence skipped.");
    await user.click(screen.getByRole("button", { name: /End schedule/ }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "End schedule" }));
    expect(step.mutate.mock.calls[1]![0]).toEqual({ id: "e1", step: { action: "end", note: null } });
    (step.mutate.mock.calls[1]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Schedule ended.");
  });

  it("shows the API error and the saving state; Cancel closes the dialog", async () => {
    const user = userEvent.setup();
    step.error = new ApiError(409, ["Already proposed."]);
    step.isPending = true;
    show({ dueState: "DUE" });
    await user.click(screen.getByRole("button", { name: /Propose revision/ }));
    expect(screen.getByText("Already proposed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("RateEscalationForm", () => {
  it("schedules a percentage rise with the lead days default and a yearly repeat", async () => {
    const user = userEvent.setup();
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Rise \(%\)/), "7.5");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-04-01" } });
    await user.click(screen.getByRole("combobox", { name: "Repeats" }));
    await user.click(screen.getByRole("option", { name: "Every year" }));
    await user.type(screen.getByLabelText(/^Why the rate changes/), " Annual review ");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { kind: "PERCENT", nextOn: "2027-04-01", reason: "Annual review", leadDays: 30, repeatMonths: 12, basisPoints: 750 },
      expect.any(Object),
    );
    (create.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Rate escalation scheduled.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends a typed lead time and null repeat for a one-off", async () => {
    const user = userEvent.setup();
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Rise \(%\)/), "5");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-04-01" } });
    await user.type(screen.getByLabelText("Propose this many days ahead"), "45");
    await user.type(screen.getByLabelText(/^Why the rate changes/), "Review");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(create.mutate.mock.calls[0]![0]).toMatchObject({ leadDays: 45, repeatMonths: null, basisPoints: 500 });
  });

  it("refuses a rise that is not a percentage or is zero", async () => {
    const user = userEvent.setup();
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-04-01" } });
    await user.type(screen.getByLabelText(/^Why the rate changes/), "Review");
    await user.type(screen.getByLabelText(/^Rise \(%\)/), "abc");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(screen.getByText("Enter the rise as a percentage, for example 5 or 7.5.")).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Rise \(%\)/));
    await user.type(screen.getByLabelText(/^Rise \(%\)/), "0");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("fixed terms take the fee fields, hide the rise and the repeat, and send the terms", async () => {
    const user = userEvent.setup();
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    await user.click(screen.getByRole("combobox", { name: /^How the rate changes/ }));
    await user.click(screen.getByRole("option", { name: "Fixed new terms" }));
    expect(screen.queryByLabelText(/^Rise \(%\)/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Repeats" })).toBeNull();
    await user.type(screen.getByLabelText(/^Fee per placement/), "40000");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-04-01" } });
    await user.type(screen.getByLabelText(/^Why the rate changes/), "New MSA");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(create.mutate.mock.calls[0]![0]).toMatchObject({ kind: "FIXED_TERMS", repeatMonths: null, terms: { model: "FLAT", feePaise: 4000000 } });
  });

  it("stops on a fee that is not a number, and on a rule the shared check refuses", async () => {
    const user = userEvent.setup();
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    await user.click(screen.getByRole("combobox", { name: /^How the rate changes/ }));
    await user.click(screen.getByRole("option", { name: "Fixed new terms" }));
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-04-01" } });
    await user.type(screen.getByLabelText(/^Why the rate changes/), "New MSA");
    await user.type(screen.getByLabelText(/^Fee per placement/), "abc");
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(screen.getByText("Enter the fee in rupees, for example 35000.")).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Fee per placement/));
    await user.click(screen.getByRole("combobox", { name: /^Fee model/ }));
    await user.click(screen.getByRole("option", { name: /Per head/ }));
    await user.click(screen.getByRole("button", { name: "Schedule escalation" }));
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows the API error and the saving state; Cancel closes", async () => {
    create.error = new ApiError(409, ["A schedule is already active."]);
    create.isPending = true;
    render(<RateEscalationForm clientId="c1" onDone={onDone} />);
    expect(screen.getByText("A schedule is already active.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});
