// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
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
  createdAt: "2026-12-01T05:00:00.000Z",
  candidate: { id: "c1", code: 7, name: "Deepa", phone: "9876543210", email: null, education: null, experienceMonths: 0, dateOfBirth: null },
  requirement: { id: "r1", code: 12, title: "Telecaller" },
  owner: { id: "u1", name: "Deepa Rao" },
  vendor: null,
  interviewAt: null,
  clientFieldAnswers: [{ fieldId: "f1", label: "Reference by", type: "TEXT", value: "Deepa Kumar" }],
};
const fields = [{ id: "f1", label: "Reference by", type: "TEXT", options: [], required: true, position: 0 }];

describe("ClientTrackerView (T-2465)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.params = {};
    mocks.query = { data: undefined, isPending: false, error: null, isFetching: false };
  });
  afterEach(cleanup);

  it("asks for a client first and reads nothing", () => {
    render(<ClientTrackerView />);
    expect(screen.getByText("Choose a client")).toBeTruthy();
    expect(mocks.useClientTracker).toHaveBeenCalledWith(null);
    expect(screen.getByTestId("client-filter")).toBeTruthy();
  });

  it("reads the chosen client, job, search and page, and shows one column per client field", () => {
    mocks.params = { client: "cl1", requirement: "r1", q: "deepa" };
    mocks.query = { data: { fields, items: [row], total: 1, page: 1, pageSize: DEFAULT_PAGE_SIZE }, isPending: false, error: null, isFetching: false };
    render(<ClientTrackerView />);
    expect(mocks.useClientTracker).toHaveBeenCalledWith({ clientId: "cl1", requirementId: "r1", q: "deepa", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByRole("columnheader", { name: "Contact number" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Reference by" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Deepa Kumar" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Telecaller (REQ-0012)" })).toBeTruthy();
  });

  it("shows an empty state when the client has no aligned candidates", () => {
    mocks.params = { client: "cl1" };
    mocks.query = { data: { fields: [], items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE }, isPending: false, error: null, isFetching: false };
    render(<ClientTrackerView />);
    expect(screen.getByText("No candidates aligned yet")).toBeTruthy();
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
