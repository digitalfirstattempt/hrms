// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, STAGE_LABEL, type Stage } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  role: "MANAGER",
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  useClientTracker: vi.fn(),
  trackerClients: vi.fn(),
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
const paged = { data: { pages: [{ items: [] }] }, error: null, isPending: false, hasNextPage: false, fetchNextPage: vi.fn(), isFetchingNextPage: false };

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: { get: (key: string) => mocks.params[key] ?? null }, page: 1, setParams: mocks.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: Stage) => STAGE_LABEL[stage] }));
vi.mock("./client-filter", () => ({ ClientFilter: () => <div data-testid="client-filter" /> }));
vi.mock("./queries", () => ({
  useClientTracker: (params: unknown) => {
    mocks.useClientTracker(params);
    return mocks.query;
  },
  useTrackerClientOptions: (q: string, enabled: boolean) => {
    mocks.trackerClients(q, enabled);
    return paged;
  },
  useTrackerRequirementOptions: () => paged,
}));

import { ClientTrackerView } from "./client-tracker-view";

const row = {
  id: "s1",
  stage: "INTERVIEW_SCHEDULED",
  status: null,
  postInterviewStatus: "SHORTLISTED",
  createdAt: "2026-12-01T05:00:00.000Z",
  candidate: { id: "c1", code: 7, name: "Deepa", phone: "9876543210", email: null, education: null, experienceMonths: 0, dateOfBirth: null },
  requirement: { id: "r1", code: 12, title: "Telecaller", client: { id: "cl1", name: "Deepa Textiles" } },
  owner: { id: "u1", name: "Deepa Rao" },
  vendor: null,
  interviewAt: null,
  interviewUpcoming: false,
  clientFieldAnswers: [{ fieldId: "f1", label: "Reference by", type: "TEXT", value: "Deepa Kumar" }],
};
const fields = [{ id: "f1", label: "Reference by", type: "TEXT", options: [], required: true, position: 0 }];

const loaded = (data: unknown) => ({ data, isPending: false, error: null, isFetching: false });

describe("ClientTrackerView (T-2465, T-2492)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.params = {};
    mocks.query = { data: undefined, isPending: true, error: null, isFetching: true };
  });
  afterEach(cleanup);

  it("reads every client in scope with no client chosen, with a Client column and no answer columns (T-2492)", () => {
    mocks.query = loaded({ fields: [], items: [row], total: 1, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(mocks.useClientTracker).toHaveBeenCalledWith({ clientId: undefined, requirementId: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.queryByText("Choose a client")).toBeNull();
    expect(screen.getByTestId("client-filter")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Client" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Deepa Textiles" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Stage" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: STAGE_LABEL.INTERVIEW_SCHEDULED })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Shortlisted" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Latest interview" })).toBeTruthy();
    // The stored answers are one client's form: no answer column across clients.
    expect(screen.queryByRole("columnheader", { name: "Reference by" })).toBeNull();
  });

  it("hides the job filter until a client is chosen, and ignores a job in the URL without a client", () => {
    mocks.params = { requirement: "r1" };
    render(<ClientTrackerView />);
    expect(screen.queryByRole("combobox", { name: "Filter by position" })).toBeNull();
    expect(mocks.useClientTracker).toHaveBeenCalledWith(expect.objectContaining({ clientId: undefined, requirementId: undefined }));
  });

  it("shows the loading skeleton, not an empty state, while the first page loads", () => {
    render(<ClientTrackerView />);
    expect(screen.queryByText("No candidates aligned yet")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("names the filters when nothing matches", () => {
    mocks.params = { q: "nobody" };
    mocks.query = loaded({ fields: [], items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(screen.getByText("No candidates match these filters")).toBeTruthy();
  });

  it("reads the chosen client, job, search and page, and shows one column per client field", () => {
    mocks.params = { client: "cl1", requirement: "r1", q: "deepa" };
    mocks.query = loaded({ fields, items: [row], total: 1, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(mocks.useClientTracker).toHaveBeenCalledWith({ clientId: "cl1", requirementId: "r1", q: "deepa", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByRole("columnheader", { name: "Contact number" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Client" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filter by position" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Reference by" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Deepa Kumar" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Telecaller (REQ-0012)" })).toBeTruthy();
  });

  it("shows an empty state when nobody is aligned in scope", () => {
    mocks.query = loaded({ fields: [], items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(screen.getByText("No candidates aligned yet")).toBeTruthy();
  });

  it("names the filters when the chosen client has no aligned candidates", () => {
    mocks.params = { client: "cl1" };
    mocks.query = loaded({ fields: [], items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(screen.getByText("No candidates match these filters")).toBeTruthy();
  });

  it("gives a Recruiter the clients of their open requirements instead of the clients list", () => {
    mocks.role = "RECRUITER";
    render(<ClientTrackerView />);
    expect(screen.queryByTestId("client-filter")).toBeNull();
    expect(mocks.trackerClients).toHaveBeenCalledWith("", true);
  });

  it("refuses Accounts without reading", () => {
    mocks.role = "ACCOUNTS";
    render(<ClientTrackerView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useClientTracker).not.toHaveBeenCalled();
  });
});
