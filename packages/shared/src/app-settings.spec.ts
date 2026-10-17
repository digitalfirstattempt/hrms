import { describe, expect, it } from "vitest";
import {
  APP_SETTINGS,
  APP_SETTING_KEY_PATTERN,
  canManageAppSettings,
  isAppSettingKey,
  settingValueError,
  type SettingDefinition,
} from "./app-settings.js";
import { ROLES } from "./roles.js";

const BOOL: SettingDefinition = { type: "boolean", default: false, label: "Flag", description: "A flag." };
const INT: SettingDefinition = { type: "integer", default: 5, min: 0, max: 10, label: "Count", description: "A count." };
const CHOICE: SettingDefinition = {
  type: "choice",
  default: "a",
  options: [
    { value: "a", label: "Option A" },
    { value: "b", label: "Option B" },
  ],
  label: "Pick",
  description: "A choice.",
};

describe("settingValueError", () => {
  it("accepts only a real boolean", () => {
    expect(settingValueError(BOOL, true)).toBeNull();
    expect(settingValueError(BOOL, false)).toBeNull();
    for (const bad of ["true", 1, null, undefined, {}]) {
      expect(settingValueError(BOOL, bad)).toBe("Choose on or off.");
    }
  });

  it("accepts a whole number inside the range, ends included", () => {
    expect(settingValueError(INT, 0)).toBeNull();
    expect(settingValueError(INT, 10)).toBeNull();
    for (const bad of [-1, 11, 2.5, "5", NaN, Infinity, null]) {
      expect(settingValueError(INT, bad)).toBe("Enter a whole number from 0 to 10.");
    }
  });

  it("accepts only one of the options' values", () => {
    expect(settingValueError(CHOICE, "b")).toBeNull();
    for (const bad of ["c", "Option A", 1, null]) {
      expect(settingValueError(CHOICE, bad)).toBe("Choose one of: Option A, Option B.");
    }
  });
});

describe("APP_SETTINGS", () => {
  it("has well-formed keys whose defaults pass their own definition", () => {
    for (const [key, def] of Object.entries<SettingDefinition>(APP_SETTINGS)) {
      expect(key, key).toMatch(APP_SETTING_KEY_PATTERN);
      expect(settingValueError(def, def.default), key).toBeNull();
      expect(def.label.trim(), key).not.toBe("");
      expect(def.description.trim(), key).not.toBe("");
    }
  });

  it("does not treat prototype names as keys", () => {
    for (const key of ["constructor", "__proto__", "toString", "missing.key"]) {
      expect(isAppSettingKey(key)).toBe(false);
    }
  });
});

describe("canManageAppSettings", () => {
  it("is the Owner only", () => {
    expect(ROLES.filter(canManageAppSettings)).toEqual(["BOSS"]);
  });
});
