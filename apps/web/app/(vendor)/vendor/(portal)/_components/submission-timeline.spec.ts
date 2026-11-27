import { STAGES, VENDOR_CANDIDATE_STATUSES, type Stage, type VendorCandidateStatus } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { submissionTimeline, TIMELINE_STEPS, VENDOR_STATUS_TONE, type TimelineHistoryStep, type TimelineSubmission } from "./submission-timeline";

const TODAY = "2026-12-10";
const SUBMITTED_AT = "2026-11-01T18:45:00.000Z";

type Payout = NonNullable<TimelineSubmission["payout"]>;
const payout = (extra: Partial<Payout> = {}): Payout => ({ status: "DUE", onHold: false, dueOn: "2026-12-03", paidOn: null, ...extra });

const PAYOUTS: Record<string, Payout | null> = {
  none: null,
  due: payout(),
  "due later": payout({ dueOn: "2026-12-11" }),
  "due today": payout({ dueOn: TODAY }),
  "on hold": payout({ onHold: true }),
  paid: payout({ status: "PAID", paidOn: "2026-12-05" }),
  cancelled: payout({ status: "CANCELLED" }),
};

const submission = (stage: Stage | null, extra: Partial<TimelineSubmission> = {}): TimelineSubmission => ({
  stage,
  status: null,
  statusLabel: null,
  submittedAt: SUBMITTED_AT,
  payout: null,
  ...extra,
});

const step = (status: VendorCandidateStatus, at: string): TimelineHistoryStep => ({ status, at });
// Newest first, as the API sends it.
const FULL_HISTORY = [step("JOINING", "2026-11-20T06:00:00.000Z"), step("SELECTED", "2026-11-12T06:00:00.000Z"), step("DONE", "2026-11-08T06:00:00.000Z"), step("SCHEDULED", "2026-11-05T06:00:00.000Z")];

const states = (t: ReturnType<typeof submissionTimeline>) => t.steps.map((s) => s.state);
const current = (t: ReturnType<typeof submissionTimeline>) => t.steps.find((s) => s.state === "current")?.label;
const labels = TIMELINE_STEPS.map((s) => s.label);

describe("TIMELINE_STEPS (spec V7)", () => {
  it("is the nine steps in order", () => {
    expect(labels).toEqual(["Submitted", "Under screening", "Shortlisted", "Interview", "Selected", "Offer", "Joined", "Payout eligible", "Paid"]);
  });
});

describe("submissionTimeline: every stage, status and payout state", () => {
  const stages: (Stage | null)[] = [null, ...STAGES];
  const statuses: (VendorCandidateStatus | null)[] = [null, ...VENDOR_CANDIDATE_STATUSES];

  it.each(stages.flatMap((stage) => statuses.flatMap((status) => Object.keys(PAYOUTS).map((name) => [stage, status, name] as const))))(
    "stage %s, status %s, payout %s: nine steps, exactly one current, done before it and upcoming after it",
    (stage, status, name) => {
      for (const history of [[], FULL_HISTORY]) {
        const t = submissionTimeline(submission(stage, { status, statusLabel: status ? "Label" : null, payout: PAYOUTS[name] ?? null }), history, TODAY);
        expect(t.steps.map((s) => s.label)).toEqual(labels);
        const at = states(t).indexOf("current");
        expect(states(t).filter((s) => s === "current")).toHaveLength(1);
        expect(states(t).slice(0, at).every((s) => s === "done")).toBe(true);
        expect(states(t).slice(at + 1).every((s) => s === "upcoming")).toBe(true);
        // No upcoming step ever carries a date.
        expect(t.steps.slice(at + 1).every((s) => s.at === null)).toBe(true);
        expect(t.status.label).not.toBe("");
        expect(t.nextSteps).not.toBe("");
      }
    },
  );

  it.each([
    [null, "Submitted"],
    ["INTERESTED", "Submitted"],
    ["CV_SUBMITTED", "Submitted"],
    ["SCREENING", "Under screening"],
    ["INTERVIEW_SCHEDULED", "Interview"],
    ["INTERVIEW_COMPLETED", "Interview"],
    ["SELECTED", "Selected"],
    ["JOINED", "Joined"],
  ] as const)("stage %s is at %s", (stage, label) => {
    const t = submissionTimeline(submission(stage), [], TODAY);
    expect(current(t)).toBe(label);
    expect(t.status.label).toBe(label);
  });

  it("marks Shortlisted and Offer done only once a later step is proven, and never dates them", () => {
    const screening = submissionTimeline(submission("SCREENING"), [], TODAY);
    expect(screening.steps[2]).toMatchObject({ label: "Shortlisted", state: "upcoming", at: null });
    const interview = submissionTimeline(submission("INTERVIEW_SCHEDULED"), FULL_HISTORY, TODAY);
    expect(interview.steps[1]).toMatchObject({ label: "Under screening", state: "done", at: null });
    expect(interview.steps[2]).toMatchObject({ label: "Shortlisted", state: "done", at: null });
    const selected = submissionTimeline(submission("SELECTED"), FULL_HISTORY, TODAY);
    expect(selected.steps[5]).toMatchObject({ label: "Offer", state: "upcoming", at: null });
    const joined = submissionTimeline(submission("JOINED"), FULL_HISTORY, TODAY);
    expect(joined.steps[5]).toMatchObject({ label: "Offer", state: "done", at: null });
  });
});

