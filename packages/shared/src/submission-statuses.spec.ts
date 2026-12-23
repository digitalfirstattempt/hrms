import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { STAGES } from "./stages.js";
import { INTERVIEW_STATUS_LABEL } from "./interviews.js";
import {
  INTERVIEW_RESULTS,
  moveMustBookRound,
  isLineupNotInterested,
  isRejectionOvertaken,
  lineupOutcomeLabel,
  lineupOutcomeParts,
  lineupStageLabel,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_MOVE,
  INTERVIEW_STATUS_TRIGGER,
  NO_SHOW_DROPS_FROM,
  NO_SHOW_MOVE,
  INTERVIEW_RESULT_POST_STATUS,
  POST_INTERVIEW_STATUSES,
  POST_INTERVIEW_STATUS_LABEL,
  REPROCESS_DROP_STATUSES,
  SUBMISSION_STATUSES,
  SUBMISSION_STATUS_LABEL,
  SUBMISSION_STATUS_STAGE,
  LINEUP_MANAGER_ROLES,
  LINEUP_REMARK_MAX,
  LINEUP_LABEL_FILTERS,
  LINEUP_LABEL_FILTER_LABEL,
  LINEUP_STAGES,
  APPROVAL_POST_INTERVIEW_STATUSES,
  POST_INTERVIEW_NEEDS_APPROVAL,
  POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE,
  canSetPostInterviewStatus,
  postInterviewStatusesFor,
  canSeeLineupMoney,
  canWriteManagerRemark,
  completedRoundPostStatus,
  interviewResultNeedsReason,
  noShowDrops,
  statusesForStage,
} from "./submission-statuses.js";

