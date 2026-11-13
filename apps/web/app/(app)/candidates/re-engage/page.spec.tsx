// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/reengage-view", () => ({ ReengageView: () => <p>re-engage view</p> }));

afterEach(cleanup);

describe("Re-engage page", () => {
  it("is titled Re-engage candidates and renders the view", () => {
    render(<Page />);
    expect(metadata.title).toBe("Re-engage candidates");
    expect(screen.getByText("re-engage view")).toBeTruthy();
  });
});
