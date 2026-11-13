// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug }) }));
vi.mock("./_components/joinings-view", () => ({ JoiningsView: () => <p>joinings view</p> }));

afterEach(cleanup);

describe("joinings page", () => {
  it("is titled for its module and renders the view", () => {
    expect(metadata).toEqual({ title: "joinings" });
    render(<Page />);
    expect(screen.getByText("joinings view")).toBeTruthy();
  });
});
