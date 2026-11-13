// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/usage-analytics-view", () => ({ UsageAnalyticsView: () => <div>usage analytics view</div> }));

afterEach(cleanup);

describe("usage analytics page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("usage analytics view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/usage/i);
  });
});
