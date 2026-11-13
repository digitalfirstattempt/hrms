// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/settings-view", () => ({ SettingsView: () => <p>settings view</p> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
afterEach(cleanup);

describe("Settings page", () => {
  it("renders the settings view and is titled for the module", () => {
    render(<Page />);
    expect(screen.getByText("settings view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/Settings/);
  });
});
