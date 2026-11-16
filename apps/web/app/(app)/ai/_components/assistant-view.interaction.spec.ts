import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_ASSISTANT_MESSAGES } from "@fa/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the view does when a person acts (T-603). There is no DOM here, so the view is rendered once
 * as the server would, with its two `useState`s seeded, and the handlers it gave to each element
 * are called by hand: the elements are recorded as they are made. That checks what is sent, what
 * the screen holds afterwards, and what a failed question puts back in the box.
 */
type Recorded = { type: unknown; props: Record<string, unknown> };

const world = vi.hoisted(() => ({
  elements: [] as { type: unknown; props: Record<string, unknown> }[],
  seeded: [] as unknown[],
  setters: [] as ReturnType<typeof vi.fn>[],
  nextState: 0,
  scrollIntoView: vi.fn() as ReturnType<typeof vi.fn>,
  end: { current: null as unknown },
  mutate: vi.fn() as ReturnType<typeof vi.fn>,
  reset: vi.fn() as ReturnType<typeof vi.fn>,
  pending: false,
}));

vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
      world.elements.push({ type, props });
      return (actual.jsxDEV as (...args: unknown[]) => unknown)(type, props, ...rest);
    },
  };
});
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const record =
    (make: (...args: unknown[]) => unknown) =>
    (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
      world.elements.push({ type, props });
      return make(type, props, ...rest);
    };
  return {
    ...actual,
    jsx: record(actual.jsx as (...args: unknown[]) => unknown),
    jsxs: record(actual.jsxs as (...args: unknown[]) => unknown),
  } as typeof actual;
});
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    // The view's two states, in order: the turns, then the text in the box.
    useState: (initial: unknown) => {
      const at = world.nextState++;
      return [at in world.seeded ? world.seeded[at] : initial, world.setters[at]];
    },
    useRef: () => world.end,
    useEffect: (effect: () => void) => effect(),
  };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "MANAGER" }) }));
vi.mock("@/lib/assistant", () => ({
  useAssistantStatus: () => ({ isPending: false, error: null, data: { enabled: true, aiOff: false }, refetch: () => undefined }),
}));
vi.mock("./queries", () => ({
  useAskAssistant: () => ({ isPending: world.pending, error: null, mutate: world.mutate, reset: world.reset }),
}));

import { AssistantView } from "./assistant-view";

type Turn = { role: "user" | "assistant"; text: string; lookups?: string[] };

/** Renders with the given turns and box text; returns the markup and the elements made. */
function show(turns: Turn[] = [], text = "") {
  world.elements.length = 0;
  world.seeded = [turns, text];
  world.setters = [vi.fn(), vi.fn()];
  world.nextState = 0;
  const html = renderToStaticMarkup(createElement(AssistantView) as ReactElement);
  const find = (type: string, match: (props: Record<string, unknown>) => boolean): Recorded => {
    const hit = world.elements.find((e) => e.type === type && match(e.props));
    if (!hit) throw new Error(`No <${type}> found`);
    return hit;
  };
  const setTurns = world.setters[0] as ReturnType<typeof vi.fn>;
  const setText = world.setters[1] as ReturnType<typeof vi.fn>;
  return { html, find, setTurns, setText };
}

/** The suggestion button, textarea and form of the last render. */
const parts = (r: ReturnType<typeof show>) => ({
  textarea: () => r.find("textarea", () => true),
  form: () => r.find("form", () => true),
});

const QUESTION = "How many joinings this month?";
const key = (k: string, shiftKey = false) => ({ key: k, shiftKey, preventDefault: vi.fn() });
const full = (n: number): Turn[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: `m${i}` }));

beforeEach(() => {
  world.mutate = vi.fn();
  world.reset = vi.fn();
  world.pending = false;
  world.scrollIntoView = vi.fn();
  world.end = { current: { scrollIntoView: world.scrollIntoView } };
});

