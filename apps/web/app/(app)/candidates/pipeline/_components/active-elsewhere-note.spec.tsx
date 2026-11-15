// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActiveElsewhereNote } from "./add-submission-sheet";

// The sheet's imports reach the API client, which needs NEXT_PUBLIC_API_URL; the note under test makes no call.
vi.mock("@/lib/api/client", () => ({ api: {} }));

afterEach(cleanup);

describe("ActiveElsewhereNote (T-1725)", () => {
  it("shows nothing when the candidate is not active elsewhere", () => {
    const { container } = render(<ActiveElsewhereNote others={[]} hidden={0} />);
    expect(container.textContent).toBe("");
  });

  it("names the jobs the recruiter can see", () => {
    render(<ActiveElsewhereNote others={[{ requirement: { code: 4, title: "Cook" } }]} hidden={0} />);
    expect(screen.getByText(/Also active for .*Cook/)).toBeTruthy();
    expect(screen.queryByText(/cannot see/)).toBeNull();
  });

  it("adds the hidden count after the visible jobs", () => {
    render(<ActiveElsewhereNote others={[{ requirement: { code: 4, title: "Cook" } }]} hidden={2} />);
    expect(screen.getByText(/and 2 more jobs you cannot see/)).toBeTruthy();
  });

  it("shows a generic warning with no job detail when every other job is hidden", () => {
    const { container } = render(<ActiveElsewhereNote others={[]} hidden={1} />);
    expect(container.textContent).toBe("This candidate is also active on another job handled by someone else.");
  });

  it("pluralises the generic warning", () => {
    render(<ActiveElsewhereNote others={[]} hidden={3} />);
    expect(screen.getByText(/active on 3 other jobs handled by someone else/)).toBeTruthy();
  });
});
