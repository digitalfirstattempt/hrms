// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug === "payroll" ? "Payroll" : undefined }) }));
vi.mock("./_components/payroll-view", () => ({ PayrollView: () => <div data-testid="payroll-view" /> }));

afterEach(cleanup);

describe("Payroll page", () => {
  it("renders the payroll view", () => {
    render(<Page />);
    expect(screen.getByTestId("payroll-view")).toBeTruthy();
  });

  it("names the page Payroll in the metadata", () => {
    expect(String(metadata.title)).toContain("Payroll");
  });
});
