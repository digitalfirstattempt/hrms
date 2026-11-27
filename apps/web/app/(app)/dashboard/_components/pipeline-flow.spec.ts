import { canAccess, findNavItem, ROLES, STAGES, type Role, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { STAGE_PAGE_SLUG, stageHref } from "./pipeline-flow";

const OWNER_HREF: Record<Stage, string> = {
  INTERESTED: "/candidates?stage=INTERESTED",
  CV_SUBMITTED: "/candidates?stage=CV_SUBMITTED",
  SCREENING: "/candidates?stage=SCREENING",
  INTERVIEW_SCHEDULED: "/interviews",
  INTERVIEW_COMPLETED: "/interviews",
  SELECTED: "/candidates/selected",
  JOINED: "/joinings",
  DROPPED: "/candidates?stage=DROPPED",
};

describe("STAGE_PAGE_SLUG", () => {
  it("has exactly one page for every stage in STAGES", () => {
    expect(Object.keys(STAGE_PAGE_SLUG).sort()).toEqual([...STAGES].sort());
  });

  it.each(STAGES)("points %s at a page that is in the nav", (stage) => {
    expect(findNavItem(STAGE_PAGE_SLUG[stage])?.slug).toBe(STAGE_PAGE_SLUG[stage]);
  });
});

describe("stageHref", () => {
  it.each(STAGES)("links %s to its page for the Owner", (stage) => {
    expect(stageHref(stage, "BOSS")).toBe(OWNER_HREF[stage]);
  });

  it("puts the stage in the URL only for the Candidates list", () => {
    for (const stage of STAGES) {
      const href = stageHref(stage, "BOSS");
      expect(href?.includes("?stage=")).toBe(STAGE_PAGE_SLUG[stage] === "candidates");
    }
  });

  it.each(["BOSS", "MANAGER", "TL"] satisfies Role[])("gives %s a link for every stage", (role) => {
    for (const stage of STAGES) expect(stageHref(stage, role)).toBe(OWNER_HREF[stage]);
  });

  it("gives a Recruiter every link but Joinings, which the role cannot open", () => {
    for (const stage of STAGES) {
      expect(stageHref(stage, "RECRUITER")).toBe(STAGE_PAGE_SLUG[stage] === "joinings" ? null : OWNER_HREF[stage]);
    }
  });

  it("gives Accounts no link to the recruiting pages, only to the ones it may open", () => {
    for (const stage of ["INTERESTED", "CV_SUBMITTED", "SCREENING", "INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED", "SELECTED", "DROPPED"] satisfies Stage[]) {
      expect(stageHref(stage, "ACCOUNTS")).toBeNull();
    }
    expect(stageHref("JOINED", "ACCOUNTS")).toBe("/joinings");
  });

  it("follows canAccess for every role and stage", () => {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const item = findNavItem(STAGE_PAGE_SLUG[stage]);
        expect(item).toBeDefined();
        expect(stageHref(stage, role) !== null).toBe(canAccess(role, item!));
      }
    }
  });
});
