// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { PartnerApplication } from "./queries";

const mocks = vi.hoisted(() => ({
  fields: [] as unknown[],
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  usePartnerApplications: vi.fn(),
  list: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
  setCall: vi.fn(),
  log: { data: { items: [] as unknown[], total: 0, page: 1, pageSize: 25 } as unknown, isPending: false, error: null as unknown },
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: mocks.fields } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (key: string) => mocks.params[key] ?? "", page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./queries", () => ({
  usePartnerApplications: (params: unknown) => {
    mocks.usePartnerApplications(params);
    return mocks.list;
  },
  useSetPartnerCallStatus: () => ({ mutate: mocks.setCall, isPending: false, error: null }),
  usePartnerCallLog: () => mocks.log,
}));
vi.mock("./no-job-view", () => ({ NoJobView: () => <p>No job rows</p> }));

import { PartnerApplicationsView, PartnerCallForm } from "./partner-applications-view";

const CALLED_AT = "2026-12-15T19:00:00.000Z";

function partner(over: Partial<PartnerApplication> = {}): PartnerApplication {
  return {
    id: "s1",
    stage: "INTERESTED",
    status: null,
    postInterviewStatus: null,
    postInterviewNote: null,
    customStage: null,
    rejectionReason: null,
    stageSince: "2026-12-10T10:00:00.000Z",
    candidate: { id: "c1", code: 7, name: "Deepa Rao", currentCompany: null, vendor: { id: "v1", code: 4, name: "Deepa Staffing" } },
    requirement: { id: "r1", code: 3, title: "Telecaller", client: { id: "k1", name: "Deepa Textiles" } },
    owner: { id: "u1", name: "Deepa" },
    createdAt: "2026-12-10T10:00:00.000Z",
    hasInterviewRound: false,
    pendingRequest: null,
    joiningConfirmer: { id: "u2", name: "Deepa Manager" },
    confirmsJoined: false,
    hasJoined: false,
    stageApprover: { id: "u2", name: "Deepa Manager" },
    decidesStage: false,
    canMove: false,
    joiningDate: null,
    clientFieldAnswers: [],
    missingCandidateDetails: [],
    clientFields: [],
    callStatus: null,
    callStatusAt: null,
    callStatusBy: null,
    pickedBy: null,
    pickedAt: null,
    canLogCall: true,
    partnerCandidate: { phone: "9876543210", location: null, qualification: null, industry: null, experienceMonths: null, currentCompany: null, currentCtcPaise: null, customFields: {} },
    ...over,
  };
}

