// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { CLIENT_FEE_TEXT, RequirementFacts, RequirementFeeLine, requirementFactSections } from "./requirement-facts";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers();
  // 19:00 UTC is the next day in India, so a time zone slip in "Added" would show.
  vi.setSystemTime(new Date("2026-12-06T19:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A requirement with every optional fact empty, as a fee role reads it. */
function bare(over: Partial<Requirement> = {}, client: Partial<Requirement["client"]> = {}): Requirement {
  return {
    id: "r1",
    code: 7,
    title: "Telecaller for Deepa Foods",
    openings: 3,
    joinedCount: 0,
    status: "OPEN",
    priority: "MEDIUM",
    filledRule: "OFF",
    autoReopen: false,
    autoStatus: false,
    location: null,
    description: null,
    feePaise: null,
    feePercentBp: null,
    feeCtcBasis: null,
    replacementDays: null,
    experienceMinYears: null,
    experienceMaxYears: null,
    salaryMinPaise: null,
    salaryMaxPaise: null,
    salaryBasis: "MONTHLY_CTC",
    showClientName: true,
    qualification: null,
    ageMin: null,
    ageMax: null,
    gender: "ANY",
    industry: null,
    createdAt: "2026-12-01T10:00:00Z",
    client: { id: "c1", code: 1, name: "Deepa Foods", requiredSubmissionFields: [], feeCtcBasis: null, ...client },
    ...over,
  } as unknown as Requirement;
}

function show(req: Requirement, role: Role = "MANAGER") {
  return render(<RequirementFacts requirement={req} role={role} />);
}

const valueOf = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

describe("RequirementFacts sections (T-2448, CH-22)", () => {
  it("groups the facts under titled sections in order", () => {
    show(bare({ location: "Pune", salaryMinPaise: 2_000_000, salaryMaxPaise: 3_000_000 }));
    const titles = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(titles).toEqual(["Role", "Client", "Pay and fee", "Dates"]);
    const role = screen.getByRole("region", { name: "Role" });
    expect(within(role).getByText("Location")).toBeTruthy();
    expect(within(role).getByText("Pune")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Pay and fee" })).getByText("Salary")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Client" })).getByText("Deepa Foods")).toBeTruthy();
  });

  it("an empty requirement shows no dash rows and none of the empty facts", () => {
    const { container } = show(bare());
    expect(container.textContent).not.toContain("—");
    for (const label of ["Location", "Experience", "Qualification", "Age", "Gender", "Industry", "Salary", "Replacement"]) {
      expect(screen.queryByText(label, { selector: "dt" })).toBeNull();
    }
    // The always-known facts stay.
    expect(valueOf("Openings")).toBe("0 joined of 3");
    expect(valueOf("When filled")).toBeTruthy();
    expect(valueOf("Client")).toBe("Deepa Foods");
    expect(valueOf("Client name")).toBe("Shown");
    expect(valueOf("Added")).toMatch(/\(.+\)$/);
  });

  it("shows each filled fact", () => {
    show(
      bare({
        location: "Pune",
        experienceMinYears: 1,
        experienceMaxYears: 3,
        qualification: "Graduate",
        ageMin: 21,
        ageMax: 30,
        gender: "FEMALE",
        industry: "Retail",
        showClientName: false,
        replacementDays: 1,
        joinedCount: 2,
      }),
    );
    expect(valueOf("Experience")).toBe("1 to 3 years");
    expect(valueOf("Qualification")).toBe("Graduate");
    expect(valueOf("Age")).toBe("21 to 30 years");
    expect(valueOf("Gender")).toBe("Female");
    expect(valueOf("Industry")).toBe("Retail");
    expect(valueOf("Client name")).toBe("Confidential");
    expect(valueOf("Replacement")).toBe("1 day");
    expect(valueOf("Openings")).toBe("2 joined of 3");
  });

  it("leaves out 'Any' gender: no preference is not a fact", () => {
    show(bare({ gender: "ANY" }));
    expect(screen.queryByText("Gender", { selector: "dt" })).toBeNull();
  });

  it("drops a section left with no facts", () => {
    // A Recruiter sees no fee or replacement, and an empty salary leaves the pay section with nothing.
    const sections = requirementFactSections(bare(), "RECRUITER");
    expect(sections.map((s) => s.title)).toEqual(["Role", "Client", "Dates"]);
  });

  it("keeps a zero salary bound as a fact", () => {
    show(bare({ salaryMinPaise: 0, salaryMaxPaise: 1_000_000 }));
    expect(valueOf("Salary")).toMatch(/0/);
  });
});

