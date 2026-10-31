import { describe, expect, it } from "vitest";
import { pickUnannounced, readAnnounced, writeAnnounced } from "./reminder-toasts";

function memory(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

describe("reminder toasts", () => {
  it("picks only the notifications not shown yet, in order", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(pickUnannounced(items, new Set(["b"]))).toEqual([{ id: "a" }, { id: "c" }]);
    expect(pickUnannounced(items, new Set(["a", "b", "c"]))).toEqual([]);
  });

  it("remembers what was shown across a reload", () => {
    const storage = memory();
    writeAnnounced(storage, ["a", "b"]);
    expect([...readAnnounced(storage)]).toEqual(["a", "b"]);
  });

  it("starts empty when nothing, or something unreadable, is stored", () => {
    expect(readAnnounced(memory()).size).toBe(0);
    expect(readAnnounced(memory("not json")).size).toBe(0);
    expect(readAnnounced(memory('{"a":1}')).size).toBe(0);
    expect([...readAnnounced(memory('["a",3,"b"]'))]).toEqual(["a", "b"]);
  });

  it("keeps the newest 50 ids", () => {
    const storage = memory();
    writeAnnounced(storage, Array.from({ length: 60 }, (_, i) => `id-${i}`));
    const kept = readAnnounced(storage);
    expect(kept.size).toBe(50);
    expect(kept.has("id-59")).toBe(true);
    expect(kept.has("id-9")).toBe(false);
  });

  it("does not throw when storage refuses a write", () => {
    expect(() =>
      writeAnnounced(
        {
          setItem: () => {
            throw new Error("full");
          },
        },
        ["a"],
      ),
    ).not.toThrow();
  });
});
