import { describe, expect, it, vi } from "vitest";
import { statusChoices } from "./joining-status";

// The section's imports reach the API client, which needs NEXT_PUBLIC_API_URL; the helper under test makes no call.
vi.mock("@/lib/api/client", () => ({ api: {} }));

const who = (decidesOutcome: boolean, confirmsJoined: boolean, decidesStage = false) => ({ decidesOutcome, confirmsJoined, decidesStage });

describe("statusChoices (T-2240, T-2363)", () => {
  it("offers Joined and Not joined from Pending to the onboarding owner and the Owner", () => {
    expect(statusChoices("SCHEDULED", who(true, true))).toEqual(["JOINED", "NOT_JOINED"]);
    expect(statusChoices("NOT_JOINED", who(true, true))).toEqual(["JOINED"]);
  });

  it("offers only Not joined to the client's Manager who is not the onboarding owner", () => {
    expect(statusChoices("SCHEDULED", who(true, false))).toEqual(["NOT_JOINED"]);
    // Not joined back to Joined is a Joined confirmation: nothing left to offer.
    expect(statusChoices("NOT_JOINED", who(true, false))).toEqual([]);
  });

  it("offers nothing from Pending or Not joined to anyone who decides neither", () => {
    expect(statusChoices("SCHEDULED", who(false, false))).toEqual([]);
    expect(statusChoices("NOT_JOINED", who(false, false))).toEqual([]);
  });

  it("leaves Active to every joining writer, and a drop after joining to the client's Manager and the Owner (T-2516)", () => {
    expect(statusChoices("JOINED", who(true, false, true))).toEqual(["ACTIVE", "DROPPED"]);
    expect(statusChoices("ACTIVE", who(true, false, true))).toEqual(["JOINED", "DROPPED"]);
    // The onboarding owner included: they decide the joining, not a drop after it.
    expect(statusChoices("JOINED", who(true, true))).toEqual(["ACTIVE"]);
    expect(statusChoices("ACTIVE", who(false, false))).toEqual(["JOINED"]);
  });

  it("offers Joined from Dropped only to the people who decide the joining (T-2541)", () => {
    // The client's Manager who does not own the onboarding, and the onboarding owner.
    expect(statusChoices("DROPPED", who(true, false, true))).toEqual(["JOINED"]);
    expect(statusChoices("DROPPED", who(true, true))).toEqual(["JOINED"]);
    expect(statusChoices("DROPPED", who(false, false))).toEqual([]);
  });
});
