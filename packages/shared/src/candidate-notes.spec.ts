import { describe, expect, it } from "vitest";
import { CANDIDATE_NOTE_ROLES, CANDIDATE_WHATSAPP_ROLES, canNoteCandidate, canWhatsAppCandidate } from "./candidate-notes.js";
import { ROLES } from "./roles.js";

describe("candidate note roles", () => {
  it("lets everyone who can see a candidate add and read notes, and never Accounts", () => {
    expect([...CANDIDATE_NOTE_ROLES]).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
    expect(ROLES.filter(canNoteCandidate)).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("keeps the WhatsApp action to Team Leads and Recruiters", () => {
    expect([...CANDIDATE_WHATSAPP_ROLES]).toEqual(["TL", "RECRUITER"]);
    expect(ROLES.filter(canWhatsAppCandidate)).toEqual(["TL", "RECRUITER"]);
  });
});
