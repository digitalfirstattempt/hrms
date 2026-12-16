import { describe, expect, it } from "vitest";
import {
  APP_SETTINGS,
  LINEUP_STATUS_SETS,
  APP_SETTING_KEY_PATTERN,
  MANAGER_APP_SETTING_KEYS,
  canChangeAppSetting,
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

describe("attendance.activeHoursTargetMinutes (ORG-060, D-1799)", () => {
  const def = APP_SETTINGS["attendance.activeHoursTargetMinutes"];
  it("defaults to a 7 hour target, and 0 still turns it off", () => {
    expect(def.default).toBe(420);
    expect(settingValueError(def, 0)).toBeNull();
    expect(settingValueError(def, 1441)).not.toBeNull();
  });
});

describe("line-up settings (T-1764, FLOW-032)", () => {
  it("defaults to Scheduled, No show and Completed with history kept (D-22469); every option has a status set", () => {
    const def = APP_SETTINGS["interviews.lineupStatuses"];
    expect(def.default).toBe("openAndCompleted");
    expect(LINEUP_STATUS_SETS[def.default]).toEqual(["SCHEDULED", "NO_SHOW", "COMPLETED"]);
    expect(LINEUP_STATUS_SETS.open).toEqual(["SCHEDULED", "NO_SHOW"]);
    for (const o of def.options) expect(LINEUP_STATUS_SETS[o.value].length).toBeGreaterThan(0);
    expect(settingValueError(def, "everything")).not.toBeNull();
    expect(APP_SETTINGS["interviews.lineupKeepHistory"].default).toBe(true);
  });
});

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

const TEXT: SettingDefinition = {
  type: "text",
  default: "Hello {{name}}",
  maxLength: 40,
  multiline: false,
  placeholders: [{ key: "name", label: "Name" }],
  label: "Greeting",
  description: "A greeting.",
};

describe("settingValueError (text)", () => {
  it("accepts text with a known placeholder, spaces inside the braces included", () => {
    expect(settingValueError(TEXT, "Hi {{name}}")).toBeNull();
    expect(settingValueError(TEXT, "Hi {{ name }}")).toBeNull();
    expect(settingValueError(TEXT, "No placeholder")).toBeNull();
  });

  it("refuses a non-string and blank text", () => {
    for (const bad of [1, null, undefined, true, "", "   "]) {
      expect(settingValueError(TEXT, bad)).toBe("Enter some text.");
    }
  });

  it("refuses text over the cap, the cap itself being fine", () => {
    expect(settingValueError(TEXT, "x".repeat(40))).toBeNull();
    expect(settingValueError(TEXT, "x".repeat(41))).toBe("Use at most 40 characters.");
  });

  it("refuses a line break unless the text is multiline", () => {
    expect(settingValueError(TEXT, "a\nb")).toBe("Use one line.");
    expect(settingValueError({ ...TEXT, multiline: true } as SettingDefinition, "a\nb")).toBeNull();
  });

  it("names every unknown placeholder once and the ones allowed", () => {
    expect(settingValueError(TEXT, "{{boss}} {{boss}} {{name}} {{ctc}}")).toBe(
      "Unknown placeholder {{boss}}, {{ctc}}. Use only {{name}}.",
    );
  });

  it("allows any braces when the definition lists no placeholders", () => {
    const { placeholders: _unused, ...plain } = TEXT as Extract<SettingDefinition, { type: "text" }>;
    expect(settingValueError(plain, "{{anything}}")).toBeNull();
  });
});

describe("settingValueError (text pattern)", () => {
  const PATTERNED = {
    ...TEXT,
    pattern: /^[A-Z]{2}$/,
    patternMessage: "Use two capital letters.",
  } as SettingDefinition;

  it("accepts text that matches and refuses text that does not, with the definition's sentence", () => {
    expect(settingValueError(PATTERNED, "FA")).toBeNull();
    for (const bad of ["fa", "F", "FAX", "F1"]) {
      expect(settingValueError(PATTERNED, bad)).toBe("Use two capital letters.");
    }
  });
});

describe("invoice settings (T-857)", () => {
  it("ships 18% GST and the FA prefix, and refuses a rate or prefix outside the lists", () => {
    expect(APP_SETTINGS["invoices.gstRatePercent"].default).toBe("18");
    expect(APP_SETTINGS["invoices.numberPrefix"].default).toBe("FA");
    expect(settingValueError(APP_SETTINGS["invoices.gstRatePercent"], "7")).not.toBeNull();
    expect(settingValueError(APP_SETTINGS["invoices.gstRatePercent"], "5")).toBeNull();
    expect(settingValueError(APP_SETTINGS["invoices.numberPrefix"], "fa/1")).not.toBeNull();
    expect(settingValueError(APP_SETTINGS["invoices.numberPrefix"], "AB12")).toBeNull();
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

describe("canChangeAppSetting (T-2309, D-22309)", () => {
  const keys = Object.keys(APP_SETTINGS);
  it("lets the Owner change every key", () => {
    expect(keys.every((k) => canChangeAppSetting("BOSS", k))).toBe(true);
  });
  it("lets a Manager change exactly the two line-up keys", () => {
    expect(keys.filter((k) => canChangeAppSetting("MANAGER", k)).sort()).toEqual([
      "interviews.lineupKeepHistory",
      "interviews.lineupStatuses",
    ]);
    expect([...MANAGER_APP_SETTING_KEYS].every(isAppSettingKey)).toBe(true);
  });
  it("lets no one else change any key", () => {
    for (const role of ROLES.filter((r) => r !== "BOSS" && r !== "MANAGER")) {
      expect(keys.some((k) => canChangeAppSetting(role, k))).toBe(false);
    }
  });
});

describe("staffing invoice prefix (T-2336)", () => {
  it("ships SI, different from the placement prefix, and refuses lower case", () => {
    expect(APP_SETTINGS["invoices.staffingNumberPrefix"].default).toBe("SI");
    expect(APP_SETTINGS["invoices.staffingNumberPrefix"].default).not.toBe(
      APP_SETTINGS["invoices.numberPrefix"].default,
    );
    expect(settingValueError(APP_SETTINGS["invoices.staffingNumberPrefix"], "si")).not.toBeNull();
    expect(settingValueError(APP_SETTINGS["invoices.staffingNumberPrefix"], "ST1")).toBeNull();
  });
});
