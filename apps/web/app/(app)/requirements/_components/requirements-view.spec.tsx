// @vitest-environment jsdom
import type { PermissionAction, PermissionModule, Role } from "@fa/shared";
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  /** Actions the Owner blocked for this person, as `module.action`. */
  blocked: [] as string[],
  role: "MANAGER",
  /** Every staff role reads the terms today (D-22475); this stands in for a role the API would not send them to. */
  termsHidden: false,
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
  /** The live job fields (T-2426) and what the list asked the API for. */
  fields: undefined as unknown[] | undefined,
  asked: undefined as Record<string, unknown> | undefined,
  panel: { active: 0 },
}));

vi.mock("@fa/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fa/shared")>();
  return { ...actual, canSeeRequirementTerms: (role: Parameters<typeof actual.canSeeRequirementTerms>[0]) => !mocks.termsHidden && actual.canSeeRequirementTerms(role) };
});
vi.mock("@/lib/api/client", () => ({ api: { GET: vi.fn() } }));
vi.mock("@/lib/permissions", async () => {
  const { defaultPermission } = await import("@fa/shared");
  return { useCan: (m: PermissionModule, a: PermissionAction) => !mocks.blocked.includes(`${m}.${a}`) && defaultPermission(mocks.role as Role, m, a) };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: { get: (key: string) => mocks.params[key] ?? null }, page: 1, setParams: mocks.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/quick-action", () => ({ useCreatePageFromUrl: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/patterns/filters-popover", async (original) => ({
  ...(await original<typeof import("@/components/patterns/filters-popover")>()),
  FiltersPopover: ({ active }: { active: number }) => {
    mocks.panel.active = active;
    return null;
  },
}));
vi.mock("./vacancy-inventory", () => ({ VacancyInventory: () => null }));
vi.mock("./client-filter", () => ({ ClientFilter: () => null }));
vi.mock("./assignee-filter", () => ({ AssigneeFilter: () => null }));
vi.mock("./requirement-detail-sheet", () => ({ RequirementDetailSheet: () => null }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: () => ({ data: mocks.fields && { items: mocks.fields } }) }));
vi.mock("./queries", () => ({
  useRequirements: (params: Record<string, unknown>) => {
    mocks.asked = params;
    return mocks.query;
  },
}));

import { RequirementsView } from "./requirements-view";

/** A list row as the API sends it to a terms role (T-2477): salary for all, payment and replacement days with the terms. */
const requirement = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  code: 12,
  title: "Telecaller",
  location: "Pune",
  client: { id: "c1", code: 3, name: "Deepa Foods", creditDays: 45, feeCtcBasis: "MONTHLY_CTC" },
  openings: 4,
  joinedCount: 0,
  counts: null,
  assignments: [],
  priority: "MEDIUM",
  status: "OPEN",
  approvalStatus: "APPROVED",
  createdAt: "2026-12-01T05:00:00.000Z",
  salaryMinPaise: 2_500_000,
  salaryMaxPaise: 3_500_000,
  salaryBasis: "MONTHLY_CTC",
  feePaise: null,
  feePercentBp: null,
  feeCtcBasis: null,
  paymentTerms: { days: 30, source: "JOB", heldDays: null, heldBy: null },
  replacementDays: 60,
  ...over,
});

function show(items: unknown[]) {
  mocks.query = { data: { items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE }, isPending: false, error: null, isFetching: false };
  render(<RequirementsView />);
}

const header = (name: string) => screen.queryByRole("columnheader", { name });
/** The cell of `row` (0-based body row) under the column `name`. */
function cellUnder(name: string, row = 0): HTMLElement {
  const headers = screen.getAllByRole("columnheader");
  const index = headers.findIndex((h) => h.textContent === name);
  expect(index).toBeGreaterThanOrEqual(0);
  const body = screen.getAllByRole("row").slice(1)[row];
  return within(body).getAllByRole("cell")[index];
}

describe("RequirementsView terms columns (T-2491)", () => {
  beforeEach(() => {
  mocks.blocked = [];
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.termsHidden = false;
    mocks.params = {};
  });
  afterEach(cleanup);

  it("shows Salary, Payment days and Replacement days with the job's own values", () => {
    show([requirement()]);
    expect(cellUnder("Salary").textContent).toBe("₹25,000 to ₹35,000 (Monthly CTC)");
    expect(cellUnder("Payment days").textContent).toBe("30 days");
    expect(cellUnder("Replacement days").textContent).toBe("60 days");
  });

  it("falls back to the client's credit days when the job has no payment days, as the detail does", () => {
    show([requirement({ paymentTerms: { days: 45, source: "CLIENT", heldDays: null, heldBy: null } })]);
    expect(cellUnder("Payment days").textContent).toBe("45 days (client's)");
  });

  it("shows the agency default when neither the job nor the client has payment days (T-2508), and a dash for no replacement days", () => {
    show([requirement({ paymentTerms: { days: 30, source: "DEFAULT", heldDays: null, heldBy: null }, replacementDays: null })]);
    expect(cellUnder("Payment days").textContent).toBe("30 days (default)");
    expect(cellUnder("Replacement days").textContent).toBe("—");
  });

  it("shows zero replacement days and one payment day as values, not as none", () => {
    show([requirement({ paymentTerms: { days: 1, source: "JOB", heldDays: null, heldBy: null }, replacementDays: 0 })]);
    expect(cellUnder("Payment days").textContent).toBe("1 day");
    expect(cellUnder("Replacement days").textContent).toBe("0 days");
  });

  it("shows a dash for a job with no salary, and a one-ended range in words", () => {
    show([requirement({ salaryMinPaise: null, salaryMaxPaise: null }), requirement({ id: "r2", salaryMaxPaise: null })]);
    expect(cellUnder("Salary", 0).textContent).toBe("—");
    expect(cellUnder("Salary", 1).textContent).toBe("From ₹25,000 (Monthly CTC)");
  });

  it("shows the terms to a Recruiter, who has no Fee column", () => {
    mocks.role = "RECRUITER";
    show([requirement()]);
    expect(header("Fee")).toBeNull();
    expect(cellUnder("Salary").textContent).toBe("₹25,000 to ₹35,000 (Monthly CTC)");
    expect(cellUnder("Payment days").textContent).toBe("30 days");
    expect(cellUnder("Replacement days").textContent).toBe("60 days");
  });

  it("leaves out Payment days and Replacement days for a role the API sends no terms to, and keeps Salary", () => {
    mocks.termsHidden = true;
    show([requirement({ paymentTerms: undefined, replacementDays: undefined, client: { id: "c1", code: 3, name: "Deepa Foods" } })]);
    expect(header("Payment days")).toBeNull();
    expect(header("Replacement days")).toBeNull();
    expect(cellUnder("Salary").textContent).toBe("₹25,000 to ₹35,000 (Monthly CTC)");
    expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")).toHaveLength(screen.getAllByRole("columnheader").length);
  });

  it("puts the new columns after Age and around Fee, in the sheet's order", () => {
    show([requirement()]);
    const names = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(names.slice(names.indexOf("Age"))).toEqual(["Age", "Salary", "Fee", "Payment days", "Replacement days", "Status", "Approval"]);
  });

  it("hides the new columns below lg so the table fits a phone", () => {
    show([requirement()]);
    for (const name of ["Salary", "Payment days", "Replacement days"]) {
      expect(header(name)?.className).toMatch(/\bhidden\b.*\blg:table-cell\b/);
      expect(cellUnder(name).className).toMatch(/\bhidden\b.*\blg:table-cell\b/);
    }
  });
});

