import { describe, expect, it } from "vitest";
import { pageCrumbs } from "./page-crumbs";

describe("pageCrumbs", () => {
  it("puts the module before a page whose slug sits under it, the page last and unlinked", () => {
    expect(pageCrumbs("/candidates/selected")).toEqual([{ title: "Candidates", href: "/candidates" }, { title: "Selected" }]);
  });

  it("gives just the module on a module page", () => {
    expect(pageCrumbs("/candidates")).toEqual([{ title: "Candidates" }]);
  });

  it("follows a query child only with its query", () => {
    expect(pageCrumbs("/interviews", { search: new URLSearchParams("when=LINEUP") })).toEqual([
      { title: "Lineups", href: "/interviews" },
      { title: "Line-up sheet" },
    ]);
    // The module's first page reads as the module alone.
    expect(pageCrumbs("/interviews")).toEqual([{ title: "Lineups" }]);
  });

  it("links every step but the last and adds a detail page title", () => {
    expect(pageCrumbs("/candidates/selected", { page: "Deepa" })).toEqual([
      { title: "Candidates", href: "/candidates" },
      { title: "Selected", href: "/candidates/selected" },
      { title: "Deepa" },
    ]);
  });

  it("uses the titles the role sees", () => {
    expect(pageCrumbs("/leads", { role: "TL" })[0]?.title).toBe("Leads & data log");
    expect(pageCrumbs("/leads")[0]?.title).toBe("Sourcing");
  });

  it("finds the footer's Settings", () => {
    expect(pageCrumbs("/settings")).toEqual([{ title: "Settings" }]);
  });

  it("is empty for a path outside the nav, or only the page title", () => {
    expect(pageCrumbs("/nowhere")).toEqual([]);
    expect(pageCrumbs("/nowhere", { page: "Deepa" })).toEqual([{ title: "Deepa" }]);
  });
});
