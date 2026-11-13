// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Badge, badgeVariants } from "./badge";

afterEach(cleanup);

describe("Badge", () => {
  it("renders a span with the default variant", () => {
    render(<Badge>New</Badge>);
    const badge = screen.getByText("New");
    expect(badge.tagName).toBe("SPAN");
    expect(badge.getAttribute("data-variant")).toBe("default");
    expect(badge.className).toContain("bg-primary");
  });

  it.each(["secondary", "destructive", "outline", "ghost", "link"] as const)("applies the %s variant", (variant) => {
    render(<Badge variant={variant}>Tag</Badge>);
    expect(screen.getByText("Tag").getAttribute("data-variant")).toBe(variant);
    expect(badgeVariants({ variant })).toContain("inline-flex");
  });

  it("merges extra classes", () => {
    render(<Badge className="extra-class">Tag</Badge>);
    expect(screen.getByText("Tag").className).toContain("extra-class");
  });

  it("renders its child element instead of a span with asChild", () => {
    render(
      <Badge asChild>
        <a href="/clients">Clients</a>
      </Badge>,
    );
    const link = screen.getByRole("link", { name: "Clients" });
    expect(link.getAttribute("data-slot")).toBe("badge");
    expect(link.getAttribute("href")).toBe("/clients");
  });
});
