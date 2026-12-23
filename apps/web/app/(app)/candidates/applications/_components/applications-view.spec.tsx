// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ApplicationCallChange, JobApplication, LimitedJobApplication, ListedJobApplication } from "../../_components/queries";

const mocks = vi.hoisted(() => ({
  role: "RECRUITER",
  fields: [] as unknown[],
  sources: undefined as unknown,
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  useJobApplications: vi.fn(),
  list: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
  view: vi.fn(),
  lastWritten: undefined as unknown,
  sourceFilters: undefined as unknown,
  setCall: vi.fn(),
  setCallError: null as unknown,
  pick: vi.fn(),
  pickError: null as unknown,
  log: { data: { items: [] as unknown[], total: 0, page: 1, pageSize: 25 } as unknown, isPending: false, error: null as unknown },
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: mocks.fields } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (key: string) => mocks.params[key] ?? "", page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./put-forward-dialog", () => ({ PutForwardDialog: () => null }));
vi.mock("../../_components/queries", () => ({
  useJobApplications: (params: unknown) => {
    mocks.useJobApplications(params);
    return mocks.list;
  },
  useApplicationSourceCounts: (filters: unknown) => {
    mocks.sourceFilters = filters;
    return { data: mocks.sources };
  },
  useApplicationJobOptions: () => ({ data: { items: [] } }),
  useViewJobApplication: () => ({ mutate: mocks.view }),
  useLastWrittenApplication: () => mocks.lastWritten,
  useConvertApplication: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useDownloadApplicationResume: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useSetApplicationRemark: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useSetApplicationCallStatus: () => ({ mutate: mocks.setCall, isPending: false, error: mocks.setCallError }),
  usePickApplication: () => ({ mutate: mocks.pick, isPending: false, error: mocks.pickError }),
  useApplicationCallLog: () => mocks.log,
}));

import { ApplicationsView, CallHistory, CallStatusForm, callFilterFromParam, withOpenApplication } from "./applications-view";

function application(over: Partial<JobApplication> = {}): JobApplication {
  return {
    id: "a1",
    limited: false,
    code: 1,
    name: "Deepa",
    phone: "9876543210",
    email: null,
    skills: null,
    note: null,
    source: "direct",
    utmMedium: null,
    utmCampaign: null,
    viewedAt: "2026-11-15T10:00:00.000Z",
    viewedBy: null,
    experienceYears: null,
    location: null,
    qualification: null,
    industry: null,
    currentCompany: null,
    currentCtcPaise: null,
    customFields: {},
    remark: null,
    remarkedAt: null,
    remarkedBy: null,
    resume: null,
    candidate: null,
    convertedAt: null,
    convertedBy: null,
    createdAt: "2026-11-14T10:00:00.000Z",
    requirement: { id: "r1", code: 3, title: "Telecaller" },
    callStatus: null,
    callStatusAt: null,
    callStatusBy: null,
    pickedBy: null,
    pickedAt: null,
    alignedFor: { requirement: { id: "r1", code: 3, title: "Telecaller" }, client: { id: "c1", name: "Deepa Textiles" } },
    ...over,
  };
}

function limited(over: Partial<LimitedJobApplication> = {}): LimitedJobApplication {
  return {
    id: "b1",
    limited: true,
    name: "Deepa Other",
    requirement: { id: "r2", code: 8, title: "Accountant" },
    callStatus: "CONTACTED",
    pickedBy: { id: "u2", name: "Deepa Recruiter" },
    alignedFor: { requirement: { id: "r2", code: 8, title: "Accountant" }, client: { id: "c2", name: "Deepa Foods" } },
    ...over,
  };
}

function loaded(items: ListedJobApplication[]) {
  mocks.list = { data: { items, total: items.length, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false };
}

beforeEach(() => {
  installDomPolyfills();
  mocks.params = {};
  mocks.role = "RECRUITER";
  mocks.sources = undefined;
  mocks.fields = [];
  mocks.setParams.mockReset();
  mocks.useJobApplications.mockReset();
  mocks.setCall.mockReset();
  mocks.pick.mockReset();
  mocks.setCallError = null;
  mocks.pickError = null;
  mocks.log = { data: { items: [], total: 0, page: 1, pageSize: 25 }, isPending: false, error: null };
  loaded([]);
});
afterEach(cleanup);

describe("callFilterFromParam (T-2472)", () => {
  it("keeps the four statuses and none, and drops anything else", () => {
    expect(callFilterFromParam("INTERESTED")).toBe("INTERESTED");
    expect(callFilterFromParam("CONTACTED")).toBe("CONTACTED");
    expect(callFilterFromParam("none")).toBe("none");
    expect(callFilterFromParam("")).toBeUndefined();
    expect(callFilterFromParam("CALL_BACK_LATER")).toBeUndefined();
    expect(callFilterFromParam("interested")).toBeUndefined();
  });
});

describe("Applications by source (T-2508)", () => {
  it("counts the chips under every filter of the list but the source and the page", () => {
    mocks.params = { q: "deepa", skill: "sales", view: "unviewed", job: "r1", from: "2026-11-01", to: "2026-11-30", expFrom: "1", expTo: "4", call: "none", source: "direct" };
    render(<ApplicationsView />);
    const { source, page, pageSize, ...rest } = mocks.useJobApplications.mock.calls[0]?.[0] as Record<string, unknown>;
    expect({ source, page, pageSize }).toMatchObject({ source: "direct" });
    expect(mocks.sourceFilters).toEqual(rest);
    expect(rest).toMatchObject({ q: "deepa", skill: "sales", unviewed: true, requirementId: "r1", callStatus: "none" });
  });
});

describe("Applications list call status (T-2472, T-2473)", () => {
  it("sends the call filter from the URL to the list, and none when absent", () => {
    mocks.params = { call: "NOT_INTERESTED" };
    render(<ApplicationsView />);
    expect(mocks.useJobApplications.mock.calls[0]?.[0]).toMatchObject({ callStatus: "NOT_INTERESTED" });
    cleanup();
    mocks.useJobApplications.mockReset();
    mocks.params = { call: "bogus" };
    render(<ApplicationsView />);
    expect((mocks.useJobApplications.mock.calls[0]?.[0] as { callStatus?: string }).callStatus).toBeUndefined();
  });

  it("the call status filter sets the URL and clears the page", async () => {
    const user = userEvent.setup();
    render(<ApplicationsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["Any call status", "Not connected", "Connected", "Interested", "Not interested", "Not called yet"]);
    await user.click(screen.getByRole("option", { name: "Not called yet" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ call: "none", page: null });
  });

  it("a call filter with no rows reads as no match", () => {
    mocks.params = { call: "INTERESTED" };
    render(<ApplicationsView />);
    expect(screen.getByText("No applications match")).toBeTruthy();
  });

  it("shows the status badge, who picked it and the aligned client on each row", () => {
    loaded([
      application({
        callStatus: "CONTACTED",
        callStatusBy: { id: "u3", name: "Deepa Caller" },
        callStatusAt: "2026-11-16T10:00:00.000Z",
        pickedBy: { id: "u2", name: "Deepa Recruiter" },
        pickedAt: "2026-11-15T10:00:00.000Z",
      }),
      application({
        id: "a2",
        name: "Deepa Two",
        alignedFor: { requirement: { id: "r2", code: 8, title: "Accountant" }, client: { id: "c2", name: "Deepa Foods" } },
      }),
    ]);
    render(<ApplicationsView />);
    const rows = screen.getAllByRole("row");
    const first = within(rows[1] as HTMLElement);
    expect(first.getAllByText("Connected").length).toBeGreaterThan(0);
    expect(first.getAllByText(`Deepa Caller · ${formatDateTimeWithYear("2026-11-16T10:00:00.000Z")}`).length).toBeGreaterThan(0);
    expect(first.getAllByText("Picked by Deepa Recruiter").length).toBeGreaterThan(0);
    expect(first.getAllByText("Deepa Textiles").length).toBeGreaterThan(0);
    const second = within(rows[2] as HTMLElement);
    expect(second.getAllByText("Not called").length).toBeGreaterThan(0);
    expect(second.getAllByText("Not picked").length).toBeGreaterThan(0);
    expect(rows[2]?.textContent).not.toContain(" · 2026");
    expect(second.getAllByText("Deepa Foods").length).toBeGreaterThan(0);
    expect(second.getAllByText("REQ-0008 · Accountant").length).toBeGreaterThan(0);
  });

  it("shows a dash, not the applied job's client, before any alignment (T-2510)", () => {
    loaded([application({ alignedFor: null })]);
    render(<ApplicationsView />);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(row.textContent).toContain("Aligned for —");
    expect(row.textContent).not.toContain("Deepa Textiles");
  });

  it("an open row offers Pick while nobody has picked it, and sends it", async () => {
    loaded([application()]);
    const user = userEvent.setup();
    render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa" }));
    await user.click(screen.getByRole("button", { name: "Pick" }));
    expect(mocks.pick.mock.calls[0]?.[0]).toBe("a1");
  });

  it("a 409 from Pick shows the API's sentence", async () => {
    mocks.pickError = new ApiError(409, ["Deepa K already picked this application."]);
    loaded([application()]);
    const user = userEvent.setup();
    render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa" }));
    expect(screen.getByText("Deepa K already picked this application.")).toBeTruthy();
  });

  it("an open picked row names who picked it and offers no Pick", async () => {
    loaded([application({ pickedBy: { id: "u2", name: "Deepa Recruiter" }, pickedAt: "2026-11-15T10:00:00.000Z" })]);
    const user = userEvent.setup();
    render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick" })).toBeNull();
    expect(screen.getByText(/^Picked by Deepa Recruiter on/)).toBeTruthy();
  });
});

describe("Log call form (T-2472)", () => {
  it("holds the send until a status is chosen", async () => {
    const user = userEvent.setup();
    render(<CallStatusForm row={application()} />);
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall).not.toHaveBeenCalled();
    expect(screen.getByText("Choose a call status.")).toBeTruthy();
  });

  it("sends the status with a trimmed note", async () => {
    const user = userEvent.setup();
    render(<CallStatusForm row={application()} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(await screen.findByRole("option", { name: "Interested" }));
    await user.type(screen.getByLabelText(/Note/), "  Wants Pune  ");
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall.mock.calls[0]?.[0]).toEqual({ id: "a1", body: { status: "INTERESTED", note: "Wants Pune" } });
  });

  it("starts with no status chosen and asks for one", async () => {
    const user = userEvent.setup();
    render(<CallStatusForm row={application({ callStatus: "NOT_CONNECTED" })} />);
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("Choose a call status.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("does not send the status the application already has", async () => {
    const user = userEvent.setup();
    render(<CallStatusForm row={application({ callStatus: "NOT_CONNECTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(await screen.findByRole("option", { name: "Not connected" }));
    await user.type(screen.getByLabelText(/Note/), "Switched off again");
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("The call status is already Not connected. Choose another one.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("sends a new status with an empty note as null", async () => {
    const user = userEvent.setup();
    render(<CallStatusForm row={application({ callStatus: "NOT_CONNECTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(await screen.findByRole("option", { name: "Connected" }));
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall.mock.calls[0]?.[0]).toEqual({ id: "a1", body: { status: "CONTACTED", note: null } });
  });

  it("shows the API's sentence when the call is refused", () => {
    mocks.setCallError = new ApiError(400, ["Choose a call status."]);
    render(<CallStatusForm row={application()} />);
    expect(screen.getByText("Choose a call status.")).toBeTruthy();
  });
});

describe("Call history (T-2472)", () => {
  it("says when nothing is logged", () => {
    render(<CallHistory id="a1" />);
    expect(screen.getByText("No calls logged yet.")).toBeTruthy();
  });

  it("lists who, from, to and the note, newest first as sent", () => {
    const items: ApplicationCallChange[] = [
      { id: "l2", fromStatus: "CONTACTED", toStatus: "INTERESTED", note: "Wants Pune", changedBy: { id: "u2", name: "Deepa Recruiter" }, createdAt: "2026-11-16T10:00:00.000Z" },
      { id: "l1", fromStatus: null, toStatus: "CONTACTED", note: null, changedBy: { id: "u2", name: "Deepa Recruiter" }, createdAt: "2026-11-15T10:00:00.000Z" },
    ];
    mocks.log = { data: { items, total: 2, page: 1, pageSize: 25 }, isPending: false, error: null };
    render(<CallHistory id="a1" />);
    const entries = within(screen.getByRole("region", { name: "Call history" })).getAllByRole("listitem");
    expect(entries).toHaveLength(2);
    expect(entries[0]?.textContent).toContain("Connected → Interested");
    expect(entries[0]?.textContent).toContain("Deepa Recruiter");
    expect(entries[0]?.textContent).toContain("Wants Pune");
    expect(entries[1]?.textContent?.startsWith("Connected")).toBe(true);
    expect(entries[1]?.textContent).not.toContain("→");
  });

  it("shows a load error", () => {
    mocks.log = { data: undefined, isPending: false, error: new ApiError(404, ["Application not found."]) };
    render(<CallHistory id="a1" />);
    expect(screen.getByText(/Application not found\./)).toBeTruthy();
  });
});

describe("Applications profile columns (T-2481)", () => {
  it("shows location, qualification, industry, company and CTC in the Profile column", () => {
    loaded([application({ location: "Pune", qualification: "B.Com", industry: "BPO", currentCompany: "Acme", currentCtcPaise: 30000000 })]);
    render(<ApplicationsView />);
    expect(screen.getByRole("columnheader", { name: "Profile" })).toBeTruthy();
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    // Once in the column and once in the small-screen line under the name.
    expect(within(row).getAllByText("Pune · B.Com · BPO")).toHaveLength(2);
    expect(within(row).getAllByText("Acme · CTC ₹3,00,000")).toHaveLength(2);
  });

  it("an applicant who left the profile empty shows a dash in the column and no small-screen line", () => {
    loaded([application()]);
    render(<ApplicationsView />);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(row).getAllByText("—")).toHaveLength(1);
  });

  it("a CTC of zero is shown, not hidden", () => {
    loaded([application({ currentCtcPaise: 0 })]);
    render(<ApplicationsView />);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(row).getAllByText("CTC ₹0")).toHaveLength(2);
  });

  it("the open row lists each profile answer, with a dash for one left out", async () => {
    const user = userEvent.setup();
    loaded([application({ location: "Pune", currentCtcPaise: 45000050 })]);
    render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa" }));
    const term = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(term("Location")).toBe("Pune");
    expect(term("Qualification")).toBe("—");
    expect(term("Industry")).toBe("—");
    expect(term("Current company")).toBe("—");
    expect(term("Current CTC")).toBe("₹4,50,000.50 a year");
  });
});

describe("An open application under a filter it leaves (T-2507)", () => {
  const page = (items: JobApplication[]) => ({ data: { items, total: items.length, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false });
  const a = application({ id: "a1", name: "Deepa A", viewedAt: null });
  const b = application({ id: "b1", name: "Deepa B", viewedAt: null });

  afterEach(() => {
    mocks.lastWritten = undefined;
    mocks.params = {};
  });

  it("stays open with its actions after opening it takes it out of Not opened yet, until it is hidden", async () => {
    mocks.params = { view: "unviewed" };
    mocks.list = page([a, b]);
    const user = userEvent.setup();
    const { rerender } = render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa A" }));
    expect(mocks.view).toHaveBeenCalledWith("a1");
    mocks.lastWritten = { ...a, viewedAt: "2026-12-22T09:00:00.000Z" };
    mocks.list = page([b]);
    rerender(<ApplicationsView />);
    expect(screen.getByRole("button", { name: "Save remark" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide application of Deepa A" }));
    expect(screen.queryByText("Deepa A")).toBeNull();
    expect(screen.getByText("Deepa B")).toBeTruthy();
  });

  it("does not carry the open application into another filter", async () => {
    mocks.list = page([a, b]);
    const user = userEvent.setup();
    const { rerender } = render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Open application of Deepa A" }));
    mocks.lastWritten = a;
    mocks.params = { q: "Deepa B" };
    mocks.list = page([b]);
    rerender(<ApplicationsView />);
    expect(screen.queryByText("Deepa A")).toBeNull();
  });

  it("puts the row back in its place, and never twice", () => {
    const opened = { id: "a1", index: 0, list: "" };
    expect(withOpenApplication([b], opened, a)).toEqual([a, b]);
    expect(withOpenApplication([], { ...opened, index: 3 }, a)).toEqual([a]);
    expect(withOpenApplication([b, a], opened, { ...a, remark: "old" })).toEqual([b, a]);
    expect(withOpenApplication([b], null, a)).toEqual([b]);
    expect(withOpenApplication([b], opened, b)).toEqual([b]);
    expect(withOpenApplication([b], opened, undefined)).toEqual([b]);
  });
});

const customField = (id: string, label: string, sortOrder: number) => ({ id, label, type: "TEXT", options: [], hint: null, entity: "CANDIDATE", sortOrder, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });
const FOUR = [customField("p", "Product", 0), customField("k", "KYC", 1), customField("t", "Team size", 2), customField("n", "Notes", 3)];

describe("custom columns (T-2511)", () => {
  it("shows the Candidates list's columns, the first three fields, with the row's values", () => {
    mocks.fields = FOUR;
    loaded([application({ customFields: { p: "Home loans", n: "Speaks Marathi" } })]);
    render(<ApplicationsView />);
    for (const name of ["Product", "KYC", "Team size"]) expect(screen.getByRole("columnheader", { name })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Notes" })).toBeNull();
    const cells = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(cells).getByRole("cell", { name: "Home loans" })).toBeTruthy();
    // The same value as a line for narrow screens; none for a field with no value.
    expect(within(cells).getByText("Product: Home loans")).toBeTruthy();
    expect(within(cells).queryByText(/KYC:/)).toBeNull();
  });

  it("the opened row lists every live field, a dash for none, across the whole table", async () => {
    mocks.fields = FOUR;
    loaded([application({ customFields: { p: "Home loans", n: "Speaks Marathi" } })]);
    render(<ApplicationsView />);
    await userEvent.setup().click(screen.getAllByRole("button", { expanded: false }).filter((b) => !b.hasAttribute("aria-haspopup"))[0] as HTMLElement);
    const term = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(term("Product")).toBe("Home loans");
    expect(term("Notes")).toBe("Speaks Marathi");
    expect(term("KYC")).toBe("—");
    const span = document.querySelector("td[colspan]")?.getAttribute("colspan");
    expect(Number(span)).toBe(screen.getAllByRole("columnheader").length);
  });

  it("no custom field adds no column", () => {
    loaded([application({ customFields: { p: "Home loans", n: "Speaks Marathi" } })]);
    render(<ApplicationsView />);
    expect(screen.queryByRole("columnheader", { name: "Product" })).toBeNull();
    expect(screen.queryByText(/Home loans/)).toBeNull();
  });
});

describe("Everyone's applications (T-2517)", () => {
  const listed = () => mocks.useJobApplications.mock.calls.at(-1)?.[0] as Record<string, unknown>;

  it("opens on the caller's own applications", () => {
    render(<ApplicationsView />);
    expect(listed().everyone).toBeUndefined();
    expect(screen.getByRole("button", { name: "My applications" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Everyone's applications" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText(/Search colleagues' applications/)).toBeNull();
  });

  it("the switch sets the URL and clears the page, and back again", async () => {
    const user = userEvent.setup();
    render(<ApplicationsView />);
    await user.click(screen.getByRole("button", { name: "Everyone's applications" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ everyone: "1", page: null });
    await user.click(screen.getByRole("button", { name: "My applications" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ everyone: null, page: null });
  });

  it("sends everyone to the list, never to the source counts, and says whose the counts are", () => {
    mocks.params = { everyone: "1", q: "deepa" };
    mocks.sources = { items: [{ source: "direct", count: 2 }], total: 2 };
    render(<ApplicationsView />);
    expect(listed()).toMatchObject({ everyone: true, q: "deepa" });
    expect(mocks.sourceFilters).toMatchObject({ q: "deepa" });
    expect(mocks.sourceFilters).not.toHaveProperty("everyone");
    expect(screen.getByText("2 in your applications")).toBeTruthy();
    expect(screen.getByText(/Search colleagues' applications/)).toBeTruthy();
  });

  it("the counts of the own list read as before", () => {
    mocks.sources = { items: [{ source: "direct", count: 2 }], total: 2 };
    render(<ApplicationsView />);
    expect(screen.getByText("2 in all")).toBeTruthy();
  });

  it("any other value in the URL is the own list", () => {
    mocks.params = { everyone: "true" };
    render(<ApplicationsView />);
    expect(listed().everyone).toBeUndefined();
  });

  it.each(["MANAGER", "TL"])("a %s has the switch", (role) => {
    mocks.role = role;
    render(<ApplicationsView />);
    expect(screen.getByRole("group", { name: "Whose applications" })).toBeTruthy();
  });

  it("the Owner, who sees all, has no switch and sends nothing", () => {
    mocks.role = "BOSS";
    mocks.params = { everyone: "1" };
    render(<ApplicationsView />);
    expect(screen.queryByRole("group", { name: "Whose applications" })).toBeNull();
    expect(listed().everyone).toBeUndefined();
  });

  it("a limited row shows name, job, call status, picker and aligned client, and cannot be opened", () => {
    mocks.params = { everyone: "1" };
    mocks.fields = [customField("p", "Product", 0)];
    loaded([limited(), application()]);
    render(<ApplicationsView />);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    const inRow = within(row);
    expect(inRow.getByText("Deepa Other")).toBeTruthy();
    expect(inRow.getByText("Limited")).toBeTruthy();
    for (const text of ["REQ-0008 · Accountant", "Connected", "Picked by Deepa Recruiter", "Deepa Foods"]) expect(inRow.getAllByText(text).length).toBeGreaterThan(0);
    expect(inRow.queryByRole("button")).toBeNull();
    expect(inRow.queryByText("New")).toBeNull();
    expect(inRow.queryByText("Viewed")).toBeNull();
    expect(inRow.getAllByRole("cell")).toHaveLength(screen.getAllByRole("columnheader").length);
    expect(screen.getByRole("button", { name: "Open application of Deepa" })).toBeTruthy();
  });

  it("a limited row nobody called, picked or aligned says so", () => {
    mocks.params = { everyone: "1" };
    loaded([limited({ callStatus: null, pickedBy: null, alignedFor: null })]);
    render(<ApplicationsView />);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(row).getAllByText("Not called").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("Not picked").length).toBeGreaterThan(0);
    expect(row.textContent).toContain("Aligned for —");
  });

  it("no match says what colleagues' applications match on", () => {
    mocks.params = { everyone: "1", q: "98765" };
    render(<ApplicationsView />);
    expect(screen.getByText(/match on name, job and call status only/)).toBeTruthy();
  });
});
