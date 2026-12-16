// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { POST_INTERVIEW_STATUSES, POST_INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InterviewStatusBadge } from "./interview-status-badge";
import { PostInterviewStatusBadge } from "./post-interview-status-badge";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

afterEach(cleanup);

describe("PostInterviewStatusBadge (T-2469)", () => {
  it.each([...POST_INTERVIEW_STATUSES])("shows the shared label of %s", (status) => {
    render(<PostInterviewStatusBadge status={status} />);
    expect(screen.getByText(POST_INTERVIEW_STATUS_LABEL[status])).toBeTruthy();
  });

  it("paints Selected success and Rejected danger", () => {
    render(<PostInterviewStatusBadge status="SELECTED" />);
    expect(screen.getByText("Selected").className).toContain("text-success");
    cleanup();
    render(<PostInterviewStatusBadge status="REJECTED" />);
    expect(screen.getByText("Rejected").className).toContain("text-danger");
  });
});

describe("InterviewStatusBadge (T-2470)", () => {
  it("reads a Scheduled round moved at least once as Rescheduled", () => {
    render(<InterviewStatusBadge status="SCHEDULED" rescheduleCount={2} />);
    expect(screen.getByText("Rescheduled").className).toContain("text-info");
  });

  it("reads a never-moved Scheduled round, and one with no count given, as Scheduled", () => {
    render(<InterviewStatusBadge status="SCHEDULED" rescheduleCount={0} />);
    expect(screen.getByText("Scheduled")).toBeTruthy();
    cleanup();
    render(<InterviewStatusBadge status="SCHEDULED" />);
    expect(screen.getByText("Scheduled")).toBeTruthy();
  });

  it("reads No show as Not attended, even after a move", () => {
    render(<InterviewStatusBadge status="NO_SHOW" rescheduleCount={1} />);
    expect(screen.getByText("Not attended").className).toContain("text-warning");
  });

  it("keeps Pending over Rescheduled", () => {
    render(<InterviewStatusBadge status="SCHEDULED" rescheduleCount={1} pending />);
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.queryByText("Rescheduled")).toBeNull();
  });
});
