import { describe, expect, it } from "vitest";
import { applyLinkPath, canManageJobApplications, cleanApplicationSource } from "./job-applications.js";

describe("cleanApplicationSource", () => {
  it("keeps a tidy tag in lower case", () => {
    expect(cleanApplicationSource(" LinkedIn ")).toBe("linkedin");
    expect(cleanApplicationSource("naukri.com_jan-26")).toBe("naukri.com_jan-26");
  });
  it("falls back to direct for nothing, odd characters or a long tag", () => {
    expect(cleanApplicationSource(undefined)).toBe("direct");
    expect(cleanApplicationSource("")).toBe("direct");
    expect(cleanApplicationSource("a b")).toBe("direct");
    expect(cleanApplicationSource("<script>")).toBe("direct");
    expect(cleanApplicationSource("x".repeat(41))).toBe("direct");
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
