import { describe, expect, it } from "vitest";
import { dropReason, notInterestedQuery, otherJobsOpen, reprocessBlocked, reprocessHint, reprocessInline, reprocessLabel, type CandidateDrop } from "./not-interested";

const submissionDrop: CandidateDrop = {
  source: "SUBMISSION",
  status: "REJECTED",
  detail: "Salary mismatch",
  droppedAt: "2026-11-26T20:00:00.000Z",
  reprocessFrom: "2026-12-27",
  contactBlockedUntil: null,
  job: { id: "req-1", code: 7, title: "Telecaller", clientName: "Deepa Foods" },
};

const callDrop: CandidateDrop = {
  source: "CALL",
  status: "NOT_INTERESTED",
  detail: null,
  droppedAt: "2026-11-30T10:00:00.000Z",
  reprocessFrom: "2026-12-30",
  contactBlockedUntil: "2026-12-30",
  job: null,
};

/** A submission dropped on 26 Nov after a Not interested call whose cool-down ends 30 Jan (T-2405). */
const dropAfterCall: CandidateDrop = {
  ...submissionDrop,
  reprocessFrom: "2027-01-30",
  contactBlockedUntil: "2027-01-30",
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
    expect(dropReason({ ...submissionDrop, status: "NO_SHOW", detail: null })).toBe("Not attended");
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

describe("reprocessInline", () => {
  // T-2416: the 375px card used to lowercase the whole label, so the day read "27 dec 2026".
  it("keeps the month capitalised like the desktop column", () => {
    expect(reprocessInline(submissionDrop, "2026-12-26")).toBe("27 Dec 2026");
    expect(reprocessInline(submissionDrop, "2026-12-26")).toBe(reprocessLabel(submissionDrop, "2026-12-26"));
  });

  it("says now in lowercase on the day and after it, to sit mid-sentence", () => {
    expect(reprocessInline(submissionDrop, "2026-12-27")).toBe("now");
    expect(reprocessInline(submissionDrop, "2027-01-02")).toBe("now");
  });

  it("shows a dash with no drop", () => {
    expect(reprocessInline(null, "2026-12-26")).toBe("—");
    expect(reprocessInline(undefined, "2026-12-26")).toBe("—");
  });

  it("keeps the year on a day in the next year", () => {
    expect(reprocessInline({ ...submissionDrop, reprocessFrom: "2027-02-26" }, "2026-11-28")).toBe("26 Feb 2027");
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

describe("a submission dropped after a Not interested call (T-2405)", () => {
  it("blocks Re-process until the contact cool-down ends, the day before included", () => {
    expect(reprocessBlocked(dropAfterCall, "2026-11-30")).toBe(true);
    expect(reprocessBlocked(dropAfterCall, "2027-01-29")).toBe(true);
  });

  it("opens on the cool-down day and after it", () => {
    expect(reprocessBlocked(dropAfterCall, "2027-01-30")).toBe(false);
    expect(reprocessBlocked(dropAfterCall, "2027-03-01")).toBe(false);
  });

  it("explains the contact cool-down, not the job, in the hint", () => {
    expect(reprocessHint(dropAfterCall, "2026-11-30")).toBe("Said not interested on a call; can be contacted again on 30 Jan 2027.");
    expect(reprocessHint(dropAfterCall, "2027-01-30")).toBeNull();
  });

  it("does not say other jobs are open while contact is blocked", () => {
    expect(otherJobsOpen(dropAfterCall, "2026-11-30")).toBe(false);
  });

  it("names the job once the cool-down is over but the same-job day is later", () => {
    const later: CandidateDrop = { ...submissionDrop, reprocessFrom: "2027-02-14", contactBlockedUntil: "2027-01-30" };
    expect(reprocessBlocked(later, "2027-02-01")).toBe(false);
    expect(reprocessHint(later, "2027-02-01")).toBe("Telecaller opens again on 14 Feb 2027; other jobs are open now.");
    expect(otherJobsOpen(later, "2027-02-01")).toBe(true);
    // Before the cool-down ends it is still blocked, with the call hint.
    expect(reprocessBlocked(later, "2027-01-29")).toBe(true);
    expect(reprocessHint(later, "2027-01-29")).toBe("Said not interested on a call; can be contacted again on 30 Jan 2027.");
  });

  it("shows the Re-process day as the cool-down day", () => {
    expect(reprocessLabel(dropAfterCall, "2026-11-30")).toBe("30 Jan 2027");
    expect(reprocessLabel(dropAfterCall, "2027-01-30")).toBe("Now");
  });
});

describe("otherJobsOpen", () => {
  it("is true for a plain submission drop before its day", () => {
    expect(otherJobsOpen(submissionDrop, "2026-11-30")).toBe(true);
  });

  it("is false once the day comes", () => {
    expect(otherJobsOpen(submissionDrop, "2026-12-27")).toBe(false);
  });

  it("is false for a call, a drop with no job, and no drop", () => {
    expect(otherJobsOpen(callDrop, "2026-12-01")).toBe(false);
    expect(otherJobsOpen({ ...submissionDrop, job: null }, "2026-11-30")).toBe(false);
    expect(otherJobsOpen(null, "2026-11-30")).toBe(false);
    expect(otherJobsOpen(undefined, "2026-11-30")).toBe(false);
  });
});
