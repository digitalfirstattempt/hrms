import { describe, expect, it } from "vitest";
import {
  rescheduledStatus,
  buildQuickEditBody,
  isOutcomeChange,
  newResultOf,
  quickEditPlan,
  reasonRequired,
  resultAsksApproval,
  resultHint,
  textDiffers,
  type QuickEdit,
  type UpdatableInterview,
} from "./interview-update";

const interview = (over: Partial<UpdatableInterview> = {}): UpdatableInterview => ({
  status: "SCHEDULED",
  result: null,
  notes: null,
  submission: { stage: "INTERVIEW_SCHEDULED" },
  ...over,
});

const edit = (over: Partial<QuickEdit> = {}): QuickEdit => ({ status: "SCHEDULED", result: "", notes: "", note: "", ...over });

describe("resultHint", () => {
  it("names the stages as the agency renamed them (T-2508)", () => {
    expect(resultHint((stage) => (stage === "DROPPED" ? "Closed" : "Offer"))).toBe("Moves the candidate: Selected, Rejected or Not interested (Closed), Hold (Offer hold).");
  });
});

describe("textDiffers", () => {
  it("compares the trimmed text and treats blank as none", () => {
    expect(textDiffers("", null)).toBe(false);
    expect(textDiffers("   ", null)).toBe(false);
    expect(textDiffers(" Good fit ", "Good fit")).toBe(false);
    expect(textDiffers("Good fit", "Good")).toBe(true);
    expect(textDiffers("", "Good fit")).toBe(true);
    expect(textDiffers("x", undefined)).toBe(true);
    expect(textDiffers("", undefined)).toBe(false);
  });
});

describe("isOutcomeChange", () => {
  it("is true for a change to Completed, No show or Cancelled", () => {
    expect(isOutcomeChange(interview(), "COMPLETED")).toBe(true);
    expect(isOutcomeChange(interview(), "NO_SHOW")).toBe(true);
    expect(isOutcomeChange(interview(), "CANCELLED")).toBe(true);
  });

  it("is false for no change and for going back to Scheduled", () => {
    expect(isOutcomeChange(interview(), "SCHEDULED")).toBe(false);
    expect(isOutcomeChange(interview({ status: "COMPLETED" }), "COMPLETED")).toBe(false);
    expect(isOutcomeChange(interview({ status: "NO_SHOW" }), "SCHEDULED")).toBe(false);
  });
});

describe("newResultOf", () => {
  it("is the chosen result while Completed and when it differs from the stored one", () => {
    expect(newResultOf(interview(), "COMPLETED", "REJECTED")).toBe("REJECTED");
    expect(newResultOf(interview({ status: "COMPLETED", result: "HOLD" }), "COMPLETED", "SELECTED")).toBe("SELECTED");
  });

  it("is undefined when none is chosen, it is unchanged or the status is not Completed", () => {
    expect(newResultOf(interview(), "COMPLETED", "")).toBeUndefined();
    expect(newResultOf(interview({ status: "COMPLETED", result: "HOLD" }), "COMPLETED", "HOLD")).toBeUndefined();
    expect(newResultOf(interview(), "NO_SHOW", "REJECTED")).toBeUndefined();
    expect(newResultOf(interview({ status: "COMPLETED", result: "HOLD" }), "SCHEDULED", "REJECTED")).toBeUndefined();
  });
});

describe("resultAsksApproval", () => {
  it("is true for a Recruiter's result that selects or drops", () => {
    expect(resultAsksApproval("RECRUITER", interview(), "SELECTED")).toBe(true);
    expect(resultAsksApproval("RECRUITER", interview(), "REJECTED")).toBe(true);
    expect(resultAsksApproval("RECRUITER", interview(), "NOT_INTERESTED")).toBe(true);
  });

  it("is false for a Team Lead, Manager and Owner, who move directly", () => {
    for (const role of ["TL", "MANAGER", "BOSS"] as const) {
      expect(resultAsksApproval(role, interview(), "SELECTED")).toBe(false);
      expect(resultAsksApproval(role, interview(), "REJECTED")).toBe(false);
    }
  });

  it("is false for Hold (the candidate stays at Interview completed), a candidate already at the target and no result", () => {
    expect(resultAsksApproval("RECRUITER", interview({ submission: { stage: "INTERVIEW_COMPLETED" } }), "HOLD")).toBe(false);
    expect(resultAsksApproval("RECRUITER", interview({ submission: { stage: "SELECTED" } }), "SELECTED")).toBe(false);
    expect(resultAsksApproval("RECRUITER", interview({ submission: { stage: "DROPPED" } }), "REJECTED")).toBe(false);
    expect(resultAsksApproval("RECRUITER", interview(), undefined)).toBe(false);
  });
});

