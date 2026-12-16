import { describe, expect, it } from "vitest";
import { VENDOR_PORTAL_LINKS, vendorPortalLinkFor, vendorPortalLinks, vendorSubmissionHref, vendorSubmitHref } from "./vendor-portal-links";

const hrefs = (links: { href: string }[]) => links.map((link) => link.href);

describe("VENDOR_PORTAL_LINKS (T-2372)", () => {
  it("lists the portal pages in sidebar order", () => {
    expect(hrefs([...VENDOR_PORTAL_LINKS])).toEqual([
      "/vendor",
      "/vendor/jobs",
      "/vendor/submit",
      "/vendor/submissions",
      "/vendor/lineups",
      "/vendor/payouts",
      "/vendor/notices",
      "/vendor/support",
      "/vendor/documents",
      "/vendor/profile",
    ]);
  });

  it("has one entry per href and a title and icon on each", () => {
    expect(new Set(hrefs([...VENDOR_PORTAL_LINKS])).size).toBe(VENDOR_PORTAL_LINKS.length);
    for (const link of VENDOR_PORTAL_LINKS) {
      expect(link.title).not.toBe("");
      expect(link.icon).toBeTruthy();
    }
  });
});

describe("vendorPortalLinks", () => {
  it("gives the main login every page", () => {
    expect(vendorPortalLinks(true)).toEqual([...VENDOR_PORTAL_LINKS]);
  });

  it("gives a recruiter seat only the dashboard, jobs, submit, its submissions and its lineups", () => {
    expect(hrefs(vendorPortalLinks(false))).toEqual(["/vendor", "/vendor/jobs", "/vendor/submit", "/vendor/submissions", "/vendor/lineups"]);
  });

  it("never gives a seat a main-login page", () => {
    expect(vendorPortalLinks(false).some((link) => link.mainOnly)).toBe(false);
  });
});

describe("vendorPortalLinkFor", () => {
  it("names the dashboard only on /vendor itself", () => {
    expect(vendorPortalLinkFor("/vendor")?.title).toBe("Dashboard");
    expect(vendorPortalLinkFor("/vendor/unknown")).toBeUndefined();
  });

  it("names My documents (T-2461), a main-login page", () => {
    const link = vendorPortalLinkFor("/vendor/documents");
    expect(link?.title).toBe("My documents");
    expect(link?.mainOnly).toBe(true);
    expect(hrefs(vendorPortalLinks(false))).not.toContain("/vendor/documents");
  });

  it("names a page on itself and below it", () => {
    expect(vendorPortalLinkFor("/vendor/payouts")?.title).toBe("Payouts");
    expect(vendorPortalLinkFor("/vendor/profile/edit")?.title).toBe("Profile");
  });

  it("does not confuse /vendor/submit with /vendor/submissions", () => {
    expect(vendorPortalLinkFor("/vendor/submit")?.title).toBe("Submit candidate");
    expect(vendorPortalLinkFor("/vendor/submissions")?.title).toBe("My submissions");
    expect(vendorPortalLinkFor("/vendor/submitted")).toBeUndefined();
  });

  it("names nothing outside the portal", () => {
    expect(vendorPortalLinkFor("/vendor/login")).toBeUndefined();
    expect(vendorPortalLinkFor("/dashboard")).toBeUndefined();
    expect(vendorPortalLinkFor("")).toBeUndefined();
  });
});

describe("vendorSubmitHref", () => {
  it("opens the form with the job chosen", () => {
    expect(vendorSubmitHref("r1")).toBe("/vendor/submit?job=r1");
  });

  it("encodes the id", () => {
    expect(vendorSubmitHref("a b&c")).toBe("/vendor/submit?job=a%20b%26c");
  });

  it("opens the plain form without a job", () => {
    expect(vendorSubmitHref()).toBe("/vendor/submit");
    expect(vendorSubmitHref(null)).toBe("/vendor/submit");
    expect(vendorSubmitHref("")).toBe("/vendor/submit");
  });
});

describe("vendorSubmissionHref (T-2375)", () => {
  it("opens My submissions with that candidate's timeline", () => {
    expect(vendorSubmissionHref("c1")).toBe("/vendor/submissions?open=c1");
  });

  it("encodes the id", () => {
    expect(vendorSubmissionHref("a b&c")).toBe("/vendor/submissions?open=a%20b%26c");
  });

  it("opens the plain list without an id", () => {
    expect(vendorSubmissionHref()).toBe("/vendor/submissions");
    expect(vendorSubmissionHref(null)).toBe("/vendor/submissions");
    expect(vendorSubmissionHref("")).toBe("/vendor/submissions");
  });
});