describe("RequirementsView position counts (T-2466, T-2493)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "RECRUITER";
    mocks.termsHidden = false;
    mocks.params = {};
  });
  afterEach(cleanup);

  // A Recruiter's counts are only the candidates in their own scope, and the header says so (T-2508).
  const countsCell = () => cellUnder("Your candidatesAligned / Sel / Rej / Joined");

  it("renders each count as a link to that bucket of the requirement's candidates", () => {
    show([requirement({ counts: { aligned: 7, selected: 2, rejected: 1, joined: 3 } })]);
    const cell = countsCell();
    expect(cell.textContent).toBe("7 / 2 / 1 / 3");
    const links = within(cell).getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["7", "/requirements/r1?outcome=aligned"],
      ["2", "/requirements/r1?outcome=selected"],
      ["1", "/requirements/r1?outcome=rejected"],
      ["3", "/requirements/r1?outcome=joined"],
    ]);
    expect(links[1].getAttribute("aria-label")).toBe("2 selected, open the candidates");
    expect(cell.querySelector("[title]")?.getAttribute("title")).toBe("7 aligned, 2 selected, 1 rejected, 3 joined");
  });

  it("keeps a zero count as plain text, not a link", () => {
    show([requirement({ counts: { aligned: 4, selected: 0, rejected: 0, joined: 0 } })]);
    const cell = countsCell();
    expect(cell.textContent).toBe("4 / 0 / 0 / 0");
    expect(within(cell).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/requirements/r1?outcome=aligned"]);
  });

  it("has no link when every count is zero", () => {
    show([requirement({ counts: { aligned: 0, selected: 0, rejected: 0, joined: 0 } })]);
    expect(within(countsCell()).queryAllByRole("link")).toEqual([]);
  });

  it("does not call a Manager's counts their own (T-2508)", () => {
    mocks.role = "MANAGER";
    show([requirement({ counts: { aligned: 7, selected: 2, rejected: 1, joined: 3 } })]);
    expect(cellUnder("Aligned / Sel / Rej / Joined").textContent).toBe("7 / 2 / 1 / 3");
  });

  it("shows a dash when the API sent no counts", () => {
    show([requirement({ counts: null })]);
    expect(countsCell().textContent).toBe("—");
    expect(within(countsCell()).queryAllByRole("link")).toEqual([]);
  });
});

describe("RequirementsView with create blocked (T-2136)", () => {
  it("has no Add requirement link", () => {
    mocks.role = "MANAGER";
    const first = render(<RequirementsView />);
    expect(screen.queryAllByRole("link", { name: "Add requirement" }).length).toBeGreaterThan(0);
    first.unmount();
    mocks.blocked = ["requirements.create"];
    render(<RequirementsView />);
    expect(screen.queryByRole("link", { name: "Add requirement" })).toBeNull();
  });
});

describe("RequirementsView custom field filter (T-2426)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.params = { field: "f1", fieldValue: "Night" };
    mocks.fields = [{ id: "f1", label: "Shift", type: "TEXT", options: [] }];
  });
  afterEach(() => {
    cleanup();
    mocks.fields = undefined;
    mocks.params = {};
  });

  it("asks the API for the field and value of the URL, counts one panel filter and says no match", () => {
    show([]);
    expect(mocks.asked).toMatchObject({ customField: "f1", customValue: "Night" });
    expect(mocks.panel.active).toBe(1);
    expect(screen.getByText("No requirements match these filters")).toBeTruthy();
  });

  it("drops a field that is not live for the caller", () => {
    mocks.fields = [];
    show([]);
    expect(mocks.asked).not.toHaveProperty("customField");
    expect(mocks.panel.active).toBe(0);
    expect(screen.getByText("No requirements yet")).toBeTruthy();
  });

  it("does not filter before a value is chosen", () => {
    mocks.params = { field: "f1" };
    show([]);
    expect(mocks.asked).not.toHaveProperty("customField");
  });
});