describe("submissionTimeline dates", () => {
  it("dates Submitted from the submission and the rest only from the history", () => {
    const t = submissionTimeline(submission("JOINED"), FULL_HISTORY, TODAY);
    expect(t.steps.map((s) => s.at)).toEqual([
      SUBMITTED_AT,
      null,
      null,
      "2026-11-05T06:00:00.000Z", // the first interview step, not the later "Done"
      "2026-11-12T06:00:00.000Z",
      null,
      "2026-11-20T06:00:00.000Z",
      null,
      null,
    ]);
  });

  it("shows no date while the history is empty", () => {
    const t = submissionTimeline(submission("SELECTED"), [], TODAY);
    expect(t.steps.map((s) => s.at)).toEqual([SUBMITTED_AT, null, null, null, null, null, null, null, null]);
  });

  it("takes the earliest time of a step whatever the order", () => {
    const history = [step("SCHEDULED", "2026-11-09T06:00:00.000Z"), step("SCHEDULED", "2026-11-05T06:00:00.000Z"), step("DONE", "2026-11-07T06:00:00.000Z")];
    expect(submissionTimeline(submission("INTERVIEW_COMPLETED"), history, TODAY).steps[3]?.at).toBe("2026-11-05T06:00:00.000Z");
  });

  it("does not date a step the stage has moved back from", () => {
    // Selected once, then back to interview: Selected is upcoming again and shows no date.
    const t = submissionTimeline(submission("INTERVIEW_SCHEDULED"), FULL_HISTORY, TODAY);
    expect(t.steps[4]).toMatchObject({ label: "Selected", state: "upcoming", at: null });
    expect(t.steps[6]).toMatchObject({ label: "Joined", state: "upcoming", at: null });
  });
});

describe("submissionTimeline payout steps", () => {
  const joined = (name: string) => submissionTimeline(submission("JOINED", { status: "JOINING", payout: PAYOUTS[name] ?? null }), FULL_HISTORY, TODAY);

  it("keeps both payout steps upcoming with no payout in the data (none raised, or a recruiter seat)", () => {
    const t = joined("none");
    expect(current(t)).toBe("Joined");
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
    expect(t.nextSteps).toContain("only your agency's main login sees payouts");
  });

  it("is Payout eligible for a payout due before today, or today, and not on hold", () => {
    for (const name of ["due", "due today"]) {
      const t = joined(name);
      expect(current(t)).toBe("Payout eligible");
      expect(t.steps[8]).toMatchObject({ label: "Paid", state: "upcoming" });
      expect(t.status).toEqual({ label: "Payout eligible", tone: "success" });
    }
    expect(joined("due").nextSteps).toBe("The payout has been due since 3 Dec 2026. First Attempt pays it after its checks.");
  });

  it("stays at Joined for a payout that is not due yet, and says when it is", () => {
    const t = joined("due later");
    expect(current(t)).toBe("Joined");
    expect(t.nextSteps).toBe("The candidate has joined. The payout becomes due on 11 Dec 2026.");
  });

  it("stays at Joined for a payout on hold, even past its due day", () => {
    const t = joined("on hold");
    expect(current(t)).toBe("Joined");
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
    expect(t.nextSteps).toBe("The candidate has joined. The payout is on hold, so it is not payable yet.");
  });

  it("stays at Joined for a cancelled payout", () => {
    const t = joined("cancelled");
    expect(current(t)).toBe("Joined");
    expect(t.nextSteps).toBe("The candidate has joined. The payout for this placement was cancelled.");
  });

  it("is Paid for a paid payout: every earlier step done, and the day in words (never a time)", () => {
    const t = joined("paid");
    expect(states(t)).toEqual(["done", "done", "done", "done", "done", "done", "done", "done", "current"]);
    expect(t.steps[7]?.at).toBeNull();
    expect(t.steps[8]?.at).toBeNull();
    expect(t.status).toEqual({ label: "Paid", tone: "success" });
    expect(t.nextSteps).toBe("The payout was paid on 5 Dec 2026. The amount is on the Payouts page.");
  });

  it("says paid without a day when the API sent none", () => {
    const t = submissionTimeline(submission("JOINED", { payout: payout({ status: "PAID", paidOn: null }) }), [], TODAY);
    expect(t.nextSteps).toBe("The payout was paid. The amount is on the Payouts page.");
  });

  it.each(["INTERESTED", "SCREENING", "INTERVIEW_COMPLETED", "SELECTED"] as const)("ignores a payout before Joined (%s)", (stage) => {
    const t = submissionTimeline(submission(stage, { payout: PAYOUTS.paid ?? null }), FULL_HISTORY, TODAY);
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
  });
});

