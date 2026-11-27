import { describe, expect, it } from "vitest";
import { duplicateWarning } from "./duplicate-warning";
import type { DuplicateCheck } from "./queries";

type Match = DuplicateCheck["matches"][number];

const match = (over: Partial<Match>) => ({ id: "c1", code: 7, name: "Deepa", phone: "9876543210", email: "deepa@example.com", archivedAt: null, ...over }) as Match;
const check = (over: Partial<DuplicateCheck>) => ({ phoneTaken: false, emailTaken: false, matches: [], ...over }) as DuplicateCheck;

describe("duplicateWarning", () => {
  it("says nothing when the value is not taken", () => {
    expect(duplicateWarning(check({}), "phone", "9876543210", undefined)).toBeNull();
    expect(duplicateWarning(check({ emailTaken: true }), "phone", "9876543210", undefined)).toBeNull();
    expect(duplicateWarning(check({ phoneTaken: true }), "email", "deepa@example.com", undefined)).toBeNull();
  });

  it("names the candidate the caller can see, matching the phone by its last ten digits", () => {
    const taken = check({ phoneTaken: true, matches: [match({})] });
    expect(duplicateWarning(taken, "phone", "+91 98765 43210", undefined)).toMatch(/^Deepa \(CAND-0*7\) already has this phone number\.$/);
  });

  it("matches the email without case or outer spaces and says when the candidate is archived", () => {
    const taken = check({ emailTaken: true, matches: [match({ archivedAt: "2026-11-01T10:00:00.000Z" })] });
    expect(duplicateWarning(taken, "email", "  Deepa@Example.com ", undefined)).toMatch(/already has this email and is archived\.$/);
  });

  it("never warns a candidate about themselves when editing", () => {
    const taken = check({ phoneTaken: true, matches: [match({})] });
    expect(duplicateWarning(taken, "phone", "9876543210", "c1")).toBeNull();
    expect(duplicateWarning(taken, "phone", "9876543210", "c2")).not.toBeNull();
  });

  it("only says another recruiter has it when the match is out of the caller's sight", () => {
    expect(duplicateWarning(check({ phoneTaken: true }), "phone", "9876543210", undefined)).toBe("Another recruiter already has a candidate with this phone number.");
    expect(duplicateWarning(check({ emailTaken: true, matches: [match({ email: "other@example.com" })] }), "email", "deepa@example.com", undefined)).toBe("Another recruiter already has a candidate with this email.");
  });
});
