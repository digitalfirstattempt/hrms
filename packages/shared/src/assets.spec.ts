import { describe, expect, it } from "vitest";
import { ASSET_ROLES, ASSET_TYPES, ASSET_TYPE_LABEL, canManageAssets, canReadEmployeeAssets } from "./assets.js";
import { ROLES } from "./roles.js";

describe("asset access (D-102)", () => {
  it("lets only the Owner and Managers manage assets", () => {
    expect(ROLES.filter(canManageAssets)).toEqual(["BOSS", "MANAGER"]);
    expect([...ASSET_ROLES]).toEqual(["BOSS", "MANAGER"]);
  });

  it("lets everyone read their own assets and only the managing roles read another's", () => {
    for (const role of ROLES) {
      expect(canReadEmployeeAssets({ id: "a", role }, "a")).toBe(true);
      expect(canReadEmployeeAssets({ id: "a", role }, "b")).toBe(canManageAssets(role));
    }
  });

  it("labels every type", () => {
    for (const type of ASSET_TYPES) expect(ASSET_TYPE_LABEL[type]).not.toBe("");
  });
});
