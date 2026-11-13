// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/platform-dashboard-view", () => ({ PlatformDashboardView: () => <div>platform dashboard view</div> }));

afterEach(cleanup);

describe("platform dashboard page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("platform dashboard view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/platform/i);
  });
});
