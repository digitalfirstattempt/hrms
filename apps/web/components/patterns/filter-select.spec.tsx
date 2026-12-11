// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FilterSelect } from "./filter-select";

/** A fake IntersectionObserver whose callback the test fires by hand. */
class FakeObserver {
  static instances: FakeObserver[] = [];
  observed: Element[] = [];
  constructor(public callback: (entries: { isIntersecting: boolean }[]) => void) {
    FakeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {}
  fire(isIntersecting: boolean) {
    this.callback([{ isIntersecting }]);
  }
}

const options = [
  { id: "a", label: "Deepa A" },
  { id: "b", label: "Deepa B" },
];

function show(props: Partial<React.ComponentProps<typeof FilterSelect>> = {}) {
  const onLoadMore = vi.fn();
  render(
    <FilterSelect value={undefined} onChange={vi.fn()} allLabel="All people" label="Filter by person" noun="person" options={options} hasMore={false} typed="" onType={vi.fn()} onLoadMore={onLoadMore} {...props} />,
  );
  return { onLoadMore, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  FakeObserver.instances = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FilterSelect load more (T-2454)", () => {
  it("watches the end of the open list and loads the next page when it scrolls into view", async () => {
    const { onLoadMore, user } = show({ hasMore: true });
    await user.click(screen.getByRole("combobox", { name: "Filter by person" }));
    const end = await screen.findByText("Scroll for more");
    const observer = FakeObserver.instances.find((o) => o.observed.includes(end));
    expect(observer).toBeDefined();
    act(() => observer?.fire(false));
    expect(onLoadMore).not.toHaveBeenCalled();
    act(() => observer?.fire(true));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("shows Loading more while a page is on its way and does not watch the end then", async () => {
    const { user } = show({ hasMore: true, isLoadingMore: true });
    await user.click(screen.getByRole("combobox", { name: "Filter by person" }));
    const end = await screen.findByText("Loading more…");
    expect(FakeObserver.instances.some((o) => o.observed.includes(end))).toBe(false);
  });

  it("shows no end marker on the last page, or without a loader", async () => {
    const { user } = show({ hasMore: false });
    await user.click(screen.getByRole("combobox", { name: "Filter by person" }));
    await screen.findByRole("option", { name: "Deepa A" });
    expect(screen.queryByText("Scroll for more")).toBeNull();
    cleanup();
    const second = show({ hasMore: true, onLoadMore: undefined });
    await second.user.click(screen.getByRole("combobox", { name: "Filter by person" }));
    await screen.findByRole("option", { name: "Deepa A" });
    expect(screen.queryByText("Scroll for more")).toBeNull();
  });
});
