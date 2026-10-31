import { describe, expect, it } from "vitest";
import { CANDIDATE_NOTE_ROLES, canNoteCandidate } from "./candidate-notes.js";
import { ROLES } from "./roles.js";

describe("candidate note roles", () => {
  it("lets only Team Leads and Recruiters add and read notes", () => {
    expect([...CANDIDATE_NOTE_ROLES]).toEqual(["TL", "RECRUITER"]);
    expect(ROLES.filter(canNoteCandidate)).toEqual(["TL", "RECRUITER"]);
  });
});
