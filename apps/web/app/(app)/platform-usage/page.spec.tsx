// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/platform-usage-view", () => ({ PlatformUsageView: () => <div>platform usage view</div> }));

afterEach(cleanup);

describe("platform usage page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("platform usage view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/usage/i);
  });
});