describe("RequirementFacts fee line (T-2448, CH-22)", () => {
  it("shows a flat amount on one Fee line, with no Fee percent row", () => {
    show(bare({ feePaise: 5_000_000 }));
    expect(valueOf("Fee")).toMatch(/50,000/);
    expect(screen.queryByText("Fee percent")).toBeNull();
  });

  it("shows a percent with the job's own CTC basis", () => {
    show(bare({ feePercentBp: 833, feeCtcBasis: "ANNUAL_CTC" }, { feeCtcBasis: "TAKE_HOME" }));
    expect(valueOf("Fee")).toBe("8.33% of annual CTC");
  });

  it("shows a percent with the client's basis when the job has none", () => {
    show(bare({ feePercentBp: 800 }, { feeCtcBasis: "TAKE_HOME" }));
    expect(valueOf("Fee")).toBe("8% of monthly take-home");
  });

  it("puts the percent first and the flat fee after it when both are set (the invoice uses the percent)", () => {
    show(bare({ feePercentBp: 800, feePaise: 5_000_000 }, { feeCtcBasis: "MONTHLY_CTC" }));
    expect(valueOf("Fee")).toMatch(/^8% of monthly CTC, else ₹\s?50,000/);
  });

  it("reads a zero percent as no percent", () => {
    show(bare({ feePercentBp: 0, feePaise: 1_000_000 }));
    expect(valueOf("Fee")).toMatch(/^₹\s?10,000/);
    expect(valueOf("Fee")).not.toContain("%");
  });

  it("shows a zero flat fee as money, not the client's fee", () => {
    show(bare({ feePaise: 0 }));
    expect(valueOf("Fee")).toMatch(/₹\s?0/);
    expect(valueOf("Fee")).not.toContain(CLIENT_FEE_TEXT);
  });

  it.each([
    ["MONTHLY_CTC", `${CLIENT_FEE_TEXT} · Same as client (monthly CTC)`],
    ["TAKE_HOME", `${CLIENT_FEE_TEXT} · Same as client (monthly take-home)`],
    [null, CLIENT_FEE_TEXT],
  ] as const)("falls back to the client's fee with its terms (client basis %s)", (basis, text) => {
    show(bare({}, { feeCtcBasis: basis }));
    expect(valueOf("Fee")).toBe(text);
  });

  it("names the job's own basis on the client's fee fallback", () => {
    show(bare({ feeCtcBasis: "MONTHLY_TAKE_HOME" }, { feeCtcBasis: "MONTHLY_CTC" }));
    expect(valueOf("Fee")).toBe(`${CLIENT_FEE_TEXT} · Monthly take-home`);
  });

  const billingTerms = (over: Record<string, unknown> = {}) => ({ model: "PERCENT_OF_CTC", feePaise: null, feeBasisPoints: 1000, feeBase: null, feeCtcBasis: "MONTHLY_CTC", agreement: null, ...over }) as never;

  it.each([
    [{}, null, "10% of monthly CTC"],
    [{}, "MONTHLY_TAKE_HOME", "10% of monthly take-home"],
    [{ model: "FLAT", feePaise: null }, null, "no fee agreed yet"],
  ] as const)("names the fee billing charges the client (%j, job basis %s)", (over, jobBasis, text) => {
    show(bare({ feeCtcBasis: jobBasis }, { billingTerms: billingTerms(over) }));
    expect(valueOf("Fee")).toBe(`${CLIENT_FEE_TEXT} · ${text}`);
  });

  it("shows the job's own slabs before its flat fee, not the client's fee", () => {
    show(bare({ feeSlabs: [{ upToCtcPaise: null, flatPaise: null, basisPoints: 800 }] }, { billingTerms: billingTerms() }));
    expect(valueOf("Fee")).toBe("Slabs by annual CTC");
  });

  it.each(["BOSS", "MANAGER", "ACCOUNTS"] as const)("shows the fee to %s", (role) => {
    show(bare({ feePaise: 5_000_000 }), role);
    expect(screen.getByText("Fee", { selector: "dt" })).toBeTruthy();
  });

  it.each(["TL", "RECRUITER"] as const)("hides the fee from %s, even when a fee key is present", (role) => {
    show(bare({ feePaise: 5_000_000, feePercentBp: 800 }), role);
    expect(screen.queryByText("Fee", { selector: "dt" })).toBeNull();
    expect(screen.queryByText(CLIENT_FEE_TEXT)).toBeNull();
  });
});

