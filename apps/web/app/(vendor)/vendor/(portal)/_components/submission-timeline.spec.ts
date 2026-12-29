import { APPLICATION_CALL_STATUSES, STAGE_LABEL, STAGES, VENDOR_CANDIDATE_STATUSES, type Stage, type VendorCandidateStatus } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { NOT_PUT_FORWARD_LABEL, submissionTimeline as timelineOf, TIMELINE_STEPS, VENDOR_STATUS_TONE, vendorCallStatus, vendorStageLabel, type TimelineHistoryStep, type TimelineSubmission } from "./submission-timeline";

const submissionTimeline = (submission: TimelineSubmission, history: readonly TimelineHistoryStep[]) => timelineOf(submission, history, "Kumar Staffing");

const SUBMITTED_AT = "2026-11-01T18:45:00.000Z";

type Payout = NonNullable<TimelineSubmission["payout"]>;
// `eligible` is the API's: the Payouts page's Due or Overdue (the client paid), never worked out from the days here.
const payout = (extra: Partial<Payout> = {}): Payout => ({ status: "DUE", onHold: false, dueOn: "2026-12-03", paidOn: null, eligible: true, waitsFor: null, ...extra });

const PAYOUTS: Record<string, Payout | null> = {
  none: null,
  due: payout(),
  // The client has not paid: "Expected" on the Payouts page, whatever the payout's own due day.
  expected: payout({ eligible: false }),
  "expected, due day far off": payout({ eligible: false, dueOn: "2027-03-01" }),
  "on hold": payout({ onHold: true, eligible: false }),
  paid: payout({ status: "PAID", paidOn: "2026-12-05", eligible: false }),
  cancelled: payout({ status: "CANCELLED", eligible: false }),
};