describe("submissionTimeline for a dropped or rejected candidate", () => {
  const dropped = (status: VendorCandidateStatus, history: TimelineHistoryStep[], extra: Partial<TimelineSubmission> = {}) =>
    submissionTimeline(submission("DROPPED", { status, statusLabel: null, ...extra }), history, TODAY);

  it("ends at the furthest step its history proves", () => {
    const t = dropped("REJECTED", [step("REJECTED", "2026-11-10T06:00:00.000Z"), step("DONE", "2026-11-08T06:00:00.000Z"), step("SCHEDULED", "2026-11-05T06:00:00.000Z")]);
    expect(current(t)).toBe("Interview");
    expect(states(t).slice(4)).toEqual(["upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(t.nextSteps).toBe("This submission has ended. Nothing more is needed from you for it.");
  });

  it("ends at Submitted when the history proves nothing more", () => {
    expect(current(dropped("DROPPED", []))).toBe("Submitted");
    expect(current(dropped("NOT_INTERESTED", [step("NOT_INTERESTED", "2026-11-03T06:00:00.000Z")]))).toBe("Submitted");
  });

  it.each([
    ["REJECTED", "Rejected", "danger"],
    ["NOT_INTERESTED", "Not interested", "warning"],
    ["DROPPED", "Dropped", "danger"],
  ] as const)("shows the %s pill in the shared words", (status, label, tone) => {
    expect(dropped(status, []).status).toEqual({ label, tone });
  });

  it("uses the API's status label when it sends one, and Dropped when it sends no status", () => {
    expect(dropped("REJECTED", [], { statusLabel: "Not shortlisted" }).status.label).toBe("Not shortlisted");
    expect(submissionTimeline(submission("DROPPED"), [], TODAY).status).toEqual({ label: "Dropped", tone: "danger" });
  });

  it("does not call a dropped joiner payout eligible, but keeps a payout that was paid", () => {
    const due = dropped("DROPPED", FULL_HISTORY, { payout: PAYOUTS.due ?? null });
    expect(current(due)).toBe("Joined");
    const paid = dropped("DROPPED", FULL_HISTORY, { payout: PAYOUTS.paid ?? null });
    expect(current(paid)).toBe("Paid");
    expect(paid.status.label).toBe("Dropped");
  });
});

describe("submissionTimeline next steps", () => {
  it.each([
    [null, "The candidate is saved but not put forward for a job yet. Use Put forward in My submissions."],
    ["INTERESTED", "First Attempt is reviewing the profile before screening."],
    ["CV_SUBMITTED", "First Attempt is reviewing the profile before screening."],
    ["SCREENING", "First Attempt is screening the candidate and decides whether to shortlist them."],
    ["INTERVIEW_SCHEDULED", "The interview is scheduled. First Attempt records the result after it."],
    ["INTERVIEW_COMPLETED", "The interview is done. First Attempt records the decision."],
    ["SELECTED", "The candidate is selected. First Attempt handles the offer and the joining date."],
  ] as const)("stage %s", (stage, text) => {
    expect(submissionTimeline(submission(stage), [], TODAY).nextSteps).toBe(text);
  });

  it("uses info until Selected and success from it", () => {
    expect(submissionTimeline(submission("INTERVIEW_COMPLETED"), [], TODAY).status.tone).toBe("info");
    expect(submissionTimeline(submission("SELECTED"), [], TODAY).status.tone).toBe("success");
  });
});

describe("VENDOR_STATUS_TONE", () => {
  it("has a tone for every vendor-visible status", () => {
    expect(Object.keys(VENDOR_STATUS_TONE).sort()).toEqual([...VENDOR_CANDIDATE_STATUSES].sort());
  });
});