const ALL_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const;

describe("RequirementFacts replacement days (T-2477, D-22475)", () => {
  it.each(ALL_ROLES)("shows them to %s", (role) => {
    show(bare({ replacementDays: 30 }), role);
    expect(valueOf("Replacement")).toBe("30 days");
  });

  it.each(ALL_ROLES)("shows zero days as a fact to %s", (role) => {
    show(bare({ replacementDays: 0 }), role);
    expect(valueOf("Replacement")).toBe("0 days");
  });

  it("leaves the fact out when the job has none", () => {
    show(bare({ replacementDays: null }), "RECRUITER");
    expect(screen.queryByText("Replacement", { selector: "dt" })).toBeNull();
  });
});

/** The list's Fee column and the pipeline summary render this line too, so a percent override never reads "Client's fee". */
describe("RequirementFeeLine on its own", () => {
  it("shows the job's percent, not the client's fee, when only a percent override is set", () => {
    render(<RequirementFeeLine requirement={bare({ feePercentBp: 833 })} />);
    expect(document.body.textContent).toContain("8.33%");
    expect(document.body.textContent).not.toContain(CLIENT_FEE_TEXT);
  });

  it("a zero percent is no override: the flat fee shows", () => {
    render(<RequirementFeeLine requirement={bare({ feePercentBp: 0, feePaise: 500_000 })} />);
    expect(document.body.textContent).toContain("5,000");
    expect(document.body.textContent).not.toContain("%");
  });

  const billed = { billingTerms: { model: "PERCENT_OF_CTC", feePaise: null, feeBasisPoints: 1000, feeBase: null, feeCtcBasis: "MONTHLY_CTC", agreement: null } } as unknown as Partial<Requirement["client"]>;

  it.each([
    ["PENDING", "₹10,000 waiting for approval"],
    ["REJECTED", "₹10,000 rejected"],
    ["JOB_NOT_APPROVED", "₹10,000 once the job is approved"],
  ] as const)("a %s fee is never the fee: the client's leads, the job's stands beside it (T-2508)", (overrideState, note) => {
    render(<RequirementFeeLine requirement={bare({ feePaise: 1_000_000, feeCtcBasis: "ANNUAL_CTC", overrideState }, billed)} />);
    // The job's own basis waits too, so the client's percent keeps the client's basis.
    expect(document.body.textContent).toBe(`${CLIENT_FEE_TEXT} · 10% of monthly CTC${note}`);
  });

  it("shows an approved fee alone (T-2508)", () => {
    render(<RequirementFeeLine requirement={bare({ feePaise: 1_000_000, overrideState: "IN_FORCE" }, billed)} />);
    expect(document.body.textContent).toBe("₹10,000");
  });

  it("says a new basis waits, and nothing when only payment days do (T-2508)", () => {
    render(<RequirementFeeLine requirement={bare({ feeCtcBasis: "ANNUAL_CTC", overrideState: "PENDING" }, billed)} />);
    expect(document.body.textContent).toContain("New fee basis waiting for approval");
    cleanup();
    render(<RequirementFeeLine requirement={bare({ paymentTermsDays: 60, overrideState: "PENDING" }, billed)} />);
    expect(document.body.textContent).toBe(`${CLIENT_FEE_TEXT} · 10% of monthly CTC`);
  });

  it("with no fee of its own it says the client's fee", () => {
    render(<RequirementFeeLine requirement={bare()} />);
    expect(document.body.textContent).toContain(CLIENT_FEE_TEXT);
  });
});

