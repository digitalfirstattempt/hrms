import { describe, expect, it } from "vitest";
import {
  CANDIDATE_MERGE_ROLES,
  CANDIDATE_MERGE_UNDO_ROLES,
  canMergeCandidates,
  canUndoCandidateMerge,
} from "./candidate-merge.js";
import { ROLES } from "./roles.js";

describe("candidate merge roles", () => {
  it("is the Owner and Managers only", () => {
    expect([...CANDIDATE_MERGE_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect(ROLES.filter(canMergeCandidates)).toEqual(["BOSS", "MANAGER"]);
  });

  it("lets only the Owner undo a merge", () => {
    expect([...CANDIDATE_MERGE_UNDO_ROLES]).toEqual(["BOSS"]);
    expect(ROLES.filter(canUndoCandidateMerge)).toEqual(["BOSS"]);
  });
});
