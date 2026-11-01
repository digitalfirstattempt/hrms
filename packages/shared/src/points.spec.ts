import { describe, expect, it } from "vitest";
import { APP_SETTINGS } from "./app-settings.js";
import { JOININGS_IN_MONTH_BADGE, POINT_KINDS, POINT_SETTING_KEY, activityBadges, monthlyScore } from "./points.js";

describe("point settings", () => {
  it("has one registered integer setting per kind, defaults 1, 2, 5, 10", () => {
    const defaults = POINT_KINDS.map((kind) => {
      const def = APP_SETTINGS[POINT_SETTING_KEY[kind]];
      expect(def.type).toBe("integer");
      return def.default;
    });
    expect(defaults).toEqual([1, 2, 5, 10]);
  });
});

describe("monthlyScore", () => {
  it("is each count times its points", () => {
    const points = { submission: 1, interview: 2, selection: 5, joining: 10 };
    expect(monthlyScore({ submission: 3, interview: 2, selection: 1, joining: 1 }, points)).toBe(22);
    expect(monthlyScore({ submission: 3, interview: 2, selection: 1, joining: 1 }, { ...points, joining: 0 })).toBe(12);
    expect(monthlyScore({ submission: 0, interview: 0, selection: 0, joining: 0 }, points)).toBe(0);
  });
});

describe("activityBadges", () => {
  const none = { joinings: 0, joinedBefore: 0, score: 0, topScore: 0 };

  it("gives first joining only when the month has a joining and no earlier one", () => {
    expect(activityBadges({ ...none, joinings: 1 })).toEqual(["FIRST_JOINING"]);
    expect(activityBadges({ ...none, joinings: 1, joinedBefore: 1 })).toEqual([]);
    expect(activityBadges({ ...none, joinings: 0 })).toEqual([]);
  });

  it("gives the joinings badge at the threshold, not below", () => {
    expect(activityBadges({ ...none, joinings: JOININGS_IN_MONTH_BADGE - 1, joinedBefore: 1 })).toEqual([]);
    expect(activityBadges({ ...none, joinings: JOININGS_IN_MONTH_BADGE, joinedBefore: 1 })).toEqual(["FIVE_JOININGS"]);
  });

  it("gives top of the month at the group's top score of at least 1, a tie included", () => {
    expect(activityBadges({ ...none, score: 9, topScore: 9 })).toEqual(["TOP_OF_MONTH"]);
    expect(activityBadges({ ...none, score: 8, topScore: 9 })).toEqual([]);
    expect(activityBadges({ ...none, score: 0, topScore: 0 })).toEqual([]);
  });

  it("can hold all three, in a fixed order", () => {
    expect(activityBadges({ joinings: 5, joinedBefore: 0, score: 50, topScore: 50 })).toEqual(["FIRST_JOINING", "FIVE_JOININGS", "TOP_OF_MONTH"]);
  });
});