const submission = (stage: Stage | null, extra: Partial<TimelineSubmission> = {}): TimelineSubmission => ({
  stage,
  status: null,
  statusLabel: null,
  submittedAt: SUBMITTED_AT,
  payout: null,
  payoutAwaitsInvoice: false,
  // A complete candidate: nothing the put-forward gate would refuse.
  resume: { fileName: "deepa.pdf", mimeType: "application/pdf", sizeBytes: 1000, uploadedAt: SUBMITTED_AT },
  experienceMonths: 30,
  currentLocation: "Pune",
  currentCtcPaise: 24_000_000,
  expectedCtcPaise: 30_000_000,
  noticePeriodDays: 30,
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
  const stages: Stage[] = [...STAGES];
  const statuses: (VendorCandidateStatus | null)[] = [null, ...VENDOR_CANDIDATE_STATUSES];

  it.each(stages.flatMap((stage) => statuses.flatMap((status) => Object.keys(PAYOUTS).map((name) => [stage, status, name] as const))))(
    "stage %s, status %s, payout %s: nine steps, exactly one current, done before it and upcoming after it",
    (stage, status, name) => {
      for (const history of [[], FULL_HISTORY]) {
        const t = submissionTimeline(submission(stage, { status, statusLabel: status ? "Label" : null, payout: PAYOUTS[name] ?? null }), history);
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
    ["INTERESTED", "Submitted"],
    ["CV_SUBMITTED", "Submitted"],
    ["SCREENING", "Under screening"],
    ["INTERVIEW_SCHEDULED", "Interview"],
    ["INTERVIEW_COMPLETED", "Interview"],
    ["SELECTED", "Selected"],
    ["JOINED", "Joined"],
  ] as const)("stage %s is at %s", (stage, label) => {
    const t = submissionTimeline(submission(stage), []);
    expect(current(t)).toBe(label);
    expect(t.status.label).toBe(label);
  });

  it("marks Shortlisted and Offer done only once a later step is proven, and never dates them", () => {
    const screening = submissionTimeline(submission("SCREENING"), []);
    expect(screening.steps[2]).toMatchObject({ label: "Shortlisted", state: "upcoming", at: null });
    const interview = submissionTimeline(submission("INTERVIEW_SCHEDULED"), FULL_HISTORY);
    expect(interview.steps[1]).toMatchObject({ label: "Under screening", state: "done", at: null });
    expect(interview.steps[2]).toMatchObject({ label: "Shortlisted", state: "done", at: null });
    const selected = submissionTimeline(submission("SELECTED"), FULL_HISTORY);
    expect(selected.steps[5]).toMatchObject({ label: "Offer", state: "upcoming", at: null });
    const joined = submissionTimeline(submission("JOINED"), FULL_HISTORY);
    expect(joined.steps[5]).toMatchObject({ label: "Offer", state: "done", at: null });
  });
});

describe("submissionTimeline dates", () => {
  it("dates Submitted from the submission and the rest only from the history", () => {
    const t = submissionTimeline(submission("JOINED"), FULL_HISTORY);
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
    const t = submissionTimeline(submission("SELECTED"), []);
    expect(t.steps.map((s) => s.at)).toEqual([SUBMITTED_AT, null, null, null, null, null, null, null, null]);
  });

  it("takes the earliest time of a step whatever the order", () => {
    const history = [step("SCHEDULED", "2026-11-09T06:00:00.000Z"), step("SCHEDULED", "2026-11-05T06:00:00.000Z"), step("DONE", "2026-11-07T06:00:00.000Z")];
    expect(submissionTimeline(submission("INTERVIEW_COMPLETED"), history).steps[3]?.at).toBe("2026-11-05T06:00:00.000Z");
  });

  it("does not date a step the stage has moved back from", () => {
    // Selected once, then back to interview: Selected is upcoming again and shows no date.
    const t = submissionTimeline(submission("INTERVIEW_SCHEDULED"), FULL_HISTORY);
    expect(t.steps[4]).toMatchObject({ label: "Selected", state: "upcoming", at: null });
    expect(t.steps[6]).toMatchObject({ label: "Joined", state: "upcoming", at: null });
  });
});

describe("submissionTimeline payout steps", () => {
  const joined = (name: string) => submissionTimeline(submission("JOINED", { status: "JOINING", payout: PAYOUTS[name] ?? null }), FULL_HISTORY);

  it("keeps both payout steps upcoming with no payout in the data (none raised, or a recruiter seat)", () => {
    const t = joined("none");
    expect(current(t)).toBe("Joined");
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
    expect(t.nextSteps).toContain("only your agency's main login sees payouts");
  });

  it("is Payout eligible once the API says so (due and the client paid): Joined done, Paid upcoming", () => {
    const t = joined("due");
    expect(current(t)).toBe("Payout eligible");
    expect(states(t).slice(0, 7).every((s) => s === "done")).toBe(true);
    expect(t.steps[8]).toMatchObject({ label: "Paid", state: "upcoming" });
    expect(t.status).toEqual({ label: "Payout eligible", tone: "success" });
    expect(t.nextSteps).toBe("The payout is due: it is under Due on the Payouts page. Kumar Staffing pays it after its checks.");
  });

  // T-2396: the timeline said "due since 3 Dec" for a payout the Payouts page listed under Expected.
  it.each(["expected", "expected, due day far off"])("stays at Joined while the client has not paid (%s), whatever the payout's own due day, and names no day", (name) => {
    const t = joined(name);
    expect(current(t)).toBe("Joined");
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
    expect(t.nextSteps).toBe("The candidate has joined. The payout is under Expected on the Payouts page: it becomes due after the client pays for this placement.");
    expect(t.nextSteps).not.toMatch(/\d{4}/);
  });

  it("never works eligibility out from the due day itself", () => {
    const past = submissionTimeline(submission("JOINED", { payout: payout({ eligible: false, dueOn: "2020-01-01" }) }), FULL_HISTORY);
    expect(current(past)).toBe("Joined");
    const future = submissionTimeline(submission("JOINED", { payout: payout({ eligible: true, dueOn: "2099-01-01" }) }), FULL_HISTORY);
    expect(current(future)).toBe("Payout eligible");
  });

  it.each([
    ["REPLACEMENT_PERIOD", "it becomes due once the replacement period is over. The day is on the Payouts page."],
    ["REVIEW", "it is under review, and becomes due once that is done."],
  ] as const)("says what an expected payout waits for, not always the client (%s, T-2508)", (waitsFor, end) => {
    const t = submissionTimeline(submission("JOINED", { payout: payout({ eligible: false, waitsFor }) }), FULL_HISTORY);
    expect(t.nextSteps).toBe(`The candidate has joined. The payout is under Expected on the Payouts page: ${end}`);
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
    const t = submissionTimeline(submission("JOINED", { payout: payout({ status: "PAID", paidOn: null }) }), []);
    expect(t.nextSteps).toBe("The payout was paid. The amount is on the Payouts page.");
  });

  it.each(["INTERESTED", "SCREENING", "INTERVIEW_COMPLETED", "SELECTED"] as const)("ignores a payout before Joined (%s)", (stage) => {
    const t = submissionTimeline(submission(stage, { payout: PAYOUTS.paid ?? null }), FULL_HISTORY);
    expect(states(t).slice(7)).toEqual(["upcoming", "upcoming"]);
  });
});

describe("submissionTimeline for a dropped or rejected candidate", () => {
  const dropped = (status: VendorCandidateStatus, history: TimelineHistoryStep[], extra: Partial<TimelineSubmission> = {}) =>
    submissionTimeline(submission("DROPPED", { status, statusLabel: null, ...extra }), history);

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
    expect(submissionTimeline(submission("DROPPED"), []).status).toEqual({ label: "Dropped", tone: "danger" });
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
    ["INTERESTED", "Kumar Staffing is reviewing the profile before screening."],
    ["CV_SUBMITTED", "Kumar Staffing is reviewing the profile before screening."],
    ["SCREENING", "Kumar Staffing is screening the candidate and decides whether to shortlist them."],
    ["INTERVIEW_SCHEDULED", "The interview is scheduled. Kumar Staffing records the result after it."],
    ["INTERVIEW_COMPLETED", "The interview is done. Kumar Staffing records the decision."],
    ["SELECTED", "The candidate is selected. Kumar Staffing handles the offer and the joining date."],
  ] as const)("stage %s", (stage, text) => {
    expect(submissionTimeline(submission(stage), []).nextSteps).toBe(text);
  });

  it("uses info until Selected and success from it", () => {
    expect(submissionTimeline(submission("INTERVIEW_COMPLETED"), []).status.tone).toBe("info");
    expect(submissionTimeline(submission("SELECTED"), []).status.tone).toBe("success");
  });
});

