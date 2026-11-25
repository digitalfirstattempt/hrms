import { STAGES } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { SELECTED_STAGE, selectedQuery } from "./selected";

describe("SELECTED_STAGE", () => {
  it("is the Selected stage, not Joined", () => {
    expect(SELECTED_STAGE).toBe("SELECTED");
    expect(SELECTED_STAGE).not.toBe("JOINED");
    expect(STAGES).toContain(SELECTED_STAGE);
  });
});

describe("selectedQuery", () => {
  it("pins the stage to Selected and keeps search and page", () => {
    expect(selectedQuery({ q: "Deepa", page: 2, pageSize: 20 })).toEqual({ q: "Deepa", page: 2, pageSize: 20, stage: "SELECTED" });
  });

  it("sends only the stage for an empty query", () => {
    expect(selectedQuery({})).toEqual({ stage: "SELECTED" });
  });

  it("keeps an empty search out as undefined", () => {
    expect(selectedQuery({ q: undefined, page: 1 })).toEqual({ q: undefined, page: 1, stage: "SELECTED" });
  });

  it("never lets a passed stage (Joined) through", () => {
    expect(selectedQuery({ stage: "JOINED" }).stage).toBe("SELECTED");
  });
});
