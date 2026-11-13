// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Breadcrumb, BreadcrumbEllipsis, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./breadcrumb";

afterEach(cleanup);

describe("Breadcrumb", () => {
  it("is a labelled navigation with the current page marked", () => {
    render(
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/clients">Clients</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Deepa Textiles</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );
    expect(screen.getByRole("navigation", { name: "breadcrumb" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clients" }).getAttribute("href")).toBe("/clients");
    const page = screen.getByText("Deepa Textiles");
    expect(page.getAttribute("aria-current")).toBe("page");
    expect(page.getAttribute("aria-disabled")).toBe("true");
  });

  it("draws a chevron separator by default and any child when given", () => {
    const { container, rerender } = render(<BreadcrumbSeparator />);
    expect(container.querySelector("svg")).toBeTruthy();
    rerender(<BreadcrumbSeparator>/</BreadcrumbSeparator>);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("/");
  });

  it("renders its own element for a link with asChild", () => {
    render(
      <BreadcrumbLink asChild>
        <button type="button">Home</button>
      </BreadcrumbLink>,
    );
    expect(screen.getByRole("button", { name: "Home" }).getAttribute("data-slot")).toBe("breadcrumb-link");
  });

  it("has an ellipsis that screen readers can name", () => {
    render(<BreadcrumbEllipsis />);
    expect(screen.getByText("More")).toBeTruthy();
  });
});
