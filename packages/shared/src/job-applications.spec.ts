import { describe, expect, it } from "vitest";
import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_FILTERS,
  APPLICATION_CALL_STATUS_LABEL,
  JOB_APPLICATION_CALL_NOTE_MAX,
  JOB_APPLICATION_REMARK_MAX,
  applicationSourceLabel,
  applyLinkPath,
  canManageJobApplications,
  cleanApplicationSource,
  isApplicationCallStatus,
} from "./job-applications.js";
import { CONTACT_OUTCOMES } from "./reengagement.js";

describe("cleanApplicationSource", () => {
  it("keeps a tidy tag in lower case", () => {
    expect(cleanApplicationSource(" LinkedIn ")).toBe("linkedin");
    expect(cleanApplicationSource("naukri.com_jan-26")).toBe("naukri.com_jan-26");
  });
  it("falls back to direct only for nothing usable", () => {
    expect(cleanApplicationSource(undefined)).toBe("direct");
    expect(cleanApplicationSource("")).toBe("direct");
    expect(cleanApplicationSource("<>!")).toBe("direct");
  });
  it("keeps an odd tag as a clean slug instead of losing it", () => {
    expect(cleanApplicationSource("a b")).toBe("a-b");
    expect(cleanApplicationSource("not valid!")).toBe("not-valid");
    expect(cleanApplicationSource("<script>")).toBe("script");
    expect(cleanApplicationSource("x".repeat(50))).toBe("x".repeat(40));
  });
  it("maps the expected five and their short spellings", () => {
    expect(cleanApplicationSource("Website")).toBe("website");
    expect(cleanApplicationSource("WhatsApp")).toBe("whatsapp");
    expect(cleanApplicationSource("wa")).toBe("whatsapp");
    expect(cleanApplicationSource("FB")).toBe("facebook");
    expect(cleanApplicationSource("ig")).toBe("instagram");
    expect(cleanApplicationSource("Shared Link")).toBe("shared-link");
    expect(cleanApplicationSource("shared_link")).toBe("shared-link");
  });
});

describe("applicationSourceLabel", () => {
  it("names the expected five and passes other tags through", () => {
    expect(applicationSourceLabel("shared-link")).toBe("Shared Link");
    expect(applicationSourceLabel("whatsapp")).toBe("WhatsApp");
    expect(applicationSourceLabel("linkedin")).toBe("linkedin");
    expect(applicationSourceLabel("direct")).toBe("direct");
  });
});

describe("applyLinkPath", () => {
  it("builds the public path, with an optional source", () => {
    expect(applyLinkPath("abc")).toBe("/apply/abc");
    expect(applyLinkPath("abc", "linked in")).toBe("/apply/abc?source=linked%20in");
  });
});

describe("canManageJobApplications", () => {
  it("is for the Owner and Managers only", () => {
    expect(canManageJobApplications("BOSS")).toBe(true);
    expect(canManageJobApplications("MANAGER")).toBe(true);
    expect(canManageJobApplications("TL")).toBe(false);
    expect(canManageJobApplications("RECRUITER")).toBe(false);
    expect(canManageJobApplications("ACCOUNTS")).toBe(false);
  });
});

describe("application call status (T-2472)", () => {
  it("is the four Book1 statuses, all contact outcomes", () => {
    expect(APPLICATION_CALL_STATUSES).toEqual(["NOT_CONNECTED", "CONTACTED", "INTERESTED", "NOT_INTERESTED"]);
    for (const s of APPLICATION_CALL_STATUSES) expect(CONTACT_OUTCOMES).toContain(s);
  });
  it("labels CONTACTED as Connected, like the contact log", () => {
    expect(APPLICATION_CALL_STATUS_LABEL).toEqual({
      NOT_CONNECTED: "Not connected",
      CONTACTED: "Connected",
      INTERESTED: "Interested",
      NOT_INTERESTED: "Not interested",
    });
  });
  it("guards only the four statuses", () => {
    expect(isApplicationCallStatus("INTERESTED")).toBe(true);
    expect(isApplicationCallStatus("CONTACTED")).toBe(true);
    expect(isApplicationCallStatus("CALL_BACK_LATER")).toBe(false);
    expect(isApplicationCallStatus("DO_NOT_CONTACT")).toBe(false);
    expect(isApplicationCallStatus("interested")).toBe(false);
    expect(isApplicationCallStatus("")).toBe(false);
    expect(isApplicationCallStatus(null)).toBe(false);
    expect(isApplicationCallStatus(undefined)).toBe(false);
  });
  it("filters by a status or none", () => {
    expect(APPLICATION_CALL_STATUS_FILTERS).toEqual([...APPLICATION_CALL_STATUSES, "none"]);
  });
  it("caps the note like the remark", () => {
    expect(JOB_APPLICATION_CALL_NOTE_MAX).toBe(JOB_APPLICATION_REMARK_MAX);
  });
});
