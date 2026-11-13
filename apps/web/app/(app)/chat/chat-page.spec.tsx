// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/chat-view", () => ({ ChatView: () => <p>chat view</p> }));

// The real helper reads the nav item and pulls in the API client; the page only has to pass its own slug.
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: `module ${slug}` }) }));

afterEach(cleanup);

describe("the Chat page", () => {
  it("renders the chat view and titles itself with the chat slug", () => {
    render(<Page />);
    expect(screen.getByText("chat view")).toBeTruthy();
    expect(metadata.title).toBe("module chat");
  });
});
