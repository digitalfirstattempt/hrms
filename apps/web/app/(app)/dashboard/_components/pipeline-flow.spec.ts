import { canAccess, findNavItem, ROLES, STAGES, type Role, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { STAGE_PAGE_SLUG, stageHref } from "./pipeline-flow";

const OWNER_HREF: Record<Stage, string> = {
  INTERESTED: "/candidates?stage=INTERESTED",
  CV_SUBMITTED: "/candidates?stage=CV_SUBMITTED",
  SCREENING: "/candidates?stage=SCREENING",
  INTERVIEW_SCHEDULED: "/candidates?stage=INTERVIEW_SCHEDULED",
  INTERVIEW_COMPLETED: "/candidates?stage=INTERVIEW_COMPLETED",
  SELECTED: "/candidates/selected",
  JOINED: "/candidates?stage=JOINED",
  DROPPED: "/candidates?stage=DROPPED",
};

describe("STAGE_PAGE_SLUG", () => {
  it("has exactly one page for every stage in STAGES", () => {
    expect(Object.keys(STAGE_PAGE_SLUG).sort()).toEqual([...STAGES].sort());
  });

  it.each(STAGES)("points %s at a page that is in the nav", (stage) => {
    expect(findNavItem(STAGE_PAGE_SLUG[stage])?.slug).toBe(STAGE_PAGE_SLUG[stage]);
  });

  it("never opens a page that does not list the rows the step counts (T-2395)", () => {
    // Lineups opens on upcoming rounds only and Joinings lists joining records, not the submissions at Joined.
    for (const stage of STAGES) {
      expect(STAGE_PAGE_SLUG[stage]).not.toBe("interviews");
      expect(STAGE_PAGE_SLUG[stage]).not.toBe("joinings");
    }
  });
});

describe("stageHref", () => {
  it.each(STAGES)("links %s to its page for the Owner", (stage) => {
    expect(stageHref(stage, "BOSS")).toBe(OWNER_HREF[stage]);
  });

  it("opens the interview stages and Joined on Candidates with that stage", () => {
    expect(stageHref("INTERVIEW_SCHEDULED", "TL")).toBe("/candidates?stage=INTERVIEW_SCHEDULED");
    expect(stageHref("INTERVIEW_COMPLETED", "TL")).toBe("/candidates?stage=INTERVIEW_COMPLETED");
    expect(stageHref("JOINED", "TL")).toBe("/candidates?stage=JOINED");
  });

  it("puts the stage in the URL for every step but Selected, whose page is one stage already", () => {
    for (const stage of STAGES) {
      expect(stageHref(stage, "BOSS")?.endsWith(`?stage=${stage}`)).toBe(stage !== "SELECTED");
    }
  });

  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"] satisfies Role[])("gives %s a link for every stage", (role) => {
    for (const stage of STAGES) expect(stageHref(stage, role)).toBe(OWNER_HREF[stage]);
  });

  it("gives Accounts no link: it cannot open the recruiting pages", () => {
    for (const stage of STAGES) expect(stageHref(stage, "ACCOUNTS")).toBeNull();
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
