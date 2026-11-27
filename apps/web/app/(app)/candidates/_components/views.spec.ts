import { ROLES, canAccess, findNavItem } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { CANDIDATE_VIEWS, candidateViewsFor } from "./views";

const keys = (role: Parameters<typeof candidateViewsFor>[0]) => candidateViewsFor(role).map((v) => v.key);

describe("CANDIDATE_VIEWS", () => {
  it("holds only the views of the same candidate records, in the Owner's order (T-2370a)", () => {
    expect(CANDIDATE_VIEWS.map((v) => v.key)).toEqual(["list", "board", "requests", "not-interested", "re-engage"]);
  });

  it("leaves out the screens that are sidebar entries now (T-2370, D-22370)", () => {
    const hrefs = CANDIDATE_VIEWS.map((v) => v.href);
    for (const gone of ["/candidates/applications", "/candidates/partner-applications", "/interviews", "/interviews?when=LINEUP", "/candidates/selected", "/joinings"]) {
      expect(hrefs).not.toContain(gone);
    }
  });

  it("has unique keys and links", () => {
    expect(new Set(CANDIDATE_VIEWS.map((v) => v.key)).size).toBe(CANDIDATE_VIEWS.length);
    expect(new Set(CANDIDATE_VIEWS.map((v) => v.href)).size).toBe(CANDIDATE_VIEWS.length);
  });

  it("keeps every view under /candidates with its label", () => {
    expect(CANDIDATE_VIEWS.map((v) => [v.href, v.label])).toEqual([
      ["/candidates", "List"],
      ["/candidates/pipeline", "Board"],
      ["/candidates/requests", "Requests"],
      ["/candidates/not-interested", "Not interested"],
      ["/candidates/re-engage", "Re‑engage"],
    ]);
  });
});

describe("candidateViewsFor", () => {
  it("gives the Owner, a Manager, a Team Lead and a Recruiter every view", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) expect(keys(role)).toEqual(CANDIDATE_VIEWS.map((v) => v.key));
  });

  it("gives Accounts nothing: it cannot open Candidates", () => {
    expect(keys("ACCOUNTS")).toEqual([]);
  });

  it("agrees with canAccess on Candidates for every role", () => {
    for (const role of ROLES) {
      const item = findNavItem("candidates", role);
      expect(keys(role).length).toBe(item !== undefined && canAccess(role, item) ? CANDIDATE_VIEWS.length : 0);
    }
  });

  it("returns a copy, so a caller cannot change the list", () => {
    const views = candidateViewsFor("BOSS");
    views.pop();
    expect(CANDIDATE_VIEWS).toHaveLength(5);
  });
});
