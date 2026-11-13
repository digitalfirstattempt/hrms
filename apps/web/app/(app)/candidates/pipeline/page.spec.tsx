// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/pipeline-view", () => ({ PipelineView: () => <p>pipeline view</p> }));

afterEach(cleanup);

describe("Pipeline page", () => {
  it("is titled Pipeline and renders the view", () => {
    render(<Page />);
    expect(metadata.title).toBe("Pipeline");
    expect(screen.getByText("pipeline view")).toBeTruthy();
  });
});
