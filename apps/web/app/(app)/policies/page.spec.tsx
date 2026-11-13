// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/policies-view", () => ({ PoliciesView: () => <div>policies view</div> }));

afterEach(cleanup);

describe("policies page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("policies view")).toBeTruthy();
    expect(String(metadata.title)).toContain("Policies");
  });
});
