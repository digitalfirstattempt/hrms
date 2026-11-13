// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/agency-registrations-view", () => ({ AgencyRegistrationsView: () => <div>registrations view</div> }));

afterEach(cleanup);

describe("agency requests page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("registrations view")).toBeTruthy();
    expect(String(metadata.title)).toContain("Agency requests");
  });
});
