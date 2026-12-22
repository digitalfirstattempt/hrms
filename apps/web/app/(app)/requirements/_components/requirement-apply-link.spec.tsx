// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequirementApplyLink } from "./requirement-apply-link";

const mocks = vi.hoisted(() => ({ link: { enabled: true, path: "/apply/t1" } as Record<string, unknown> }));

vi.mock("./queries", () => ({
  useApplyLink: () => ({ data: mocks.link, isPending: false, error: null }),
  useSetApplyLink: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

afterEach(cleanup);

describe("RequirementApplyLink (T-2507)", () => {
  it("says that applicants cannot use the link while the job is not open and approved", () => {
    render(<RequirementApplyLink requirementId="r1" canEdit live={false} />);
    expect(screen.getByText(/until the requirement is approved and open/)).toBeTruthy();
  });

  it("says nothing more on a live job", () => {
    render(<RequirementApplyLink requirementId="r1" canEdit live />);
    expect(screen.queryByText(/until the requirement is approved and open/)).toBeNull();
  });
});