describe("submissionTimeline for a candidate saved but not put forward (T-2396)", () => {
  const saved = (extra: Partial<TimelineSubmission> = {}, history: TimelineHistoryStep[] = []) => submissionTimeline(submission(null, extra), history);

  it("claims no step: nine upcoming steps, none current or done, and no date (not even the day it was saved)", () => {
    for (const history of [[], FULL_HISTORY]) {
      const t = saved({}, history);
      expect(t.steps.map((s) => s.label)).toEqual(labels);
      expect(states(t)).toEqual(Array.from({ length: 9 }, () => "upcoming"));
      expect(t.steps.every((s) => s.at === null)).toBe(true);
    }
  });

  it("shows the Not put forward pill as a warning, never Submitted", () => {
    expect(saved().status).toEqual({ label: NOT_PUT_FORWARD_LABEL, tone: "warning" });
    expect(NOT_PUT_FORWARD_LABEL).toBe("Not put forward");
    expect(saved({ status: "SELECTED", statusLabel: "Selected" }).status.label).toBe(NOT_PUT_FORWARD_LABEL);
  });

  it("ignores a payout: there is no placement without a pipeline entry", () => {
    expect(states(saved({ payout: PAYOUTS.paid ?? null })).slice(7)).toEqual(["upcoming", "upcoming"]);
  });

  it("tells a complete candidate's vendor to put them forward", () => {
    expect(saved().nextSteps).toBe("This candidate is saved, but not put forward for a job yet. Use Put forward in My submissions to send them for one of your jobs.");
  });

  it("counts zero as filled in: a fresher on no pay who can join at once is complete", () => {
    expect(saved({ experienceMonths: 0, currentCtcPaise: 0, expectedCtcPaise: 0, noticePeriodDays: 0 }).nextSteps).toContain("Use Put forward in My submissions");
  });

  it("sends a vendor whose only gap is the resume to add it, which the portal lets them do", () => {
    expect(saved({ resume: null }).nextSteps).toBe("This candidate is saved, but not put forward for a job yet. Add the resume in My submissions, then use Put forward.");
  });

  it("names the fields only Kumar Staffing can complete, in the gate's words and order", () => {
    expect(saved({ expectedCtcPaise: null }).nextSteps).toBe(
      "This candidate is saved, but not put forward for a job yet. It cannot be put forward until these details are filled in: expected CTC. You cannot change a saved candidate's details here, so ask Kumar Staffing to complete them. Then use Put forward in My submissions.",
    );
    expect(saved({ noticePeriodDays: null, currentLocation: "  ", experienceMonths: null, currentCtcPaise: null, expectedCtcPaise: null }).nextSteps).toContain(
      "until these details are filled in: experience, current location, current CTC, expected CTC, notice period. You cannot",
    );
  });

  it("asks for both when the resume and a detail are missing", () => {
    expect(saved({ resume: null, expectedCtcPaise: null }).nextSteps).toBe(
      "This candidate is saved, but not put forward for a job yet. It cannot be put forward until these details are filled in: expected CTC. You cannot change a saved candidate's details here, so ask Kumar Staffing to complete them. Add the resume in My submissions. Then use Put forward in My submissions.",
    );
  });
});

