import { ROLES, canAccess, findNavItem } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { CANDIDATE_VIEWS, candidateViewsFor } from "./views";

const keys = (role: Parameters<typeof candidateViewsFor>[0]) => candidateViewsFor(role).map((v) => v.key);

describe("CANDIDATE_VIEWS", () => {
  it("follows the Owner's order: candidates, applications, partner applications, interview tracking, line-up, selected, joining", () => {
    expect(CANDIDATE_VIEWS.map((v) => v.key)).toEqual([
      "list",
      "board",
      "requests",
      "applications",
      "partner-applications",
      "interviews",
      "lineup",
      "selected",
      "joinings",
      "not-interested",
      "re-engage",
    ]);
  });

  it("has unique keys and links", () => {
    expect(new Set(CANDIDATE_VIEWS.map((v) => v.key)).size).toBe(CANDIDATE_VIEWS.length);
    expect(new Set(CANDIDATE_VIEWS.map((v) => v.href)).size).toBe(CANDIDATE_VIEWS.length);
  });

  it("links Interview tracking and the Line-up sheet to Interviews, and Joining & onboarding to Joinings", () => {
    const byKey = Object.fromEntries(CANDIDATE_VIEWS.map((v) => [v.key, v]));
    expect(byKey.interviews).toMatchObject({ href: "/interviews", module: "interviews", label: "Interview tracking" });
    expect(byKey.lineup).toMatchObject({ href: "/interviews?when=LINEUP", module: "interviews", label: "Line-up sheet" });
    expect(byKey.joinings).toMatchObject({ href: "/joinings", module: "joinings", label: "Joining & onboarding" });
    expect(byKey.selected).toMatchObject({ href: "/candidates/selected", module: "candidates", label: "Selected" });
    expect(byKey["not-interested"]).toMatchObject({ href: "/candidates/not-interested", module: "candidates", label: "Not interested" });
  });

  it("names only modules that exist in the nav", () => {
    for (const view of CANDIDATE_VIEWS) expect(findNavItem(view.module)).toBeDefined();
  });

  it("puts every candidates tab under /candidates and every other tab under its own module", () => {
    for (const view of CANDIDATE_VIEWS) expect(view.href.startsWith(`/${view.module}`)).toBe(true);
  });
});

describe("candidateViewsFor", () => {
  it("gives the Owner, a Manager and a Team Lead every tab", () => {
    for (const role of ["BOSS", "MANAGER", "TL"] as const) expect(keys(role)).toEqual(CANDIDATE_VIEWS.map((v) => v.key));
  });

  it("hides Joining & onboarding from a Recruiter, who cannot open Joinings, and keeps the rest", () => {
    expect(keys("RECRUITER")).toEqual(["list", "board", "requests", "applications", "partner-applications", "interviews", "lineup", "selected", "not-interested", "re-engage"]);
  });

  it("gives Accounts only Joining & onboarding: it cannot open Candidates or Interviews", () => {
    expect(keys("ACCOUNTS")).toEqual(["joinings"]);
  });

  it("agrees with canAccess for every role and tab", () => {
    for (const role of ROLES) {
      const shown = new Set(keys(role));
      for (const view of CANDIDATE_VIEWS) {
        const item = findNavItem(view.module, role);
        expect(shown.has(view.key)).toBe(item !== undefined && canAccess(role, item));
      }
    }
  });

  it("keeps the tab order for a role that loses some", () => {
    const order = CANDIDATE_VIEWS.map((v) => v.key);
    const recruiter = keys("RECRUITER");
    expect(recruiter).toEqual(order.filter((k) => recruiter.includes(k)));
  });
});
