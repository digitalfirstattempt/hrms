import { ROLES, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { prospectsEmptyHint, prospectsSubtitle } from "./prospects";

describe("prospectsSubtitle (T-2408)", () => {
  it.each<[Role, string]>([
    ["ACCOUNTS", "Accounts see only their own."],
    ["RECRUITER", "Recruiters see only their own."],
    ["TL", "Team Leads see only their own."],
  ])("%s reads a correct plural", (role, tail) => {
    const text = prospectsSubtitle(role, false);
    expect(text).toBe(`Client inquiries routed to you and the prospects they started. ${tail}`);
    expect(text).not.toMatch(/ss see/);
  });

  it("never doubles the plural for any role", () => {
    for (const role of ROLES) expect(prospectsSubtitle(role, false)).not.toMatch(/ss see|Accountss/);
  });

  it("the Owner and Managers get the whole picture, not 'only their own'", () => {
    for (const role of ["BOSS", "MANAGER"] as const) {
      const text = prospectsSubtitle(role, true);
      expect(text).toContain("who each source or client goes to");
      expect(text).not.toContain("only their own");
    }
  });
});

describe("prospectsEmptyHint (T-2408)", () => {
  it("tells a manager to add a prospect or log an inquiry", () => {
    expect(prospectsEmptyHint(true, false)).toBe("Add a prospect, or log an inquiry to start one.");
  });

  it("never tells a TL, Recruiter or Accounts to add a prospect", () => {
    const hint = prospectsEmptyHint(false, false);
    expect(hint).not.toMatch(/add a prospect|log an inquiry/i);
    expect(hint).toBe("Inquiries routed to you and the prospects they start show here.");
  });

  it("a filtered list asks for other filters, for every role", () => {
    expect(prospectsEmptyHint(true, true)).toBe("Try another stage, source or search.");
    expect(prospectsEmptyHint(false, true)).toBe("Try another stage, source or search.");
  });
});

describe("Added column day (T-2408)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T19:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("an evening UTC instant is already the next day in India", () => {
    const createdAt = "2026-11-27T18:50:00.000Z";
    expect(createdAt.slice(0, 10)).toBe("2026-11-27");
    expect(kolkataDay(createdAt)).toBe("2026-11-28");
    expect(formatBusinessDate(kolkataDay(createdAt))).toBe("28 Nov 2026");
  });

  it("just before India midnight stays on the same day", () => {
    expect(kolkataDay("2026-11-27T18:29:00.000Z")).toBe("2026-11-27");
  });
});