describe("SUBMISSION_STATUSES", () => {
  it("covers every status of the add-on spec, each mapped to one existing stage", () => {
    expect(Object.keys(SUBMISSION_STATUS_STAGE).sort()).toEqual([...SUBMISSION_STATUSES].sort());
    for (const s of SUBMISSION_STATUSES) {
      expect(STAGES).toContain(SUBMISSION_STATUS_STAGE[s]);
    }
  });

  it("has a unique, non-empty label for every status", () => {
    const labels = SUBMISSION_STATUSES.map((s) => SUBMISSION_STATUS_LABEL[s]);
    expect(labels.every((l) => l.trim().length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("lists the statuses of a stage, and none for a stage without", () => {
    expect(statusesForStage("DROPPED")).toEqual(["REJECTED", "NOT_INTERESTED", "NO_SHOW"]);
    expect(statusesForStage("JOINED")).toEqual([]);
    const all = STAGES.flatMap((stage) => statusesForStage(stage));
    expect(all.sort()).toEqual([...SUBMISSION_STATUSES].sort());
  });

  it("books interviews from a status of the Interview scheduled stage", () => {
    expect(SUBMISSION_STATUS_STAGE[INTERVIEW_STATUS_TRIGGER]).toBe("INTERVIEW_SCHEDULED");
  });
});

describe("NO_SHOW_MOVE", () => {
  it("drops the candidate with the No show status of the Dropped stage (T-2357)", () => {
    expect(NO_SHOW_MOVE).toEqual({ stage: "DROPPED", status: "NO_SHOW" });
    expect(SUBMISSION_STATUS_STAGE[NO_SHOW_MOVE.status]).toBe(NO_SHOW_MOVE.stage);
    // The Interviews page name for the same event (D-22469 line 7, T-2507).
    expect(SUBMISSION_STATUS_LABEL.NO_SHOW).toBe(INTERVIEW_STATUS_LABEL.NO_SHOW);
    expect(SUBMISSION_STATUS_LABEL.NO_SHOW).toBe("Not attended");
  });

  it("is not a status any interview result moves to", () => {
    const resultStatuses = INTERVIEW_RESULTS.map((r) => INTERVIEW_RESULT_MOVE[r].status);
    expect(resultStatuses).not.toContain("NO_SHOW");
  });
});

describe("noShowDrops (T-2357a)", () => {
  it("drops only from the interview stages", () => {
    expect([...NO_SHOW_DROPS_FROM]).toEqual(["INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED"]);
    for (const stage of STAGES) {
      expect(noShowDrops(stage)).toBe(stage === "INTERVIEW_SCHEDULED" || stage === "INTERVIEW_COMPLETED");
    }
  });
});

describe("INTERVIEW_RESULTS", () => {
  it("labels and maps every result to a stage and a status of that stage", () => {
    expect(Object.keys(INTERVIEW_RESULT_LABEL).sort()).toEqual([...INTERVIEW_RESULTS].sort());
    for (const r of INTERVIEW_RESULTS) {
      const { stage, status } = INTERVIEW_RESULT_MOVE[r];
      if (status) expect(SUBMISSION_STATUS_STAGE[status]).toBe(stage);
    }
  });

  it("needs a reason for every result but Selected", () => {
    expect(INTERVIEW_RESULTS.filter(interviewResultNeedsReason)).toEqual(["REJECTED", "NOT_INTERESTED", "HOLD"]);
  });
});

describe("REPROCESS_DROP_STATUSES (T-2358)", () => {
  it("lists Not interested, Rejected and No show, each a Dropped status", () => {
    expect([...REPROCESS_DROP_STATUSES]).toEqual(["NOT_INTERESTED", "REJECTED", "NO_SHOW"]);
    for (const s of REPROCESS_DROP_STATUSES) expect(SUBMISSION_STATUS_STAGE[s]).toBe("DROPPED");
  });
});

describe("POST_INTERVIEW_STATUSES (T-2469, D-22469)", () => {
  it("lists the eight Book1 outcomes in order", () => {
    expect([...POST_INTERVIEW_STATUSES]).toEqual([
      "INTERVIEW_DONE",
      "FIRST_ROUND_DONE",
      "SECOND_ROUND_DONE",
      "HR_SELECT",
      "SHORTLISTED",
      "SHARED_WITH_CLIENT",
      "SELECTED",
      "REJECTED",
    ]);
  });

  it("has a unique, non-empty label for every outcome", () => {
    expect(Object.keys(POST_INTERVIEW_STATUS_LABEL).sort()).toEqual([...POST_INTERVIEW_STATUSES].sort());
    const labels = POST_INTERVIEW_STATUSES.map((s) => POST_INTERVIEW_STATUS_LABEL[s]);
    expect(labels.every((l) => l.trim().length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(POST_INTERVIEW_STATUS_LABEL.HR_SELECT).toBe("HR select");
    expect(POST_INTERVIEW_STATUS_LABEL.SHARED_WITH_CLIENT).toBe("Shared with client");
  });

  it("leaves the stages and the stage-bound statuses as they were", () => {
    expect(STAGES).toHaveLength(8);
    expect(SUBMISSION_STATUSES).toHaveLength(8);
  });

  it("maps every interview result to an outcome", () => {
    expect(Object.keys(INTERVIEW_RESULT_POST_STATUS).sort()).toEqual([...INTERVIEW_RESULTS].sort());
    expect(INTERVIEW_RESULT_POST_STATUS).toEqual({
      SELECTED: "SELECTED",
      REJECTED: "REJECTED",
      NOT_INTERESTED: "REJECTED",
      HOLD: "SHORTLISTED",
    });
    for (const r of INTERVIEW_RESULTS) expect(POST_INTERVIEW_STATUSES).toContain(INTERVIEW_RESULT_POST_STATUS[r]);
  });

  it("names the round done for a completed round with no result", () => {
    expect(completedRoundPostStatus(1)).toBe("FIRST_ROUND_DONE");
    expect(completedRoundPostStatus(2)).toBe("SECOND_ROUND_DONE");
    expect(completedRoundPostStatus(3)).toBe("INTERVIEW_DONE");
    expect(completedRoundPostStatus(10)).toBe("INTERVIEW_DONE");
    expect(completedRoundPostStatus(0)).toBe("INTERVIEW_DONE");
  });
});

describe("Lineups (T-2471, D-22475)", () => {
  it("lists Selected, Joined and Dropped as the lineup stages, all real stages", () => {
    expect([...LINEUP_STAGES]).toEqual(["SELECTED", "JOINED", "DROPPED"]);
    for (const s of LINEUP_STAGES) expect(STAGES).toContain(s);
  });

  it("filters by the Not interested and Replacement labels, worded as on the row (T-2505)", () => {
    expect([...LINEUP_LABEL_FILTERS]).toEqual(["NOT_INTERESTED", "REPLACEMENT"]);
    expect(LINEUP_LABEL_FILTER_LABEL).toEqual({ NOT_INTERESTED: "Not interested", REPLACEMENT: "Replacement" });
    const row = { stage: "DROPPED" as const, status: "NOT_INTERESTED" as const };
    expect(lineupStageLabel(row, "Dropped")).toBe(LINEUP_LABEL_FILTER_LABEL.NOT_INTERESTED);
  });

  it("lets only the Owner and Managers write the manager remark", () => {
    expect([...LINEUP_MANAGER_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect(ROLES.filter(canWriteManagerRemark)).toEqual(["BOSS", "MANAGER"]);
    expect(canWriteManagerRemark("TL")).toBe(false);
    expect(canWriteManagerRemark("RECRUITER")).toBe(false);
    expect(canWriteManagerRemark("ACCOUNTS")).toBe(false);
  });

  it("shows the client money and labels to the Owner and Managers only", () => {
    expect(ROLES.filter(canSeeLineupMoney)).toEqual(["BOSS", "MANAGER"]);
  });

  it("caps a remark at 500 characters", () => {
    expect(LINEUP_REMARK_MAX).toBe(500);
  });
});

describe("Selected and Rejected outcomes need approval (T-2479, D-22479)", () => {
  it("lists Selected and Rejected, both real outcomes", () => {
    expect([...APPROVAL_POST_INTERVIEW_STATUSES]).toEqual(["SELECTED", "REJECTED"]);
    for (const s of APPROVAL_POST_INTERVIEW_STATUSES) expect(POST_INTERVIEW_STATUSES).toContain(s);
  });

  it("lets only the Owner and the client's Manager set Selected and Rejected (T-2516)", () => {
    for (const status of APPROVAL_POST_INTERVIEW_STATUSES) {
      for (const role of ROLES) {
        expect(canSetPostInterviewStatus(role, status, false), `${role} ${status}`).toBe(role === "BOSS");
        expect(canSetPostInterviewStatus(role, status, true), `${role} ${status}, the client's Manager`).toBe(true);
      }
    }
  });

  it("leaves every other outcome open to every role", () => {
    const open = POST_INTERVIEW_STATUSES.filter((s) => s !== "SELECTED" && s !== "REJECTED");
    for (const role of ROLES) {
      for (const s of open) expect(canSetPostInterviewStatus(role, s, false)).toBe(true);
    }
  });

  it("offers a Recruiter and a Team Lead six outcomes, the client's Manager and the Owner all eight, in list order", () => {
    for (const role of ["RECRUITER", "TL"] as const) {
      expect(postInterviewStatusesFor(role, false)).toEqual([
        "INTERVIEW_DONE",
        "FIRST_ROUND_DONE",
        "SECOND_ROUND_DONE",
        "HR_SELECT",
        "SHORTLISTED",
        "SHARED_WITH_CLIENT",
      ]);
    }
    expect(postInterviewStatusesFor("MANAGER", true)).toEqual([...POST_INTERVIEW_STATUSES]);
    expect(postInterviewStatusesFor("BOSS", false)).toEqual([...POST_INTERVIEW_STATUSES]);
  });

  it("has a code and a sentence for the 403", () => {
    expect(POST_INTERVIEW_NEEDS_APPROVAL).toBe("POST_INTERVIEW_NEEDS_APPROVAL");
    expect(POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE).toMatch(/approval/);
  });
});

describe("Lineups outcome label (T-2484)", () => {
  const base = { stage: "DROPPED" as const, status: null, postInterviewStatus: null };

  it("names a Dropped row with status Not interested 'Not interested', even over its Rejected outcome", () => {
    const row = { ...base, status: "NOT_INTERESTED" as const, postInterviewStatus: "REJECTED" as const };
    expect(isLineupNotInterested(row)).toBe(true);
    expect(lineupOutcomeLabel(row, "Dropped")).toBe("Not interested");
    expect(lineupStageLabel(row, "Dropped")).toBe("Not interested");
  });

  it("keeps the stage label for Dropped with another status or none", () => {
    for (const status of ["REJECTED", "NO_SHOW", null] as const) {
      const row = { ...base, status };
      expect(isLineupNotInterested(row)).toBe(false);
      expect(lineupStageLabel(row, "Dropped")).toBe("Dropped");
      expect(lineupOutcomeLabel(row, "Dropped")).toBe(status === "REJECTED" ? "Rejected" : "Dropped");
    }
  });

  it("does not treat Not interested at another stage as the label", () => {
    const row = { stage: "SELECTED" as const, status: "NOT_INTERESTED" as const, postInterviewStatus: null };
    expect(isLineupNotInterested(row)).toBe(false);
    expect(lineupOutcomeLabel(row, "Selected")).toBe("Selected");
  });

  it.each([
    ["JOINED", "SELECTED", "Joined"],
    ["JOINED", "HR_SELECT", "Joined"],
    ["JOINED", "REJECTED", "Joined"],
    ["SELECTED", "REJECTED", "Selected now"],
    ["SELECTED", "FIRST_ROUND_DONE", "Selected now"],
    ["SELECTED", "SELECTED", "Selected"],
    ["INTERVIEW_SCHEDULED", "REJECTED", "Rejected"],
    ["INTERVIEW_COMPLETED", "HR_SELECT", "HR select"],
    ["DROPPED", "SELECTED", "Dropped"],
    ["DROPPED", "REJECTED", "Rejected"],
  ] as const)("reads what the candidate is now, not an outcome the stage has passed (T-2515): %s with %s", (stage, postInterviewStatus, text) => {
    const stageLabel = stage === "SELECTED" ? "Selected now" : stage === "JOINED" ? "Joined" : "Dropped";
    expect(lineupOutcomeLabel({ stage, status: null, postInterviewStatus }, stageLabel)).toBe(text);
  });

  it("shows both parts when the stage says more, and only Not interested for one who said no (T-2515)", () => {
    expect(lineupOutcomeParts({ stage: "JOINED", status: null, postInterviewStatus: "SELECTED" })).toEqual({ outcome: true, stage: true });
    expect(lineupOutcomeParts({ stage: "JOINED", status: null, postInterviewStatus: "REJECTED" })).toEqual({ outcome: false, stage: true });
    expect(lineupOutcomeParts({ stage: "SELECTED", status: null, postInterviewStatus: "SELECTED" })).toEqual({ outcome: true, stage: false });
    expect(lineupOutcomeParts({ ...base, status: "NOT_INTERESTED", postInterviewStatus: "REJECTED" })).toEqual({ outcome: false, stage: true });
    expect(lineupOutcomeParts(base)).toEqual({ outcome: false, stage: true });
  });

  it("falls back to the stage label with no outcome", () => {
    expect(lineupOutcomeLabel({ ...base, status: "REJECTED", postInterviewStatus: "REJECTED" }, "Dropped")).toBe("Rejected");
    expect(lineupOutcomeLabel({ stage: "JOINED", status: null, postInterviewStatus: null }, "Joined")).toBe("Joined");
  });
});

describe("isRejectionOvertaken (T-2507)", () => {
  it("is a Rejected outcome at Selected or Joined only, so a reopened candidate keeps it (D-22469)", () => {
    for (const stage of STAGES) {
      expect(isRejectionOvertaken({ stage, postInterviewStatus: "REJECTED" })).toBe(stage === "SELECTED" || stage === "JOINED");
      for (const postInterviewStatus of POST_INTERVIEW_STATUSES.filter((s) => s !== "REJECTED")) {
        expect(isRejectionOvertaken({ stage, postInterviewStatus })).toBe(false);
      }
      expect(isRejectionOvertaken({ stage, postInterviewStatus: null })).toBe(false);
    }
  });
});

describe("moveMustBookRound (T-2509)", () => {
  it("is true only into Interview scheduled from another stage with no round standing", () => {
    for (const from of STAGES) {
      for (const to of STAGES) {
        expect(moveMustBookRound(from, to, false), `${from} to ${to}`).toBe(to === "INTERVIEW_SCHEDULED" && from !== to);
        expect(moveMustBookRound(from, to, true)).toBe(false);
      }
    }
  });
});
