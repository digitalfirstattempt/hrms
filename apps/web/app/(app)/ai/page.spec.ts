import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

// The module placeholder body reads the session, which needs the API URL: not what this checks.
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({}) }));
vi.mock("./_components/assistant-view", () => ({ AssistantView: () => null }));

import { AssistantView } from "./_components/assistant-view";
import Page, { metadata } from "./page";

describe("AI assistant page", () => {
  it("is titled after its nav item", () => {
    expect(metadata).toEqual({ title: "AI assistant" });
  });

  it("renders the assistant view", () => {
    expect(Page()).toEqual(createElement(AssistantView));
  });
});
