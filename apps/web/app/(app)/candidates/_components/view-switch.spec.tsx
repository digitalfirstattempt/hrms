// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ViewSwitch } from "./view-switch";

afterEach(cleanup);

describe("Candidates ViewSwitch", () => {
  it("links the four screens and marks the current one", () => {
    render(<ViewSwitch current="board" />);
    expect(screen.getByRole("navigation", { name: "Candidates views" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "List" }).getAttribute("href")).toBe("/candidates");
    expect(screen.getByRole("link", { name: "Board" }).getAttribute("href")).toBe("/candidates/pipeline");
    expect(screen.getByRole("link", { name: "Requests" }).getAttribute("href")).toBe("/candidates/requests");
    expect(screen.getByRole("link", { name: /Re.engage/ }).getAttribute("href")).toBe("/candidates/re-engage");
    expect(screen.getByRole("link", { name: "Board" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "List" }).getAttribute("aria-current")).toBeNull();
  });
});
