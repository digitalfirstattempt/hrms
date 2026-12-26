// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { PartnerCandidate } from "./queries";

const mocks = vi.hoisted(() => ({
  fields: [] as unknown[],
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  read: vi.fn(),
  list: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
  setCall: vi.fn(),
  readLog: vi.fn(),
  log: { data: undefined as unknown, isPending: false, error: null as unknown },
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: mocks.fields } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (key: string) => mocks.params[key] ?? "", page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("../../_components/add-to-requirement-action", () => ({
  AddToRequirementAction: ({ candidate }: { candidate: { id: string; name: string } }) => <button type="button">{`Add to requirement ${candidate.id}`}</button>,
}));
vi.mock("./queries", () => ({
  usePartnerCandidates: (params: unknown) => {
    mocks.read(params);
    return mocks.list;
  },
  useSetPartnerCandidateCallStatus: () => ({ mutate: mocks.setCall, isPending: false, error: null }),
  usePartnerCandidateCallLog: (id: string, page: number) => {
    mocks.readLog(id, page);
    return mocks.log;
  },
}));

import { NoJobView } from "./no-job-view";

const AT = "2026-12-20T06:00:00.000Z";

function candidate(over: Partial<PartnerCandidate> = {}): PartnerCandidate {
  return {
    id: "c1",
    code: 7,
    name: "Deepa Rao",
    vendor: { id: "v1", code: 4, name: "Deepa Staffing" },
    // 19:00 UTC is already the next day in India.
    createdAt: "2026-12-10T19:00:00.000Z",
    partnerCandidate: { phone: "9876543210", location: "Pune", qualification: null, industry: null, experienceMonths: 30, currentCompany: null, currentCtcPaise: 30000000, customFields: {} },
    callStatus: null,
    callStatusAt: null,
    callStatusBy: null,
    pickedBy: null,
    pickedAt: null,
    canLogCall: true,
    canAddToRequirement: true,
    ...over,
  };
}

function show(items: PartnerCandidate[]) {
  mocks.list = { data: { items, total: items.length, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false };
  return render(<NoJobView />);
}
const openRow = () => userEvent.setup().click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));

beforeEach(() => {
  installDomPolyfills();
  mocks.params = {};
  mocks.fields = [];
  for (const mock of [mocks.setParams, mocks.read, mocks.setCall, mocks.readLog]) mock.mockReset();
  mocks.log = { data: { items: [], total: 0, page: 1, pageSize: 25 }, isPending: false, error: null };
});
afterEach(cleanup);

describe("NoJobView (T-2543)", () => {
  it("sends the search and the call filter from the URL, and ignores an unknown filter", () => {
    mocks.params = { q: "deepa", call: "none" };
    show([candidate()]);
    expect(mocks.read).toHaveBeenLastCalledWith({ callStatus: "none", q: "deepa", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    cleanup();
    mocks.params = { call: "BUSY" };
    show([candidate()]);
    expect(mocks.read).toHaveBeenLastCalledWith({ callStatus: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("the filter sets ?call, clears it, and goes back to page one", async () => {
    const user = userEvent.setup();
    mocks.params = { call: "INTERESTED" };
    show([candidate()]);
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Not called yet" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ call: "none", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Any call status" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ call: null, page: null });
  });

  it("shows the sheet's columns, a dash for the requirement and the client, and the India day it was sent", () => {
    show([candidate()]);
    for (const name of ["Candidate", "Vendor", "Profile", "Requirement", "Aligned client", "Sent", "Call status", "Picked by"]) expect(screen.getByRole("columnheader", { name })).toBeTruthy();
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(row).getAllByRole("cell", { name: "—" })).toHaveLength(2);
    expect(within(row).getAllByText("11 Dec 2026").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("Pune · 2.5 yrs").length).toBeGreaterThan(0);
    expect(within(row).getByRole("link", { name: "9876543210" }).getAttribute("href")).toBe("tel:9876543210");
    expect(within(row).getAllByText("Not called").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("Not picked").length).toBeGreaterThan(0);
  });

  it("shows the last call and who picked it", () => {
    show([candidate({ callStatus: "CONTACTED", callStatusAt: AT, callStatusBy: { id: "u2", name: "Deepa TL" }, pickedBy: { id: "u3", name: "Deepa First" }, pickedAt: AT })]);
    expect(screen.getAllByText("Connected").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Deepa TL/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa First").length).toBeGreaterThan(0);
  });

  it("an opened row logs a call for the candidate and offers Add to requirement", async () => {
    const user = userEvent.setup();
    show([candidate()]);
    await openRow();
    expect(mocks.readLog).toHaveBeenCalledWith("c1", 1);
    expect(screen.getByRole("button", { name: "Add to requirement c1" })).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall).toHaveBeenCalledWith({ id: "c1", body: { status: "INTERESTED", note: null } }, expect.anything());
  });

  it("someone who may only call sees no Add to requirement and no link to the candidate", async () => {
    show([candidate({ canAddToRequirement: false })]);
    expect(screen.queryByRole("link", { name: "Deepa Rao" })).toBeNull();
    await openRow();
    expect(screen.queryByRole("button", { name: /Add to requirement/ })).toBeNull();
    expect(screen.getByText(/can add it to a requirement/)).toBeTruthy();
    expect(screen.getByRole("form", { name: "Log call for Deepa Rao" })).toBeTruthy();
  });

  it("links the name for someone who may change the candidate", () => {
    show([candidate()]);
    expect(screen.getByRole("link", { name: "Deepa Rao" }).getAttribute("href")).toBe("/candidates?candidate=c1");
  });

  it("a do-not-contact candidate has no call form", async () => {
    show([candidate({ canLogCall: false })]);
    await openRow();
    expect(screen.queryByRole("form", { name: "Log call for Deepa Rao" })).toBeNull();
    expect(screen.getByText(/Marked do not contact/)).toBeTruthy();
  });

  it("the opened row spans the whole table, custom columns included", async () => {
    mocks.fields = [{ id: "p", label: "Product", type: "TEXT", options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false }];
    show([candidate({ partnerCandidate: { ...candidate().partnerCandidate, customFields: { p: "Home loans" } } })]);
    expect(screen.getByRole("cell", { name: "Home loans" })).toBeTruthy();
    await openRow();
    expect(Number(document.querySelector("td[colspan]")?.getAttribute("colspan"))).toBe(screen.getAllByRole("columnheader").length);
  });

  it("says why the list is empty: nothing waiting, or nothing matching", () => {
    show([]);
    expect(screen.getByText("Nobody is waiting for a job")).toBeTruthy();
    cleanup();
    mocks.params = { q: "zzz" };
    show([]);
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("shows the API's error, and no table while it loads", () => {
    mocks.list = { data: undefined, isPending: false, error: new Error("Busy"), isFetching: false };
    render(<NoJobView />);
    expect(screen.getByRole("alert")).toBeTruthy();
    cleanup();
    mocks.list = { data: undefined, isPending: true, error: null, isFetching: true };
    render(<NoJobView />);
    expect(screen.queryByRole("table")).toBeNull();
  });
});