describe("the conversation on screen", () => {
  it("shows each turn, and under an answer what it looked at, each lookup once", () => {
    const { html } = show([
      { role: "user", text: QUESTION },
      { role: "assistant", text: "You have 2 joinings.", lookups: ["pipeline_summary", "find_requirements", "pipeline_summary"] },
    ]);
    expect(html).toContain(QUESTION);
    expect(html).toContain("You have 2 joinings.");
    expect(html).toContain("Looked at: Pipeline counts, Jobs");
    expect(html).toContain("New chat");
    expect(html).not.toContain("Ask about your data");
  });

  it("shows nothing under an answer that looked nothing up", () => {
    const { html } = show([
      { role: "user", text: "hi" },
      { role: "assistant", text: "Hello.", lookups: [] },
      { role: "assistant", text: "No lookups field." },
    ]);
    expect(html).not.toContain("Looked at");
  });

  it("keeps the person's words as text, never as markup", () => {
    const { html } = show([{ role: "user", text: "<img src=x onerror=alert(1)>" }]);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("tells the person the chat is full at the limit, and turns the box and Ask off", () => {
    const r = show(full(MAX_ASSISTANT_MESSAGES), "one more");
    expect(r.html).toContain("This chat is full. Start a new chat to keep asking.");
    expect(parts(r).textarea().props.disabled).toBe(true);
    expect(r.html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
  });

  it("still takes a question one turn below the limit", () => {
    const r = show(full(MAX_ASSISTANT_MESSAGES - 2).slice(0, MAX_ASSISTANT_MESSAGES - 1), "ok");
    expect(r.html).not.toContain("This chat is full");
    expect(parts(r).textarea().props.disabled).toBe(false);
  });

  it("scrolls the newest turn into view when the turns change", () => {
    show([{ role: "user", text: "hi" }]);
    expect(world.scrollIntoView).toHaveBeenCalledWith({ block: "end" });
  });

  it("does not fail where the browser cannot scroll an element, or there is none yet", () => {
    world.end = { current: {} };
    expect(() => show()).not.toThrow();
    world.end = { current: null };
    expect(() => show()).not.toThrow();
  });
});

describe("asking a question", () => {
  it("asks a suggested question: shows it at once and sends the whole conversation", () => {
    const r = show();
    const suggestion = world.elements.find((e) => e.props.children === QUESTION && typeof e.props.onClick === "function");
    (suggestion?.props.onClick as () => void)();
    expect(r.setTurns).toHaveBeenCalledWith([{ role: "user", text: QUESTION }]);
    expect(r.setText).toHaveBeenCalledWith("");
    expect(world.mutate).toHaveBeenCalledTimes(1);
    expect(world.mutate.mock.calls[0]?.[0]).toEqual([{ role: "user", text: QUESTION }]);
  });

  it("sends earlier turns as plain role and text, without the lookups", () => {
    const earlier: Turn[] = [
      { role: "user", text: "first" },
      { role: "assistant", text: "answer", lookups: ["run_report"] },
    ];
    const r = show(earlier, "  and then?  ");
    (parts(r).form().props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    expect(world.mutate.mock.calls[0]?.[0]).toEqual([
      { role: "user", text: "first" },
      { role: "assistant", text: "answer" },
      { role: "user", text: "and then?" },
    ]);
  });

  it("puts the answer, with what it looked up, after the question when the API replies", () => {
    const r = show();
    (world.elements.find((e) => e.props.children === QUESTION)?.props.onClick as () => void)();
    const options = world.mutate.mock.calls[0]?.[1] as { onSuccess: (reply: unknown) => void };
    options.onSuccess({ answer: "Two.", lookups: ["pipeline_summary"] });
    expect(r.setTurns).toHaveBeenLastCalledWith([
      { role: "user", text: QUESTION },
      { role: "assistant", text: "Two.", lookups: ["pipeline_summary"] },
    ]);
  });

  it("takes a failed question back out and puts its words in the box to send again", () => {
    const earlier: Turn[] = [
      { role: "user", text: "first" },
      { role: "assistant", text: "answer" },
    ];
    const r = show(earlier, "second try");
    (parts(r).form().props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    const options = world.mutate.mock.calls[0]?.[1] as { onError: () => void };
    options.onError();
    expect(r.setTurns).toHaveBeenLastCalledWith(earlier);
    expect(r.setText).toHaveBeenLastCalledWith("second try");
  });

  it("sends on Enter and leaves Shift+Enter as a new line", () => {
    const r = show([], "hello");
    const onKeyDown = parts(r).textarea().props.onKeyDown as (e: ReturnType<typeof key>) => void;
    const shifted = key("Enter", true);
    onKeyDown(shifted);
    expect(shifted.preventDefault).not.toHaveBeenCalled();
    onKeyDown(key("a"));
    expect(world.mutate).not.toHaveBeenCalled();
    const enter = key("Enter");
    onKeyDown(enter);
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(world.mutate).toHaveBeenCalledTimes(1);
  });

  it("follows what is typed", () => {
    const r = show();
    (parts(r).textarea().props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "typing" } });
    expect(r.setText).toHaveBeenCalledWith("typing");
  });

  it.each([
    ["nothing", ""],
    ["only spaces", "   \n "],
  ])("sends nothing for %s", (_name, text) => {
    const r = show([], text);
    const submit = { preventDefault: vi.fn() };
    (parts(r).form().props.onSubmit as (e: typeof submit) => void)(submit);
    expect(submit.preventDefault).toHaveBeenCalled();
    expect(world.mutate).not.toHaveBeenCalled();
    expect(r.setTurns).not.toHaveBeenCalled();
  });

  it("sends nothing while an answer is still coming", () => {
    world.pending = true;
    const r = show([{ role: "user", text: "asked" }], "impatient");
    (parts(r).form().props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    expect(world.mutate).not.toHaveBeenCalled();
    expect(r.setTurns).not.toHaveBeenCalled();
  });

  it("sends nothing when the chat is full", () => {
    const r = show(full(MAX_ASSISTANT_MESSAGES), "too many");
    (parts(r).form().props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    expect(world.mutate).not.toHaveBeenCalled();
  });
});

describe("New chat", () => {
  it("is off while a question runs, so its answer cannot put the cleared conversation back", () => {
    world.pending = true;
    show([{ role: "user", text: "asked" }]);
    const button = world.elements.find((e) => e.props.children === "New chat");
    expect(button?.props.disabled).toBe(true);
  });

  it("is on when nothing is running", () => {
    show([{ role: "user", text: "asked" }]);
    const button = world.elements.find((e) => e.props.children === "New chat");
    expect(button?.props.disabled).toBe(false);
  });

  it("clears the conversation and any error from the last question", () => {
    const r = show([{ role: "user", text: "hi" }]);
    const button = world.elements.find((e) => e.props.children === "New chat");
    (button?.props.onClick as () => void)();
    expect(r.setTurns).toHaveBeenCalledWith([]);
    expect(world.reset).toHaveBeenCalledTimes(1);
  });
});
