// @vitest-environment jsdom
import { DAILY_COUNT_KINDS, DAILY_COUNT_LABEL, MAX_DAILY_COUNT } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DailyCountValues } from "@/lib/daily-counts";
import { DailyCountFields } from "./daily-count-fields";

afterEach(cleanup);

describe("DailyCountFields", () => {
  it("renders one numeric input per count, starting at 0", () => {
    render(<DailyCountFields idPrefix="day" />);
    for (const kind of DAILY_COUNT_KINDS) {
      const input = screen.getByLabelText(DAILY_COUNT_LABEL[kind]) as HTMLInputElement;
      expect(input.name).toBe(kind);
      expect(input.type).toBe("number");
      expect(input.value).toBe("0");
      expect(input.max).toBe(String(MAX_DAILY_COUNT));
      expect(input.id).toBe(`day-${kind}`);
    }
  });

  it("starts from the stored counts of the day", () => {
    const defaults = Object.fromEntries(DAILY_COUNT_KINDS.map((kind, i) => [kind, i + 5])) as unknown as DailyCountValues;
    render(<DailyCountFields idPrefix="fix" defaults={defaults} />);
    DAILY_COUNT_KINDS.forEach((kind, i) => {
      expect((screen.getByLabelText(DAILY_COUNT_LABEL[kind]) as HTMLInputElement).value).toBe(String(i + 5));
    });
  });

  it("falls back to 0 for a count the defaults lack", () => {
    render(<DailyCountFields idPrefix="fix" defaults={{} as DailyCountValues} />);
    expect((screen.getByLabelText(DAILY_COUNT_LABEL[DAILY_COUNT_KINDS[0]]) as HTMLInputElement).value).toBe("0");
  });
});