describe("VENDOR_STATUS_TONE", () => {
  it("has a tone for every vendor-visible status", () => {
    expect(Object.keys(VENDOR_STATUS_TONE).sort()).toEqual([...VENDOR_CANDIDATE_STATUSES].sort());
  });
});

describe("vendorStageLabel (T-2528)", () => {
  it("reads the first stage's default name as Submitted and keeps every other default", () => {
    for (const stage of STAGES) expect(vendorStageLabel(stage, STAGE_LABEL[stage])).toBe(stage === "INTERESTED" ? "Submitted" : STAGE_LABEL[stage]);
    expect(vendorStageLabel("INTERESTED", null)).toBe("Submitted");
    expect(vendorStageLabel("SCREENING", null)).toBe("Screening");
  });

  it("keeps the name an agency gave a stage", () => {
    expect(vendorStageLabel("INTERESTED", "New lead")).toBe("New lead");
    expect(vendorStageLabel("SCREENING", "Interested")).toBe("Interested");
  });
});

describe("vendorCallStatus (T-2528, D-22523)", () => {
  it("is NOT_CALLED until a call is logged, with a job or with none (T-2561)", () => {
    expect(vendorCallStatus({ status: null, callStatus: null })).toBe("NOT_CALLED");
    for (const status of VENDOR_CANDIDATE_STATUSES) expect(vendorCallStatus({ status, callStatus: null })).toBe("NOT_CALLED");
  });

  it("gives each logged status while the row has no status of its own, as with no live job (T-2561)", () => {
    for (const callStatus of APPLICATION_CALL_STATUSES) expect(vendorCallStatus({ status: null, callStatus })).toBe(callStatus);
  });

  it("hides only a call answer the row's status contradicts", () => {
    const hidden = APPLICATION_CALL_STATUSES.flatMap((callStatus) =>
      VENDOR_CANDIDATE_STATUSES.filter((status) => vendorCallStatus({ status, callStatus }) === null).map((status) => `${callStatus}/${status}`),
    );
    expect(hidden).toEqual(["INTERESTED/NOT_INTERESTED", "NOT_INTERESTED/SCHEDULED", "NOT_INTERESTED/DONE", "NOT_INTERESTED/SELECTED", "NOT_INTERESTED/JOINING"]);
  });
});

describe("a payout whose amount waits for the client's invoice (T-2561, D-22561)", () => {
  const SET_LATER = "The payout amount is set once the client is invoiced. It then shows on the Payouts page.";
  const next = (stage: Stage, extra: Partial<TimelineSubmission> = {}) => submissionTimeline(submission(stage, extra), FULL_HISTORY).nextSteps;

  it("says so at Joined and after a drop the client still pays for", () => {
    expect(next("JOINED", { payoutAwaitsInvoice: true })).toBe(`The candidate has joined. ${SET_LATER}`);
    expect(next("DROPPED", { payoutAwaitsInvoice: true })).toBe(`This submission has ended. ${SET_LATER}`);
  });

  it("says nothing of it when nothing waits, and a payout always wins", () => {
    expect(next("JOINED")).toContain("once a payout is raised");
    expect(next("DROPPED")).toBe("This submission has ended. Nothing more is needed from you for it.");
    expect(next("JOINED", { payoutAwaitsInvoice: true, payout: payout({ eligible: false }) })).toContain("under Expected on the Payouts page");
    expect(next("DROPPED", { payoutAwaitsInvoice: true, payout: payout({ status: "CANCELLED", eligible: false }) })).not.toContain("invoiced");
  });

  it("leaves both payout steps upcoming", () => {
    expect(current(submissionTimeline(submission("JOINED", { payoutAwaitsInvoice: true }), FULL_HISTORY))).toBe("Joined");
  });
});
