import { describe, expect, it } from "vitest";
import { CANDIDATE_IMPORT_FIELDS, CANDIDATE_IMPORT_MAX_BYTES, CANDIDATE_IMPORT_MAX_MB, importHeaderKey, suggestImportMapping } from "./candidate-import.js";

describe("candidate import", () => {
  it("states the size in whole megabytes", () => {
    expect(CANDIDATE_IMPORT_MAX_MB * 1024 * 1024).toBe(CANDIDATE_IMPORT_MAX_BYTES);
  });

  it("makes every alias already in its normal form, and no alias is shared by two fields", () => {
    const seen = new Set<string>();
    for (const field of CANDIDATE_IMPORT_FIELDS) {
      for (const alias of field.aliases) {
        expect(importHeaderKey(alias)).toBe(alias);
        expect(seen.has(alias)).toBe(false);
        seen.add(alias);
      }
    }
  });

  it("suggests a mapping from header spellings and uses each header once", () => {
    expect(suggestImportMapping(["Full Name", "Mobile No.", "E-mail", "City", "Remarks", "Whatever"])).toEqual({
      name: "Full Name",
      phone: "Mobile No.",
      email: "E-mail",
      currentLocation: "City",
      notes: "Remarks",
    });
    expect(suggestImportMapping(["Location", "Current Location"])).toEqual({ currentLocation: "Location" });
  });
});