describe("reasonRequired", () => {
  const base = { moved: false, outcome: false, newResult: undefined, detailsEdited: false } as const;

  it("is false when nothing needs one", () => {
    expect(reasonRequired(base)).toBe(false);
  });

  it("is true for a new time", () => {
    expect(reasonRequired({ ...base, moved: true })).toBe(true);
  });

  it("is true for an outcome status", () => {
    expect(reasonRequired({ ...base, outcome: true })).toBe(true);
  });

  it("needs none for Completed with a Selected result", () => {
    expect(reasonRequired({ ...base, outcome: true, newResult: "SELECTED" })).toBe(false);
  });

  it("is true for Rejected, Not interested and Hold, even without an outcome change", () => {
    for (const newResult of ["REJECTED", "NOT_INTERESTED", "HOLD"] as const) {
      expect(reasonRequired({ ...base, outcome: true, newResult })).toBe(true);
      expect(reasonRequired({ ...base, newResult })).toBe(true);
    }
  });

  it("is true for a details edit, also next to a Selected result", () => {
    expect(reasonRequired({ ...base, detailsEdited: true })).toBe(true);
    expect(reasonRequired({ ...base, outcome: true, newResult: "SELECTED", detailsEdited: true })).toBe(true);
  });
});

describe("quickEditPlan", () => {
  it("is unchanged when nothing differs", () => {
    const plan = quickEditPlan("RECRUITER", interview({ notes: "Good" }), edit({ notes: " Good " }));
    expect(plan).toEqual({ newResult: undefined, notesEdited: false, statusChanged: false, changed: false, asksApproval: false, reasonRequired: false });
  });

  it("needs a reason for a remark edit", () => {
    const plan = quickEditPlan("TL", interview(), edit({ notes: "Call back" }));
    expect(plan.notesEdited).toBe(true);
    expect(plan.changed).toBe(true);
    expect(plan.reasonRequired).toBe(true);
  });

  it("needs a reason for No show and none for a plain move back to Scheduled", () => {
    expect(quickEditPlan("TL", interview(), edit({ status: "NO_SHOW" })).reasonRequired).toBe(true);
    const back = quickEditPlan("TL", interview({ status: "NO_SHOW" }), edit({ status: "SCHEDULED" }));
    expect(back.statusChanged).toBe(true);
    expect(back.reasonRequired).toBe(false);
  });

  it("needs none for Completed with Selected, and asks approval for a Recruiter only", () => {
    const recruiter = quickEditPlan("RECRUITER", interview(), edit({ status: "COMPLETED", result: "SELECTED" }));
    expect(recruiter).toMatchObject({ newResult: "SELECTED", reasonRequired: false, asksApproval: true, changed: true });
    expect(quickEditPlan("MANAGER", interview(), edit({ status: "COMPLETED", result: "SELECTED" })).asksApproval).toBe(false);
  });

  it("needs a reason for a Rejected result", () => {
    expect(quickEditPlan("TL", interview(), edit({ status: "COMPLETED", result: "REJECTED" })).reasonRequired).toBe(true);
  });

  it("counts a result on an already Completed round as a change", () => {
    const plan = quickEditPlan("TL", interview({ status: "COMPLETED" }), edit({ status: "COMPLETED", result: "HOLD" }));
    expect(plan).toMatchObject({ statusChanged: false, newResult: "HOLD", changed: true, reasonRequired: true });
  });
});

describe("buildQuickEditBody", () => {
  it("sends only what changed and never a time", () => {
    expect(buildQuickEditBody("TL", interview(), edit({ status: "NO_SHOW", note: " Did not pick up " }))).toEqual({ status: "NO_SHOW", note: "Did not pick up" });
  });

  it("sends the status and result together for a result", () => {
    expect(buildQuickEditBody("TL", interview(), edit({ status: "COMPLETED", result: "REJECTED", note: "Weak" }))).toEqual({ status: "COMPLETED", result: "REJECTED", note: "Weak" });
  });

  it("sends only the result for an already Completed round", () => {
    expect(buildQuickEditBody("TL", interview({ status: "COMPLETED" }), edit({ status: "COMPLETED", result: "SELECTED" }))).toEqual({ result: "SELECTED" });
  });

  it("sends the trimmed remark, and null for a blank one that clears it", () => {
    expect(buildQuickEditBody("TL", interview(), edit({ notes: "  Call back  ", note: "Update" }))).toEqual({ notes: "Call back", note: "Update" });
    expect(buildQuickEditBody("TL", interview({ notes: "Old" }), edit({ notes: "   ", note: "Cleared" }))).toEqual({ notes: null, note: "Cleared" });
  });

  it("leaves the unchanged remark out and a blank reason out", () => {
    expect(buildQuickEditBody("TL", interview({ notes: "Old" }), edit({ notes: "Old", note: "   " }))).toEqual({});
  });

  it("drops a result picked before the status left Completed", () => {
    expect(buildQuickEditBody("TL", interview(), edit({ status: "CANCELLED", result: "REJECTED", note: "Client cancelled" }))).toEqual({ status: "CANCELLED", note: "Client cancelled" });
  });
});

describe("rescheduledStatus (T-2509)", () => {
  it("re-opens a missed or cancelled round only when it moves; Completed and Scheduled stay", () => {
    expect(rescheduledStatus("NO_SHOW", true)).toBe("SCHEDULED");
    expect(rescheduledStatus("CANCELLED", true)).toBe("SCHEDULED");
    expect(rescheduledStatus("COMPLETED", true)).toBe("COMPLETED");
    expect(rescheduledStatus("SCHEDULED", true)).toBe("SCHEDULED");
    expect(rescheduledStatus("NO_SHOW", false)).toBe("NO_SHOW");
    expect(rescheduledStatus("CANCELLED", false)).toBe("CANCELLED");
  });
});
