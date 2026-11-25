import { describe, expect, it } from "vitest";
import { SNOOZE_MS, pickVisible, readSnoozed, snooze } from "./reminder-toasts";

function memory(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

const item = (id: string, createdAt: string) => ({ id, createdAt });

describe("reminder popup snooze", () => {
  it("shows the oldest first", () => {
    const items = [item("b", "2026-11-25T10:00:00Z"), item("a", "2026-11-25T09:00:00Z"), item("c", "2026-11-25T11:00:00Z")];
    expect(pickVisible(items, {}, 0).map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("puts a notice off for one hour, then shows it again", () => {
    const storage = memory();
    const now = Date.parse("2026-11-25T10:00:00Z");
    snooze(storage, "a", now);
    const items = [item("a", "2026-11-25T09:00:00Z"), item("b", "2026-11-25T09:30:00Z")];
    expect(pickVisible(items, readSnoozed(storage), now + SNOOZE_MS - 1).map((i) => i.id)).toEqual(["b"]);
    expect(pickVisible(items, readSnoozed(storage), now + SNOOZE_MS).map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("drops entries that ran out when it puts another off", () => {
    const storage = memory();
    snooze(storage, "a", 0);
    snooze(storage, "b", SNOOZE_MS + 1);
    expect(Object.keys(readSnoozed(storage))).toEqual(["b"]);
  });

  it("starts empty when nothing, or something unreadable, is stored", () => {
    expect(readSnoozed(memory())).toEqual({});
    expect(readSnoozed(memory("not json"))).toEqual({});
    expect(readSnoozed(memory("[1]"))).toEqual({});
    expect(readSnoozed(memory('{"a":"x","b":5}'))).toEqual({ b: 5 });
  });
});