function showList(items: PartnerApplication[]) {
  mocks.list = { data: { items, total: items.length, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false };
  return render(
    <TooltipProvider>
      <PartnerApplicationsView />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  installDomPolyfills();
  mocks.params = {};
  mocks.fields = [];
  mocks.setParams.mockReset();
  mocks.usePartnerApplications.mockReset();
  mocks.setCall.mockReset();
  mocks.log = { data: { items: [], total: 0, page: 1, pageSize: 25 }, isPending: false, error: null };
});
afterEach(cleanup);

describe("PartnerApplicationsView call status (T-2474)", () => {
  it("sends the call filter from the URL, and ignores an unknown one", () => {
    mocks.params = { call: "none" };
    showList([partner()]);
    expect(mocks.usePartnerApplications).toHaveBeenLastCalledWith(expect.objectContaining({ callStatus: "none" }));
    cleanup();
    mocks.params = { call: "BUSY" };
    showList([partner()]);
    expect(mocks.usePartnerApplications).toHaveBeenLastCalledWith(expect.objectContaining({ callStatus: undefined }));
  });

  it("the call status filter sets ?call and goes back to page one", async () => {
    const user = userEvent.setup();
    showList([partner()]);
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ call: "INTERESTED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Not called yet" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ call: "none", page: null });
  });

  it("shows Not called, Not picked and the aligned client for a row nobody called", () => {
    showList([partner()]);
    expect(screen.getByRole("columnheader", { name: "Call status" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Picked by" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Aligned client" })).toBeTruthy();
    expect(screen.getAllByText("Not called").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not picked").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Textiles").length).toBeGreaterThan(0);
  });

  it("links the candidate to the pipeline board with the vendor origin, so the partner scope opens the row (T-2494)", () => {
    showList([partner()]);
    const link = screen.getAllByRole("link", { name: /Deepa Rao/ })[0];
    expect(link?.getAttribute("href")).toBe("/candidates/pipeline?candidate=c1&origin=VENDOR");
  });

  it("shows the badge, who set it and when, and who picked it", () => {
    showList([
      partner({
        callStatus: "CONTACTED",
        callStatusAt: CALLED_AT,
        callStatusBy: { id: "u3", name: "Deepa TL" },
        pickedBy: { id: "u4", name: "Deepa Recruiter" },
        pickedAt: CALLED_AT,
      }),
    ]);
    expect(screen.getAllByText("Connected").length).toBeGreaterThan(0);
    expect(screen.getAllByText(`Deepa TL · ${formatDateTimeWithYear(CALLED_AT)}`).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Recruiter").length).toBeGreaterThan(0);
  });

  it("an opened row has Log call and Call history when the API allows", async () => {
    const user = userEvent.setup();
    mocks.log = {
      data: {
        items: [{ id: "c1", fromStatus: null, toStatus: "NOT_CONNECTED", note: "Switched off", createdAt: CALLED_AT, changedBy: { id: "u1", name: "Deepa" } }],
        total: 1,
        page: 1,
        pageSize: 25,
      },
      isPending: false,
      error: null,
    };
    showList([partner()]);
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.getByRole("form", { name: "Log call for Deepa Rao" })).toBeTruthy();
    const history = screen.getByRole("region", { name: "Call history" });
    expect(within(history).getByText("Switched off")).toBeTruthy();
  });

  it("hides Log call when canLogCall is false, and still shows the history", async () => {
    const user = userEvent.setup();
    showList([partner({ canLogCall: false })]);
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.queryByRole("form", { name: "Log call for Deepa Rao" })).toBeNull();
    expect(screen.getByText(/Only the recruiter of this application/)).toBeTruthy();
    expect(screen.getByText("No calls logged yet.")).toBeTruthy();
  });
});

describe("PartnerCallForm (T-2474)", () => {
  it("asks for a status first and sends nothing", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner()} />);
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("Choose a call status.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("refuses the current status", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner({ callStatus: "INTERESTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("The call status is already Interested. Choose another one.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("sends the status and the trimmed note for this submission", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner({ callStatus: "NOT_CONNECTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    await user.type(screen.getByRole("textbox", { name: /Note/ }), "  Wants Pune  ");
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall).toHaveBeenCalledWith({ id: "s1", body: { status: "INTERESTED", note: "Wants Pune" } }, expect.anything());
  });
});