describe("RequirementFacts position counts (T-2466, D-22466)", () => {
  const counts = { aligned: 7, selected: 2, rejected: 1, joined: 1 };
  it.each([
    ["TL", true],
    ["RECRUITER", true],
    ["BOSS", false],
    ["MANAGER", false],
  ] as const)("a %s's counts are under Your candidates: %s (T-2508)", (role, own) => {
    show(bare({ counts }), role);
    expect(screen.queryByRole("region", { name: "Your candidates" }) !== null).toBe(own);
    expect(within(screen.getByRole("region", { name: own ? "Your candidates" : "Role" })).getByText("Aligned")).toBeTruthy();
  });

  it("shows no counts of an archived job, which are always zero (T-2508)", () => {
    show(bare({ counts: { aligned: 0, selected: 0, rejected: 0, joined: 0 }, archivedAt: "2026-12-02T10:00:00Z" }));
    expect(screen.queryByText("Aligned")).toBeNull();
  });


  it.each(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const)("shows the four counts to %s", (role) => {
    show(bare({ counts }), role);
    expect(valueOf("Aligned")).toBe("7");
    expect(valueOf("Selected")).toBe("2");
    expect(valueOf("Rejected")).toBe("1");
    expect(valueOf("Joined")).toBe("1");
  });

  it("shows zero counts as facts", () => {
    show(bare({ counts: { aligned: 0, selected: 0, rejected: 0, joined: 0 } }));
    expect(valueOf("Aligned")).toBe("0");
    expect(valueOf("Joined")).toBe("0");
  });

  it("links each count to that bucket of the requirement's candidates (T-2493)", () => {
    show(bare({ counts: { aligned: 7, selected: 2, rejected: 1, joined: 3 } }));
    const hrefs = ["Aligned", "Selected", "Rejected", "Joined"].map((label) => {
      const dd = screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
      return within(dd).getByRole("link").getAttribute("href");
    });
    expect(hrefs).toEqual([
      "/requirements/r1?outcome=aligned",
      "/requirements/r1?outcome=selected",
      "/requirements/r1?outcome=rejected",
      "/requirements/r1?outcome=joined",
    ]);
  });

  it("keeps a zero count as plain text (T-2493)", () => {
    show(bare({ counts: { aligned: 5, selected: 0, rejected: 0, joined: 0 } }));
    for (const label of ["Selected", "Rejected", "Joined"]) {
      const dd = screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
      expect(within(dd).queryByRole("link")).toBeNull();
      expect(dd.textContent).toBe("0");
    }
    const aligned = screen.getByText("Aligned", { selector: "dt" }).nextElementSibling as HTMLElement;
    expect(within(aligned).getByRole("link").textContent).toBe("5");
  });

  it("leaves the counts out when the API sent none", () => {
    show(bare());
    for (const label of ["Aligned", "Selected", "Rejected", "Joined"]) {
      expect(screen.queryByText(label, { selector: "dt" })).toBeNull();
    }
  });
});

describe("RequirementFacts payment terms (T-2466, T-2477, T-2508)", () => {
  const terms = (over: object = {}) => bare({ paymentTerms: { days: 45, source: "JOB", heldDays: null, heldBy: null, ...over } });

  it.each(ALL_ROLES)("shows %s the days billing uses, the agency default too", (role) => {
    show(terms(), role);
    expect(valueOf("Payment terms")).toBe("45 days");
    cleanup();
    show(terms({ days: 15, source: "DEFAULT" }), role);
    expect(valueOf("Payment terms")).toBe("15 days (default)");
  });

  it("names the job's own days beside the client's while they wait", () => {
    show(terms({ days: 30, source: "CLIENT", heldDays: 60, heldBy: "PENDING" }));
    expect(valueOf("Payment terms")).toBe("30 days (client's)60 days waiting for approval");
  });

  it.each(["TL", "RECRUITER"] as const)("%s sees the terms but no Fee row", (role) => {
    show({ ...terms(), replacementDays: 30, feePaise: 5_000_000 }, role);
    expect(valueOf("Payment terms")).toBe("45 days");
    expect(valueOf("Replacement")).toBe("30 days");
    expect(screen.queryByText("Fee", { selector: "dt" })).toBeNull();
  });

  it.each(["BOSS", "MANAGER", "ACCOUNTS"] as const)("%s sees the terms and the Fee row", (role) => {
    show({ ...terms(), replacementDays: 30 }, role);
    expect(valueOf("Payment terms")).toBe("45 days");
    expect(screen.getByText("Fee", { selector: "dt" })).toBeTruthy();
  });
});
