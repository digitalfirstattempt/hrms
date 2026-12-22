// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PublicPage } from "./public-page";

afterEach(cleanup);

describe("PublicPage (T-2508)", () => {
  it("names the agency of the link above and below the form", () => {
    render(<PublicPage agencyName="Deepa Staffing" purpose="Jobs">Form</PublicPage>);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing · Jobs")).toBeTruthy();
    expect(document.body.textContent).not.toContain("First Attempt");
  });

  it("shows no agency name at all until the link says which", () => {
    render(<PublicPage agencyName={undefined} purpose="Jobs">Form</PublicPage>);
    expect(screen.getByText("Jobs")).toBeTruthy();
    expect(document.body.textContent).not.toContain("First Attempt");
  });
});