describe("PartnerApplicationsView number (T-2502)", () => {
  it("shows the number under the name as a tap-to-call link, and again in the open row", async () => {
    const user = userEvent.setup();
    showList([partner()]);
    const link = screen.getByRole("link", { name: "9876543210" });
    expect(link.getAttribute("href")).toBe("tel:9876543210");
    // In the Candidate cell and never inside a hidden-at-some-width block.
    expect(link.closest("td")?.textContent).toContain("Deepa Rao");
    expect(link.closest('[class*="hidden"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.getByText("Number", { selector: "dt" }).nextElementSibling?.textContent).toBe("9876543210");
    expect(screen.getAllByRole("link", { name: "9876543210" })).toHaveLength(2);
  });

  it("a row without the profile still renders, with no link and a dash", async () => {
    const user = userEvent.setup();
    showList([partner({ partnerCandidate: undefined })]);
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.getByText("Number", { selector: "dt" }).nextElementSibling?.textContent).toBe("—");
  });
});

describe("PartnerApplicationsView candidate profile (T-2481)", () => {
  const profile = { phone: "9876543210", location: "Pune", qualification: "B.Com", industry: "Retail", experienceMonths: 30, currentCompany: "Acme", currentCtcPaise: 30000000, customFields: {} };

  it("shows location, qualification, industry, experience, company and CTC in the Profile column", () => {
    showList([partner({ partnerCandidate: profile })]);
    expect(screen.getByRole("columnheader", { name: "Profile" })).toBeTruthy();
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    // Once in the column and once in the small-screen line.
    expect(within(row).getAllByText("Pune · B.Com · Retail · 2.5 yrs")).toHaveLength(2);
    expect(within(row).getAllByText("Acme · CTC ₹3,00,000")).toHaveLength(2);
  });

  it("a fresher with a CTC of zero reads Fresher and ₹0", () => {
    showList([partner({ partnerCandidate: { ...profile, location: null, qualification: null, industry: null, experienceMonths: 0, currentCompany: null, currentCtcPaise: 0 } })]);
    const row = screen.getAllByRole("row")[1] as HTMLElement;
    expect(within(row).getAllByText("Fresher")).toHaveLength(2);
    expect(within(row).getAllByText("CTC ₹0")).toHaveLength(2);
  });

  it("an empty profile, or none in the response, shows a dash", () => {
    showList([partner(), partner({ id: "s2", partnerCandidate: undefined })]);
    const rows = screen.getAllByRole("row").slice(1) as HTMLElement[];
    for (const row of rows) expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("the open row lists the profile with labels and a dash for what is missing", async () => {
    const user = userEvent.setup();
    showList([partner({ partnerCandidate: { ...profile, currentCompany: null } })]);
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    const term = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(term("Location")).toBe("Pune");
    expect(term("Qualification")).toBe("B.Com");
    expect(term("Experience")).toBe("2.5 yrs");
    expect(term("Current company")).toBe("—");
    expect(term("Current CTC")).toBe("₹3,00,000 a year");
  });
});

const customField = (id: string, label: string, sortOrder: number) => ({ id, label, type: "TEXT", options: [], hint: null, entity: "CANDIDATE", sortOrder, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });
const FOUR = [customField("p", "Product", 0), customField("k", "KYC", 1), customField("t", "Team size", 2), customField("n", "Notes", 3)];

describe("custom columns (T-2511)", () => {
  it("shows the Candidates list's columns, the first three fields, with the row's values", () => {
    mocks.fields = FOUR;
    showList([partner({ partnerCandidate: { phone: "9876543210", location: null, qualification: null, industry: null, experienceMonths: null, currentCompany: null, currentCtcPaise: null, customFields: { p: "Home loans", n: "Speaks Marathi" } } })]);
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
    showList([partner({ partnerCandidate: { phone: "9876543210", location: null, qualification: null, industry: null, experienceMonths: null, currentCompany: null, currentCtcPaise: null, customFields: { p: "Home loans", n: "Speaks Marathi" } } })]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    const term = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(term("Product")).toBe("Home loans");
    expect(term("Notes")).toBe("Speaks Marathi");
    expect(term("KYC")).toBe("—");
    const span = document.querySelector("td[colspan]")?.getAttribute("colspan");
    expect(Number(span)).toBe(screen.getAllByRole("columnheader").length);
  });

  it("no custom field adds no column", () => {
    showList([partner({ partnerCandidate: { phone: "9876543210", location: null, qualification: null, industry: null, experienceMonths: null, currentCompany: null, currentCtcPaise: null, customFields: { p: "Home loans", n: "Speaks Marathi" } } })]);
    expect(screen.queryByRole("columnheader", { name: "Product" })).toBeNull();
    expect(screen.queryByText(/Home loans/)).toBeNull();
  });
});

describe("the two views (T-2543)", () => {
  it("shows the candidates on a job by default and never the other list", () => {
    showList([partner()]);
    const nav = screen.getByRole("navigation", { name: "Partner applications views" });
    expect(within(nav).getByRole("link", { name: "On a job" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "No job yet" }).getAttribute("href")).toBe("/candidates/partner-applications?view=no-job");
    expect(screen.queryByText("No job rows")).toBeNull();
  });

  it("?view=no-job shows the candidates with no job and asks for no submissions", () => {
    mocks.params = { view: "no-job" };
    showList([partner()]);
    expect(screen.getByText("No job rows")).toBeTruthy();
    expect(screen.getByRole("link", { name: "No job yet" }).getAttribute("aria-current")).toBe("page");
    expect(mocks.usePartnerApplications).not.toHaveBeenCalled();
  });

  it("an unknown view is the first one", () => {
    mocks.params = { view: "other" };
    showList([partner()]);
    expect(mocks.usePartnerApplications).toHaveBeenCalled();
  });
});
