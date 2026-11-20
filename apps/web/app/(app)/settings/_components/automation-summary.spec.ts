import { describe, expect, it } from "vitest";
import { describeAction, describeCondition, ruleChangeLines, type RuleSnapshot } from "./automation-summary";

const rule: RuleSnapshot = {
  name: "Tell Deepa",
  event: "submission.stage_changed",
  conditions: [{ field: "stage", op: "IN", values: ["SELECTED"] }],
  actions: [{ type: "NOTIFY", userId: "u1", text: "Look", dueInDays: null }],
  active: true,
  archived: false,
};
const names = (id: string) => (id === "u1" ? "Deepa" : "Another person");

describe("rule change lines", () => {
  it("lists every field of a created rule with nothing before", () => {
    const lines = ruleChangeLines(null, rule, names);
    expect(lines.map((l) => l.label)).toEqual(["Name", "When", "Conditions", "Actions", "Status"]);
    expect(lines.every((l) => l.before === null)).toBe(true);
    expect(lines[3].after).toEqual(["Notify a person, Deepa: Look"]);
  });

  it("lists only what an edit changed, with the value before", () => {
    const after: RuleSnapshot = { ...rule, name: "Tell Deepa now", actions: [{ type: "NOTIFY", userId: "u2", text: "Look", dueInDays: null }] };
    expect(ruleChangeLines(rule, after, names)).toEqual([
      { label: "Name", before: ["Tell Deepa"], after: ["Tell Deepa now"] },
      { label: "Actions", before: ["Notify a person, Deepa: Look"], after: ["Notify a person, Another person: Look"] },
    ]);
  });

  it("words a pause and an archive as the status", () => {
    expect(ruleChangeLines(rule, { ...rule, active: false }, names)).toEqual([{ label: "Status", before: ["Active"], after: ["Paused"] }]);
    expect(ruleChangeLines(rule, { ...rule, archived: true }, names)).toEqual([{ label: "Status", before: ["Active"], after: ["Archived"] }]);
  });

  it("says nothing for a step logged before previous values were kept", () => {
    expect(ruleChangeLines(null, null, names)).toEqual([]);
  });

  it("says None for a rule without conditions", () => {
    expect(ruleChangeLines(rule, { ...rule, conditions: [] }, names)).toEqual([{ label: "Conditions", before: ["New stage is one of Selected"], after: ["None"] }]);
  });
});

describe("automation summaries", () => {
  it("names the stages of a condition", () => {
    expect(describeCondition({ field: "stage", op: "IN", values: ["SELECTED", "JOINED"] })).toBe("New stage is one of Selected, Joined");
    expect(describeCondition({ field: "stage", op: "NOT_IN", values: ["Odd"] })).toBe("New stage is none of Odd");
  });

  it("describes an action, with the due days of a task", () => {
    expect(describeAction({ type: "NOTIFY", userName: "Deepa", text: "Look", dueInDays: null })).toBe("Notify a person, Deepa: Look");
    expect(describeAction({ type: "CREATE_TASK", userName: "Deepa", text: "Call", dueInDays: 1 })).toBe("Create a task, Deepa: Call (due in 1 day)");
    expect(describeAction({ type: "CREATE_TASK", userName: "Deepa", text: "Call", dueInDays: 2 })).toBe("Create a task, Deepa: Call (due in 2 days)");
    expect(describeAction({ type: "CREATE_TASK", userName: "Deepa", text: "Call", dueInDays: null })).toBe("Create a task, Deepa: Call");
  });
});
