// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/plan-billing-view", () => ({ PlanBillingView: () => <div>plan billing view</div> }));

afterEach(cleanup);

describe("plan billing page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("plan billing view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/billing/i);
  });
});
