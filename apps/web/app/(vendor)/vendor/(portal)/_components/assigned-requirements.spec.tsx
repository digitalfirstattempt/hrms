// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignedRequirements } from "./assigned-requirements";

const mocks = vi.hoisted(() => ({ fields: [] as string[], isMain: false }));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), setParams: vi.fn() }), pageParam: () => 1 }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: mocks.isMain }) }));
vi.mock("./job-payout-term", () => ({ JobPayoutTerm: ({ requirementId }: { requirementId: string }) => <p>payout term of {requirementId}</p> }));
vi.mock("./job-response", () => ({ JobResponse: () => null }));
vi.mock("./no-jobs-reason", () => ({ useNoJobsReason: () => undefined }));
vi.mock("./queries", () => ({
  useAssignedRequirements: () => ({
    data: {
      items: [
        {
          id: "r1", title: "Cook", clientName: null, location: null, description: null, jdFile: null, myResponse: null,
          salaryMinPaise: null, salaryMaxPaise: null, salaryBasis: null, prescreenQuestions: [], requiredSubmissionFields: mocks.fields,
        },
      ],
      total: 1, page: 1, pageSize: 20,
    },
    isPending: false, error: null, isFetching: false,
  }),
  useHasAssignedRequirements: () => true,
  useDownloadAllJds: () => ({ mutate: vi.fn(), isPending: false }),
  useDownloadJd: () => ({ mutate: vi.fn(), isPending: false }),
  useDownloadJdFile: () => ({ mutate: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  mocks.fields = [];
  mocks.isMain = false;
});
afterEach(cleanup);

describe("AssignedRequirements required fields (T-2322)", () => {
  it("lists what the client requires when submitting", () => {
    mocks.fields = ["noticePeriod", "resume"];
    render(<AssignedRequirements />);
    expect(screen.getByText(/Required when submitting/).parentElement?.textContent).toContain("notice period, resume");
  });

  it("shows nothing when the client requires no extra field", () => {
    render(<AssignedRequirements />);
    expect(screen.queryByText(/Required when submitting/)).toBeNull();
  });
});

describe("AssignedRequirements Submit candidate (T-2372)", () => {
  it("links each job to the submit page with that job chosen", () => {
    render(<AssignedRequirements />);
    expect(screen.getByRole("link", { name: "Submit a candidate for Cook" }).getAttribute("href")).toBe("/vendor/submit?job=r1");
  });
});

describe("AssignedRequirements confidential client (spec R4)", () => {
  it("shows Confidential Client when the API sends no client name", () => {
    render(<AssignedRequirements />);
    expect(screen.getByText("Confidential Client")).toBeTruthy();
  });
});

describe("AssignedRequirements payout term (T-2412c)", () => {
  it("shows the main login its payout on each job", () => {
    mocks.isMain = true;
    render(<AssignedRequirements />);
    expect(screen.getByText("payout term of r1")).toBeTruthy();
  });

  it("never reads the payout for a recruiter seat (the API answers 403)", () => {
    render(<AssignedRequirements />);
    expect(screen.queryByText(/payout term of/)).toBeNull();
  });
});
