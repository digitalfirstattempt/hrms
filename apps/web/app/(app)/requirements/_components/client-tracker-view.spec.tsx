// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, STAGE_LABEL, clientTrackerExportFileName, defaultPermission, type PermissionAction, type PermissionModule, type Role, type Stage } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayInIndia } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  role: "MANAGER",
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  useClientTracker: vi.fn(),
  trackerClients: vi.fn(),
  trackerRequirements: vi.fn(),
  choice: vi.fn(),
  denied: [] as string[],
  exportCsv: vi.fn(),
  saveBlob: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
const paged = { data: { pages: [{ items: [] }] }, error: null, isPending: false, hasNextPage: false, fetchNextPage: vi.fn(), isFetchingNextPage: false };

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({
  useCan: (module: PermissionModule, action: PermissionAction) => !mocks.denied.includes(`${module}:${action}`) && defaultPermission(mocks.role as Role, module, action),
}));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: { get: (key: string) => mocks.params[key] ?? null }, page: 1, setParams: mocks.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: Stage) => STAGE_LABEL[stage] }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./queries", () => ({
  useClientTracker: (params: unknown) => {
    mocks.useClientTracker(params);
    return mocks.query;
  },
  useTrackerClientOptions: (q: string) => {
    mocks.trackerClients(q);
    return paged;
  },
  useTrackerRequirementOptions: (clientId: string | undefined, q: string) => {
    mocks.trackerRequirements(clientId, q);
    return paged;
  },
  useTrackerOwnerOptions: () => paged,
  useTrackerVendorOptions: () => paged,
  useTrackerVendorChoice: (id: string | undefined) => mocks.choice("vendor", id),
  useExportClientTracker: () => ({ mutate: mocks.exportCsv, isPending: false }),
  useTrackerClientChoice: (id: string | undefined) => mocks.choice("client", id),
  useTrackerRequirementChoice: (id: string | undefined) => mocks.choice("requirement", id),
  useTrackerOwnerChoice: (id: string | undefined) => mocks.choice("owner", id),
}));

import { ClientTrackerView } from "./client-tracker-view";

