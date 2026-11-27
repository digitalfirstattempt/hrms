// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BackLink } from "./back-link";

afterEach(cleanup);

describe("BackLink", () => {
  it("links back to the named list", () => {
    render(<BackLink href="/vendors" list="hiring partners" />);
    const link = screen.getByRole("link", { name: "Back to hiring partners" });
    expect(link.getAttribute("href")).toBe("/vendors");
  });

  it("keeps the query of the list it came from", () => {
    render(<BackLink href="/candidates?page=3&q=deepa" list="candidates" />);
    expect(screen.getByRole("link", { name: "Back to candidates" }).getAttribute("href")).toBe("/candidates?page=3&q=deepa");
  });
});
