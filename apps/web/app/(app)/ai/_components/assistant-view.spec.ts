import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_ASSISTANT_MESSAGE, ROLES, ROLE_LABEL, canUseAssistant, type Role } from "@fa/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The view is rendered once, as the server would, with the hooks replaced: this checks which
// state it shows for each answer of the API and which roles reach the API at all.
const state = vi.hoisted(() => ({
  role: "MANAGER" as string,
  status: { isPending: false, error: null, data: { enabled: true, aiOff: false }, refetch: () => undefined } as Record<string, unknown>,
  ask: { isPending: false, error: null, mutate: () => undefined, reset: () => undefined } as Record<string, unknown>,
  statusCalls: 0,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: state.role }) }));
vi.mock("@/lib/assistant", () => ({
  useAssistantStatus: () => {
    state.statusCalls += 1;
    return state.status;
  },
}));
vi.mock("./queries", () => ({ useAskAssistant: () => state.ask }));

import { ApiError } from "@/lib/api/errors";
import { AssistantView } from "./assistant-view";
import { SUGGESTIONS } from "./format";

const render = () => renderToStaticMarkup(createElement(AssistantView));

beforeEach(() => {
  state.role = "MANAGER";
  state.status = { isPending: false, error: null, data: { enabled: true, aiOff: false }, refetch: () => undefined };
  state.ask = { isPending: false, error: null, mutate: () => undefined, reset: () => undefined };
  state.statusCalls = 0;
});

describe("AssistantView", () => {
  it.each(ROLES.filter((r) => !canUseAssistant(r)))("shows No access to %s", (role: Role) => {
    state.role = role;
    const html = render();
    expect(html).toContain("No access");
    expect(html).toContain(`${ROLE_LABEL[role]} can&#x27;t open AI assistant`);
    expect(html).not.toContain("Ask about your data");
  });

  it("does not ask the API anything for a role that cannot open the module", () => {
    state.role = "RECRUITER";
    render();
    expect(state.statusCalls).toBe(0);
  });

  it.each(ROLES.filter(canUseAssistant))("opens for %s", (role: Role) => {
    state.role = role;
    expect(render()).toContain("Ask about your data");
  });

  it("shows the module's title and purpose above everything", () => {
    const html = render();
    expect(html).toContain("<h1");
    expect(html).toContain("AI assistant");
    expect(html).toContain("Ask questions about your data");
  });

  it("shows a placeholder while it asks whether the assistant is set up", () => {
    state.status = { isPending: true, error: null, data: undefined, refetch: () => undefined };
    const html = render();
    expect(html).toContain("animate-pulse");
    expect(html).not.toContain("Ask about your data");
    expect(html).not.toContain("not set up");
  });

  it("shows the API's sentence when the status cannot be read", () => {
    state.status = {
      isPending: false,
      error: new ApiError(500, ["The database is busy."]),
      data: undefined,
      refetch: () => undefined,
    };
    const html = render();
    expect(html).toContain("The database is busy.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("Ask about your data");
  });

  it("says it is not set up, and offers no box to type in, when the server has no key", () => {
    state.status = { isPending: false, error: null, data: { enabled: false, aiOff: false }, refetch: () => undefined };
    const html = render();
    expect(html).toContain("The AI assistant is not set up yet");
    expect(html).toContain("nothing you type here is sent anywhere");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("Ask about your data");
  });

  it("says AI is off for the agency, with no box to type in, when the Owner has not turned it on (T-1922)", () => {
    state.status = { isPending: false, error: null, data: { enabled: false, aiOff: true }, refetch: () => undefined };
    const html = render();
    expect(html).toContain("AI is off for your agency");
    expect(html).not.toContain("not set up");
    expect(html).not.toContain("<textarea");
  });

  it("offers the suggested questions and a box limited to the message length, with Ask off until there is text", () => {
    const html = render();
    for (const suggestion of SUGGESTIONS) expect(html).toContain(suggestion);
    expect(html).toContain('aria-label="Your question"');
    expect(html).toContain(`maxLength="${MAX_ASSISTANT_MESSAGE}"`);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
    expect(html).toContain("Read only: the assistant never changes anything.");
  });

  it("states that candidates are matched without names or contact details", () => {
    expect(render()).toContain("Candidates are matched by code, without names or contact details.");
  });

  it("has no New chat button before anything is asked", () => {
    expect(render()).not.toContain("New chat");
  });

  it("shows that it is looking something up while a question runs, instead of the suggestions", () => {
    state.ask = { ...state.ask, isPending: true };
    const html = render();
    expect(html).toContain("Looking it up");
    expect(html).not.toContain("Ask about your data");
  });

  it("shows the sentence of a failed question next to the box", () => {
    state.ask = { ...state.ask, error: new ApiError(502, ["The AI service did not answer. Try again in a moment."]) };
    const html = render();
    expect(html).toContain("The AI service did not answer. Try again in a moment.");
    expect(html).toContain('role="alert"');
  });
});