const row = {
  id: "s1",
  stage: "INTERVIEW_SCHEDULED",
  status: null,
  postInterviewStatus: "SHORTLISTED",
  createdAt: "2026-12-01T05:00:00.000Z",
  clientFormFilled: true,
  clientFormFilledAt: "2026-12-03T05:00:00.000Z",
  candidate: { id: "c1", code: 7, name: "Deepa", phone: "9876543210", email: null, education: null, experienceMonths: 0, dateOfBirth: null },
  requirement: { id: "r1", code: 12, title: "Telecaller", client: { id: "cl1", name: "Deepa Textiles" } },
  owner: { id: "u1", name: "Deepa Rao" },
  vendor: null,
  interviewAt: null,
  interviewTimeSet: true,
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
    mocks.denied = [];
    mocks.choice.mockReturnValue({ data: undefined, isError: false });
    mocks.query = { data: undefined, isPending: true, error: null, isFetching: true };
  });
  afterEach(cleanup);

  it("reads every client in scope with no client chosen, with a Client column and no answer columns (T-2492)", () => {
    mocks.query = loaded({ fields: [], items: [row], total: 1, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    render(<ClientTrackerView />);
    expect(mocks.useClientTracker).toHaveBeenCalledWith({ sort: "-createdAt", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.queryByText("Choose a client")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filter by client" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Client" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Deepa Textiles" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Stage" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: STAGE_LABEL.INTERVIEW_SCHEDULED })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Shortlisted" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Latest interview" })).toBeTruthy();
    // The stored answers are one client's form: no answer column across clients.
    expect(screen.queryByRole("columnheader", { name: "Reference by" })).toBeNull();
  });

  it("offers the position without a client and keeps a job in the URL on its own (T-2503)", () => {
    mocks.params = { requirement: "r1" };
    render(<ClientTrackerView />);
    expect(screen.getByRole("combobox", { name: "Filter by position" })).toBeTruthy();
    expect(mocks.trackerRequirements).toHaveBeenCalledWith(undefined, "");
    expect(mocks.useClientTracker).toHaveBeenCalledWith(expect.objectContaining({ clientId: undefined, requirementId: "r1" }));
  });

  describe("filters, order and form marker (T-2503)", () => {
    const show = (items: unknown[] = [row]) => {
      mocks.query = loaded({ fields: [], items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE });
      render(<ClientTrackerView />);
    };
    const openPanel = () => fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));

    it("sends every filter and the sort from the URL, and counts the panel's", () => {
      mocks.params = {
        qualification: "B.Com",
        experience: "FRESHER",
        owner: "u1",
        interviewFrom: "2026-12-01",
        interviewTo: "2026-12-31",
        form: "FILLED",
        sort: "name",
      };
      show();
      expect(mocks.useClientTracker).toHaveBeenCalledWith({
        qualification: "B.Com",
        experience: "FRESHER",
        ownerId: "u1",
        interviewFrom: "2026-12-01",
        interviewTo: "2026-12-31",
        form: "FILLED",
        sort: "name",
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
      });
      expect(screen.getByRole("button", { name: "Filters · 5" })).toBeTruthy();
    });

    it("re-sorts on a header click and goes back to page 1; the default order leaves the URL clean", () => {
      show();
      expect(screen.getByRole("columnheader", { name: "Put forward" }).getAttribute("aria-sort")).toBe("descending");
      fireEvent.click(screen.getByRole("button", { name: "Candidate name" }));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ sort: "name", page: null });
      cleanup();
      mocks.params = { sort: "createdAt" };
      show();
      fireEvent.click(screen.getByRole("button", { name: "Put forward" }));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ sort: null, page: null });
    });

    it("sorts by the latest interview, newest first (T-2512)", () => {
      show();
      fireEvent.click(screen.getByRole("button", { name: "Latest interview" }));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ sort: "-interview", page: null });
    });

    it.each([
      ["Form filled from", "filledFrom"],
      ["Form filled to", "filledTo"],
      ["Date of birth from", "dobFrom"],
      ["Date of birth to", "dobTo"],
    ])("sets %s and resets the page (T-2512)", (label, key) => {
      show();
      openPanel();
      fireEvent.change(screen.getByLabelText(label), { target: { value: "2001-12-01" } });
      expect(mocks.setParams).toHaveBeenLastCalledWith({ [key]: "2001-12-01", page: null });
    });

    it("names a linked vendor in the panel (T-2512)", () => {
      mocks.params = { vendor: "v9" };
      mocks.choice.mockImplementation((kind: string, id: string | undefined) => ({ isError: false, data: kind === "vendor" && id ? { id, name: "Deepa Staffing" } : undefined }));
      show();
      expect(mocks.useClientTracker).toHaveBeenCalledWith(expect.objectContaining({ vendorId: "v9" }));
      openPanel();
      expect(screen.getByRole("combobox", { name: "Filter by vendor" }).textContent).toBe("Deepa Staffing");
    });

    it("marks each row filled or not, with the form's own time", () => {
      show([row, { ...row, id: "s2", clientFormFilledAt: null }, { ...row, id: "s3", clientFormFilled: false, clientFormFilledAt: null }]);
      const [, filled, old, none] = screen.getAllByRole("row");
      expect(within(filled).getByText("Filled")).toBeTruthy();
      expect(within(filled).getByText(/^3 Dec 2026/)).toBeTruthy();
      expect(within(filled).getByText(/^1 Dec 2026/)).toBeTruthy();
      expect(within(old).getByText("Time not recorded")).toBeTruthy();
      expect(within(none).getByText("Not filled")).toBeTruthy();
    });

    it("saves the typed qualification on Enter and when the panel closes, only when it changed", () => {
      show();
      openPanel();
      const box = screen.getByRole("textbox", { name: "Filter by qualification" });
      fireEvent.blur(box);
      expect(mocks.setParams).not.toHaveBeenCalled();
      fireEvent.change(box, { target: { value: " MBA " } });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      expect(mocks.setParams).toHaveBeenCalledWith({ qualification: "MBA", page: null });
    });

    it("sets one end of the interview range and resets the page", () => {
      show();
      openPanel();
      fireEvent.change(screen.getByLabelText("Interview from"), { target: { value: "2026-12-01" } });
      expect(mocks.setParams).toHaveBeenLastCalledWith({ interviewFrom: "2026-12-01", page: null });
    });

    it("clears only the panel's filters", () => {
      mocks.params = { client: "cl1", form: "FILLED" };
      show();
      openPanel();
      fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
      expect(mocks.setParams).toHaveBeenLastCalledWith({
        qualification: null,
        experience: null,
        owner: null,
        vendor: null,
        interviewFrom: null,
        interviewTo: null,
        form: null,
        filledFrom: null,
        filledTo: null,
        dobFrom: null,
        dobTo: null,
        page: null,
      });
    });

    it("names a linked client and position that are not on the first picker page", () => {
      mocks.params = { client: "cl9", requirement: "r9" };
      mocks.choice.mockImplementation((kind: string, id: string | undefined) => ({
        isError: false,
        data: id && (kind === "client" ? { id, name: "Deepa Foods" } : { id, code: 9, title: "Field sales" }),
      }));
      show();
      expect(mocks.choice).toHaveBeenCalledWith("client", "cl9");
      expect(screen.getByRole("combobox", { name: "Filter by client" }).textContent).toBe("Deepa Foods");
      expect(screen.getByRole("combobox", { name: "Filter by position" }).textContent).toBe("Field sales (REQ-0009)");
    });

    it("says a linked job with nobody aligned has no candidates, and a failed lookup is unavailable", () => {
      mocks.params = { client: "cl9", requirement: "r9" };
      mocks.choice.mockImplementation((kind: string, id: string | undefined) => (kind === "client" ? { data: undefined, isError: id !== undefined } : { data: id && null, isError: false }));
      show([]);
      expect(screen.getByRole("combobox", { name: "Filter by client" }).textContent).toBe("Unavailable");
      expect(screen.getByRole("combobox", { name: "Filter by position" }).textContent).toBe("No aligned candidates");
    });
  });

  describe("Export CSV (T-2512)", () => {
    const button = () => screen.queryByRole("button", { name: "Export CSV" });
    const one = { fields: [], items: [row], total: 1, page: 1, pageSize: DEFAULT_PAGE_SIZE };

    it("exports the page's filters and order, without a page, and saves the file", () => {
      mocks.params = { client: "cl1", vendor: "v1", dobFrom: "2000-01-01", sort: "-interview" };
      mocks.query = loaded(one);
      render(<ClientTrackerView />);
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      const [params, handlers] = mocks.exportCsv.mock.calls[0];
      expect(params).toEqual({ clientId: "cl1", vendorId: "v1", dobFrom: "2000-01-01", sort: "-interview" });
      const blob = new Blob(["x"]);
      handlers.onSuccess(blob);
      expect(mocks.saveBlob).toHaveBeenCalledWith(blob, clientTrackerExportFileName(todayInIndia()));
      expect(mocks.toast.success).toHaveBeenCalled();
      handlers.onError(new Error("x"));
      expect(mocks.toast.error).toHaveBeenCalledTimes(1);
    });

    it("is off while loading and with no row", () => {
      render(<ClientTrackerView />);
      expect(button()).toHaveProperty("disabled", true);
      cleanup();
      mocks.query = loaded({ ...one, items: [], total: 0 });
      render(<ClientTrackerView />);
      expect(button()).toHaveProperty("disabled", true);
    });

    it.each([
      ["BOSS", true],
      ["MANAGER", true],
      ["TL", false],
      ["RECRUITER", false],
    ])("shows for a %s: %s", (role, shown) => {
      mocks.role = role;
      mocks.query = loaded(one);
      render(<ClientTrackerView />);
      expect(button() !== null).toBe(shown);
    });

    it.each(["report_builder:export", "report_builder:view"])("hides once the Owner takes %s away", (pair) => {
      mocks.denied = [pair];
      mocks.query = loaded(one);
      render(<ClientTrackerView />);
      expect(button()).toBeNull();
    });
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
    expect(mocks.useClientTracker).toHaveBeenCalledWith({ clientId: "cl1", requirementId: "r1", q: "deepa", sort: "-createdAt", page: 1, pageSize: DEFAULT_PAGE_SIZE });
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

  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"])("gives a %s the tracker's own client choices (T-2503)", (role) => {
    mocks.role = role;
    render(<ClientTrackerView />);
    expect(mocks.trackerClients).toHaveBeenCalledWith("");
  });

  it("refuses Accounts without reading", () => {
    mocks.role = "ACCOUNTS";
    render(<ClientTrackerView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useClientTracker).not.toHaveBeenCalled();
  });
});
