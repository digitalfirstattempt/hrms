import { describe, expect, it } from "vitest";
import { dropReason, notInterestedQuery, reprocessBlocked, reprocessHint, reprocessLabel, type CandidateDrop } from "./not-interested";

const submissionDrop: CandidateDrop = {
  source: "SUBMISSION",
  status: "REJECTED",
  detail: "Salary mismatch",
  droppedAt: "2026-11-26T20:00:00.000Z",
  reprocessFrom: "2026-12-27",
  job: { id: "req-1", code: 7, title: "Telecaller", clientName: "Deepa Foods" },
};

const callDrop: CandidateDrop = {
  source: "CALL",
  status: "NOT_INTERESTED",
  detail: null,
  droppedAt: "2026-11-30T10:00:00.000Z",
  reprocessFrom: "2026-12-30",
  job: null,
};

describe("notInterestedQuery", () => {
  it("pins the view flag and keeps search and page", () => {
    expect(notInterestedQuery({ q: "Deepa", page: 2, pageSize: 20 })).toEqual({ q: "Deepa", page: 2, pageSize: 20, notInterested: true });
  });

  it("sends only the flag for an empty query", () => {
    expect(notInterestedQuery({})).toEqual({ notInterested: true });
  });
});

describe("dropReason", () => {
  it("names the dropped status with its reason", () => {
    expect(dropReason(submissionDrop)).toBe("Rejected · Salary mismatch");
  });

  it("names each dropped status without a reason", () => {
    expect(dropReason({ ...submissionDrop, status: "NO_SHOW", detail: null })).toBe("No show");
    expect(dropReason({ ...submissionDrop, status: "NOT_INTERESTED", detail: null })).toBe("Not interested");
  });

  it("says a call outcome, with the call note when there is one", () => {
    expect(dropReason(callDrop)).toBe("Not interested on a call");
    expect(dropReason({ ...callDrop, detail: "Happy where she is" })).toBe("Not interested on a call · Happy where she is");
  });

  it("shows a dash with no drop", () => {
    expect(dropReason(null)).toBe("—");
    expect(dropReason(undefined)).toBe("—");
  });
});

describe("reprocessLabel", () => {
  it("shows the day before it comes", () => {
    expect(reprocessLabel(submissionDrop, "2026-12-26")).toBe("27 Dec 2026");
  });

  it("says Now on the day and after it", () => {
    expect(reprocessLabel(submissionDrop, "2026-12-27")).toBe("Now");
    expect(reprocessLabel(submissionDrop, "2027-01-02")).toBe("Now");
  });

  it("shows a dash with no drop", () => {
    expect(reprocessLabel(null, "2026-12-26")).toBe("—");
  });
});

describe("reprocessHint", () => {
  it("names the blocked job and its day until then", () => {
    expect(reprocessHint(submissionDrop, "2026-11-30")).toBe("Telecaller opens again on 27 Dec 2026; other jobs are open now.");
  });

  it("has no hint once the day comes", () => {
    expect(reprocessHint(submissionDrop, "2026-12-27")).toBeNull();
  });

  it("explains the contact cool-down for a call before its day (T-2409)", () => {
    expect(reprocessHint(callDrop, "2026-12-01")).toBe("Said not interested on a call; can be contacted again on 30 Dec 2026.");
    expect(reprocessHint(callDrop, "2026-12-29")).toBe("Said not interested on a call; can be contacted again on 30 Dec 2026.");
  });

  it("has no hint for a call on its day and after it (T-2409)", () => {
    expect(reprocessHint(callDrop, "2026-12-30")).toBeNull();
    expect(reprocessHint(callDrop, "2027-01-15")).toBeNull();
  });

  it("has no hint for a submission drop with no job", () => {
    expect(reprocessHint({ ...submissionDrop, job: null }, "2026-11-30")).toBeNull();
  });

  it("has no hint with no drop", () => {
    expect(reprocessHint(undefined, "2026-12-01")).toBeNull();
  });
});

describe("reprocessBlocked (T-2409)", () => {
  it("blocks a call before its day, the day before included", () => {
    expect(reprocessBlocked(callDrop, "2026-12-01")).toBe(true);
    expect(reprocessBlocked(callDrop, "2026-12-29")).toBe(true);
  });

  it("opens a call on its day and after it", () => {
    expect(reprocessBlocked(callDrop, "2026-12-30")).toBe(false);
    expect(reprocessBlocked(callDrop, "2027-03-01")).toBe(false);
  });

  it("never blocks a submission drop, which blocks only its own job", () => {
    expect(reprocessBlocked(submissionDrop, "2026-11-30")).toBe(false);
    expect(reprocessBlocked(submissionDrop, "2026-12-27")).toBe(false);
  });

  it("is false with no drop", () => {
    expect(reprocessBlocked(null, "2026-12-01")).toBe(false);
    expect(reprocessBlocked(undefined, "2026-12-01")).toBe(false);
  });
});
