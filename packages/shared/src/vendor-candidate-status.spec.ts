import { describe, expect, it } from "vitest";
import { STAGES } from "./stages.js";
import {
  REJECTION_VENDOR_STATUSES,
  VENDOR_CANDIDATE_STATUSES,
  VENDOR_CANDIDATE_STATUS_LABEL,
  vendorCandidateStatus,
} from "./vendor-candidate-status.js";

describe("vendorCandidateStatus", () => {
  it("maps the pipeline stages a vendor may see", () => {
    expect(vendorCandidateStatus("INTERVIEW_SCHEDULED", null)).toBe("SCHEDULED");
    expect(vendorCandidateStatus("INTERVIEW_COMPLETED", null)).toBe("DONE");
    expect(vendorCandidateStatus("SELECTED", null)).toBe("SELECTED");
    expect(vendorCandidateStatus("JOINED", null)).toBe("JOINING");
  });

  it("shows nothing for the agency's own early stages", () => {
    for (const stage of ["INTERESTED", "CV_SUBMITTED", "SCREENING"] as const) {
      expect(vendorCandidateStatus(stage, null)).toBeNull();
    }
  });

  it("takes a drop's status from its reason, and plain Dropped with none", () => {
    expect(vendorCandidateStatus("DROPPED", null)).toBe("DROPPED");
    for (const reason of REJECTION_VENDOR_STATUSES) {
      expect(vendorCandidateStatus("DROPPED", reason)).toBe(reason);
    }
  });

  it("only ever returns a listed status, and every status has a label", () => {
    for (const stage of STAGES) {
      const status = vendorCandidateStatus(stage, null);
      if (status !== null) expect(VENDOR_CANDIDATE_STATUSES).toContain(status);
    }
    for (const status of VENDOR_CANDIDATE_STATUSES) {
      expect(VENDOR_CANDIDATE_STATUS_LABEL[status]).toBeTruthy();
    }
  });
});
