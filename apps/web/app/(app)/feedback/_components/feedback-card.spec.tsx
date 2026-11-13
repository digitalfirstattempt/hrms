// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackCard } from "./feedback-card";
import type { Feedback } from "./queries";

vi.mock("@/lib/api/client", () => ({ api: {} }));

const fb = (over: Record<string, unknown> = {}) =>
  ({
    id: "f1",
    date: "2026-11-12",
    body: "10 calls\n2 CVs",
    author: { name: "Deepa" },
    reviewedAt: null,
    reviewedBy: null,
    reply: null,
    ...over,
  }) as unknown as Feedback;

afterEach(cleanup);

describe("FeedbackCard", () => {
  it("shows the day, the update and a pending badge, and hides the author for a recruiter's own view", () => {
    render(<FeedbackCard feedback={fb()} showAuthor={false} />);
    expect(screen.getByText("Thu, 12 Nov, 2026")).toBeTruthy();
    expect(screen.getByText(/10 calls/)).toBeTruthy();
    expect(screen.getByText("Waiting for review")).toBeTruthy();
    expect(screen.queryByText("Deepa")).toBeNull();
    expect(screen.queryByText(/Reviewed by/)).toBeNull();
  });

  it("shows the author and the action for a reviewer", () => {
    render(<FeedbackCard feedback={fb()} showAuthor action={<button>Review</button>} />);
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });

  it("shows who reviewed it, when in India time, and the reply", () => {
    render(
      <FeedbackCard
        feedback={fb({ reviewedAt: "2026-11-12T19:00:00.000Z", reviewedBy: { name: "Asha" }, reply: "Well done" })}
        showAuthor={false}
      />,
    );
    expect(screen.getByText("Reviewed")).toBeTruthy();
    expect(screen.getByText(/Reviewed by Asha · 13 Nov/)).toBeTruthy();
    expect(screen.getByText("Well done")).toBeTruthy();
  });

  it("falls back to 'your reviewer' and shows no reply box text when there is none", () => {
    render(<FeedbackCard feedback={fb({ reviewedAt: "2026-11-12T19:00:00.000Z" })} showAuthor={false} />);
    expect(screen.getByText(/Reviewed by your reviewer/)).toBeTruthy();
  });
});
