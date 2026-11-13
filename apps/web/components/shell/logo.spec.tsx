// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Logo } from "./logo";

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => createElement("img", { src, alt, "data-testid": "brand-logo" }),
}));

afterEach(cleanup);

describe("Logo", () => {
  it("shows the First Attempt mark and name without a brand", () => {
    render(<Logo />);
    expect(screen.getByText("FA")).toBeTruthy();
    expect(screen.getByText("First Attempt")).toBeTruthy();
    expect(screen.getByText("HRMS")).toBeTruthy();
  });

  it("shows the agency's name and logo when given", () => {
    render(<Logo brand={{ name: "Deepa Staffing", logoUrl: "data:image/png;base64,AAAA" }} />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.queryByText("FA")).toBeNull();
    expect(screen.getByTestId("brand-logo").getAttribute("src")).toBe("data:image/png;base64,AAAA");
  });

  it("keeps the FA mark when the brand has a name but no logo, and falls back to the default name for a null name", () => {
    const { rerender } = render(<Logo brand={{ name: "Deepa Staffing", logoUrl: null }} />);
    expect(screen.getByText("FA")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    rerender(<Logo brand={{ name: null, logoUrl: null }} />);
    expect(screen.getByText("First Attempt")).toBeTruthy();
  });

  it("hides the name when asked", () => {
    render(<Logo withName={false} className="extra" />);
    expect(screen.queryByText("HRMS")).toBeNull();
    expect(screen.getByText("FA").parentElement?.className).toContain("extra");
  });
});
