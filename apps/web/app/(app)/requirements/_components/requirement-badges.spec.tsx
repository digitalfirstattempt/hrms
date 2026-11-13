// @vitest-environment jsdom
import {
  REQUIREMENT_APPROVAL_LABEL,
  REQUIREMENT_APPROVAL_STATUSES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
} from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequirementApprovalBadge } from "./requirement-approval-badge";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { RequirementStatusBadge } from "./requirement-status-badge";

vi.mock("@/lib/api/client", () => ({ api: {} }));

afterEach(cleanup);

describe("requirement badges", () => {
  it.each(REQUIREMENT_STATUSES)("prints the label of status %s", (status) => {
    render(<RequirementStatusBadge status={status} />);
    expect(screen.getByText(REQUIREMENT_STATUS_LABEL[status])).toBeTruthy();
  });

  it.each(REQUIREMENT_PRIORITIES)("prints the label of priority %s", (priority) => {
    render(<RequirementPriorityBadge priority={priority} />);
    expect(screen.getByText(REQUIREMENT_PRIORITY_LABEL[priority])).toBeTruthy();
  });

  it.each(REQUIREMENT_APPROVAL_STATUSES)("prints the label of approval %s", (status) => {
    render(<RequirementApprovalBadge status={status} />);
    expect(screen.getByText(REQUIREMENT_APPROVAL_LABEL[status])).toBeTruthy();
  });

  it("gives open, on hold and closed different tones, so a closed job does not look open", () => {
    const classes = REQUIREMENT_STATUSES.map((status) => {
      const { unmount } = render(<RequirementStatusBadge status={status} />);
      const cls = screen.getByText(REQUIREMENT_STATUS_LABEL[status]).className;
      unmount();
      return cls;
    });
    expect(new Set(classes).size).toBe(REQUIREMENT_STATUSES.length);
  });
});
