// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/requests-view", () => ({ RequestsView: () => <p>requests view</p> }));

afterEach(cleanup);

describe("Stage requests page", () => {
  it("is titled Stage requests and renders the view", () => {
    render(<Page />);
    expect(metadata.title).toBe("Stage requests");
    expect(screen.getByText("requests view")).toBeTruthy();
  });
});
