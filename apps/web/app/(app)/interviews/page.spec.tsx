// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug }) }));
vi.mock("./_components/interviews-view", () => ({ InterviewsView: () => <p>interviews view</p> }));

afterEach(cleanup);

describe("interviews page", () => {
  it("is titled for its module and renders the view", () => {
    expect(metadata).toEqual({ title: "interviews" });
    render(<Page />);
    expect(screen.getByText("interviews view")).toBeTruthy();
  });
});
