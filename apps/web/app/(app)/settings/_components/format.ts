import type { SettingDefinition } from "@fa/shared";

type SettingValue = boolean | number | string;

const ON = "on";
const OFF = "off";

/** The control's text for a value: "on" / "off", the typed number, the text itself, or the option's value. */
export function draftOf(def: SettingDefinition, value: SettingValue): string {
  if (def.type === "boolean") return value === true ? ON : OFF;
  return String(value);
}

/**
 * The value a control's text stands for, or `null` while it is not one (an empty or fractional
 * number, blank text). The API still checks it against the definition, so a number out of range or
 * text with an unknown placeholder reaches it and comes back as its sentence.
 */
export function valueOfDraft(def: SettingDefinition, draft: string): SettingValue | null {
  switch (def.type) {
    case "boolean":
      return draft === ON;
    case "integer": {
      const text = draft.trim();
      const value = Number(text);
      return text !== "" && Number.isInteger(value) ? value : null;
    }
    case "text":
      return draft.trim() === "" ? null : draft;
    case "choice":
      return draft;
  }
}

/** The sentence beside a control whose text stands for no value (`valueOfDraft` gave `null`). */
export function missingValueMessage(def: SettingDefinition): string {
  return def.type === "integer" ? "Enter a whole number." : "Enter some text.";
}

/** A value in words: "On" / "Off", a number, or an option's label. */
export function displayValue(def: SettingDefinition, value: SettingValue): string {
  switch (def.type) {
    case "boolean":
      return value === true ? "On" : "Off";
    case "integer":
    case "text":
      return String(value);
    case "choice":
      return def.options.find((o) => o.value === value)?.label ?? String(value);
  }
}
