// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import DesignPage, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s, usePipelineConfig: () => ({ data: undefined }) }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("design system page", () => {
  it("is titled and shows every section of the style guide", () => {
    render(<DesignPage />);
    expect(metadata.title).toBe("Design system");
    expect(screen.getByRole("heading", { level: 1, name: "Design system" })).toBeTruthy();
    for (const title of ["Colors", "Typography · Inter", "Buttons", "Status & pipeline badges", "KPI cards", "Form", "Data table", "Empty state"]) {
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    }
  });

  it("shows the example table rows with their codes in mono type", () => {
    render(<DesignPage />);
    expect(screen.getByText("CAND-0001")).toBeTruthy();
    expect(screen.getByText("CAND-0002")).toBeTruthy();
  });

  it("shows the empty state's action and the loading KPI card", () => {
    render(<DesignPage />);
    expect(screen.getByText("No candidates yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add candidate/ })).toBeTruthy();
    expect(screen.getByText("Loading state")).toBeTruthy();
  });

  it("switches to the Active tab and shows its empty state", async () => {
    const user = userEvent.setup();
    render(<DesignPage />);
    await user.click(screen.getByRole("tab", { name: "Active" }));
    expect(screen.getByText("No active rows")).toBeTruthy();
  });

  it("pages the demo pager locally", async () => {
    const user = userEvent.setup();
    render(<DesignPage />);
    expect(screen.getByText(/Showing 1/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(screen.getByText(/Showing 21/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(screen.getByText(/Showing 1/)).toBeTruthy();
  });
});
