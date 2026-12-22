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
    expect(vendorCandidateStatus("INTERVIEW_SCHEDULED", null, null)).toBe("SCHEDULED");
    expect(vendorCandidateStatus("INTERVIEW_COMPLETED", null, null)).toBe("DONE");
    expect(vendorCandidateStatus("SELECTED", null, null)).toBe("SELECTED");
    expect(vendorCandidateStatus("JOINED", null, null)).toBe("JOINING");
  });

  it("shows nothing for the agency's own early stages", () => {
    for (const stage of ["INTERESTED", "CV_SUBMITTED", "SCREENING"] as const) {
      expect(vendorCandidateStatus(stage, null, null)).toBeNull();
    }
  });

  it("takes a drop's status from its reason, and plain Dropped with none", () => {
    expect(vendorCandidateStatus("DROPPED", null, null)).toBe("DROPPED");
    for (const reason of REJECTION_VENDOR_STATUSES) {
      expect(vendorCandidateStatus("DROPPED", reason, null)).toBe(reason);
    }
  });

  it("without a reason, tells a rejection and a no from a drop-out by the status within Dropped (T-2507)", () => {
    expect(vendorCandidateStatus("DROPPED", null, "REJECTED")).toBe("REJECTED");
    expect(vendorCandidateStatus("DROPPED", null, "NOT_INTERESTED")).toBe("NOT_INTERESTED");
    expect(vendorCandidateStatus("DROPPED", null, "NO_SHOW")).toBe("DROPPED");
  });

  it("lets the reason win over the status, and reads the status at Dropped only", () => {
    expect(vendorCandidateStatus("DROPPED", "DROPPED", "REJECTED")).toBe("DROPPED");
    expect(vendorCandidateStatus("SELECTED", null, "REJECTED")).toBe("SELECTED");
  });

  it("only ever returns a listed status, and every status has a label", () => {
    for (const stage of STAGES) {
      const status = vendorCandidateStatus(stage, null, null);
      if (status !== null) expect(VENDOR_CANDIDATE_STATUSES).toContain(status);
    }
    for (const status of VENDOR_CANDIDATE_STATUSES) {
      expect(VENDOR_CANDIDATE_STATUS_LABEL[status]).toBeTruthy();
    }
  });
});
