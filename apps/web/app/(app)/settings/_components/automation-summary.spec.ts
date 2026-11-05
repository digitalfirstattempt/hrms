import { describe, expect, it } from "vitest";
import { describeAction, describeCondition } from "./automation-summary";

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
