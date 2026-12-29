// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers, pickerText } from "@/lib/testing/paged-picker";
import { OptionPicker, nextPickerPage, pagedPicker, useSettledSearch, type PickerOption } from "./option-picker";

const deepa: PickerOption = { id: "c1", title: "Deepa Traders", detail: "Retail · Pune" };
const other: PickerOption = { id: "c2", title: "Deepa Foods", detail: "Food · Delhi" };

type Props = Partial<Parameters<typeof OptionPicker>[0]>;
function renderPicker(props: Props = {}, { open = true }: { open?: boolean } = {}) {
  const onSelect = vi.fn();
  const onType = vi.fn();
  const utils = render(
    <OptionPicker
      id="clientId"
      label="Client"
      placeholder="Search"
      selected={null}
      onSelect={onSelect}
      typed=""
      onType={onType}
      loadError={null}
      isPending={false}
      options={[deepa, other]}
      emptyHint="Nothing matches."
      {...props}
    />,
  );
  if (open) openPickers();
  return { ...utils, onSelect, onType };
}

/** A fake IntersectionObserver whose callback the test fires by hand. */
class FakeObserver {
  static instances: FakeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(public callback: (entries: { isIntersecting: boolean }[]) => void) {
    FakeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected = true;
  }
  fire(isIntersecting: boolean) {
    this.callback([{ isIntersecting }]);
  }
}

beforeEach(() => {
  installDomPolyfills();
  FakeObserver.instances = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("nextPickerPage", () => {
  it("returns the next page while rows remain past this one", () => {
    expect(nextPickerPage({ page: 1, pageSize: 8, total: 9 })).toBe(2);
    expect(nextPickerPage({ page: 2, pageSize: 8, total: 100 })).toBe(3);
  });

  it("returns undefined on the last page, an exact fit and an empty list", () => {
    expect(nextPickerPage({ page: 2, pageSize: 8, total: 16 })).toBeUndefined();
    expect(nextPickerPage({ page: 1, pageSize: 8, total: 3 })).toBeUndefined();
    expect(nextPickerPage({ page: 1, pageSize: 8, total: 0 })).toBeUndefined();
  });

  it("returns undefined for a page past the end", () => {
    expect(nextPickerPage({ page: 5, pageSize: 8, total: 10 })).toBeUndefined();
  });
});

describe("pagedPicker", () => {
  const query = (over: Partial<Parameters<typeof pagedPicker<number>>[0]> = {}) => ({
    data: undefined,
    error: null,
    isPending: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingNextPage: false,
    ...over,
  });

  it("has no items until the first page is in, and passes the pending state", () => {
    const paged = pagedPicker(query({ isPending: true }));
    expect(paged.items).toBeUndefined();
    expect(paged.props).toMatchObject({ loadError: null, isPending: true, hasMore: false, isLoadingMore: false });
  });

  it("joins every loaded page in order", () => {
    const paged = pagedPicker(query({ data: { pages: [{ items: [1, 2] }, { items: [3] }] } }));
    expect(paged.items).toEqual([1, 2, 3]);
  });

  it("gives an empty list for an empty first page", () => {
    expect(pagedPicker(query({ data: { pages: [{ items: [] }] } })).items).toEqual([]);
  });

  it("passes the error, more pages and the next page on its way", () => {
    const error = new Error("No access");
    const paged = pagedPicker(query({ error, hasNextPage: true, isFetchingNextPage: true }));
    expect(paged.props).toMatchObject({ loadError: error, hasMore: true, isLoadingMore: true });
  });

  it("asks for the next page on load more", () => {
    const fetchNextPage = vi.fn();
    pagedPicker(query({ fetchNextPage, hasNextPage: true })).props.onLoadMore();
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });
});

describe("useSettledSearch", () => {
  it("settles the trimmed text 250 ms after the last keystroke", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledSearch());
    act(() => result.current.setTyped("  dee"));
    act(() => vi.advanceTimersByTime(100));
    act(() => result.current.setTyped("  deepa "));
    act(() => vi.advanceTimersByTime(249));
    expect(result.current.q).toBe("");
    expect(result.current.typed).toBe("  deepa ");
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.q).toBe("deepa");
  });
});

describe("OptionPicker as a drop-down (T-2454)", () => {
  it("is closed to begin with: the field shows the placeholder and no matches", () => {
    renderPicker({}, { open: false });
    const field = screen.getByRole("combobox", { name: /Client/ });
    expect(field.textContent).toContain("Search");
    expect(field.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("opens on a click with the search box and the matches under the field", () => {
    renderPicker({}, { open: false });
    fireEvent.click(screen.getByRole("combobox", { name: /Client/ }));
    expect(screen.getByRole("searchbox", { name: "Search Client" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Client matches" })).toBeTruthy();
    // An open drop-down hides the rest of the page from the accessibility tree, the field included.
    expect(screen.getByRole("combobox", { name: /Client/, hidden: true }).getAttribute("aria-expanded")).toBe("true");
  });

  it("shows the chosen option on the field, and marks it in the list", () => {
    renderPicker({ selected: deepa });
    expect(pickerText()).toContain("Deepa Traders");
    expect(pickerText()).toContain("Retail · Pune");
    expect(screen.getByRole("button", { name: /Deepa Traders/, hidden: true, pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Deepa Foods/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("choosing a match selects it and closes the drop-down", () => {
    const { onSelect, onType } = renderPicker();
    fireEvent.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    expect(onSelect).toHaveBeenCalledWith(other);
    expect(screen.queryByRole("searchbox")).toBeNull();
    // The search text is cleared on close, so the next open lists everything again.
    expect(onType).toHaveBeenCalledWith("");
  });

  it("passes typing to onType and keeps Enter from submitting the form", () => {
    const { onType } = renderPicker();
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "dee" } });
    expect(onType).toHaveBeenCalledWith("dee");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    box.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it("Enter in the search box takes the first match", () => {
    const { onSelect } = renderPicker();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(deepa);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("Enter with no matches selects nothing and keeps it open", () => {
    const { onSelect } = renderPicker({ options: [] });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("searchbox")).toBeTruthy();
  });

  it("Down from the search box moves into the matches, and Up and Down walk them, stopping at both ends", () => {
    renderPicker();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "ArrowDown" });
    const traders = screen.getByRole("button", { name: /Deepa Traders/ });
    const foods = screen.getByRole("button", { name: /Deepa Foods/ });
    expect(document.activeElement).toBe(traders);
    fireEvent.keyDown(traders, { key: "ArrowUp" });
    expect(document.activeElement).toBe(traders);
    fireEvent.keyDown(traders, { key: "ArrowDown" });
    expect(document.activeElement).toBe(foods);
    fireEvent.keyDown(foods, { key: "ArrowDown" });
    expect(document.activeElement).toBe(foods);
    fireEvent.keyDown(foods, { key: "ArrowUp" });
    expect(document.activeElement).toBe(traders);
  });

  it("other keys on a match do nothing", () => {
    renderPicker();
    const traders = screen.getByRole("button", { name: /Deepa Traders/ });
    traders.focus();
    fireEvent.keyDown(traders, { key: "a" });
    expect(document.activeElement).toBe(traders);
  });

  it("Escape closes it and clears the search text", () => {
    const { onType } = renderPicker();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(onType).toHaveBeenCalledWith("");
  });

  it("names the chosen value when the loaded page doesn't hold it", () => {
    const far: PickerOption = { id: "c999", title: "Deepa Logistics", detail: "Transport · Chennai" };
    renderPicker({ selected: far });
    expect(pickerText()).toContain("Deepa Logistics");
    expect(pickerText()).toContain("Transport · Chennai");
  });

  it("names the chosen value while the list is empty or still loading", () => {
    const { rerender } = renderPicker({ selected: deepa, options: [] });
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
    expect(pickerText()).toContain("Deepa Traders");
    rerender(
      <OptionPicker id="clientId" label="Client" placeholder="Search" selected={deepa} onSelect={vi.fn()} typed="" onType={vi.fn()} loadError={null} isPending options={undefined} emptyHint="Nothing matches." />,
    );
    expect(pickerText()).toContain("Deepa Traders");
  });

  it("shows skeletons while the first page loads", () => {
    renderPicker({ isPending: true, options: undefined });
    expect(document.querySelectorAll("[data-slot='skeleton']").length).toBe(2);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the empty hint when nothing matches", () => {
    renderPicker({ options: [] });
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows the API's sentence when loading fails, over the options", () => {
    renderPicker({ loadError: new ApiError(403, ["You can't list clients."]) });
    expect(screen.getByText("You can't list clients.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("marks the field invalid and shows the error sentence", () => {
    renderPicker({ error: "Choose the client." }, { open: false });
    expect(screen.getByRole("combobox", { name: /Client/ }).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Choose the client.")).toBeTruthy();
  });
});

describe("OptionPicker paging", () => {
  it("offers Show more only when there are more rows and a loader", () => {
    const onLoadMore = vi.fn();
    const { rerender } = renderPicker({ hasMore: false, onLoadMore });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    rerender(
      <OptionPicker id="clientId" label="Client" placeholder="Search" selected={null} onSelect={vi.fn()} typed="" onType={vi.fn()} loadError={null} isPending={false} options={[deepa]} emptyHint="x" hasMore />,
    );
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("loads the next page on Show more", () => {
    const onLoadMore = vi.fn();
    renderPicker({ hasMore: true, onLoadMore });
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("still offers the next page when every loaded row was left out, and the empty hint only on the last page (T-2444b)", () => {
    const onLoadMore = vi.fn();
    renderPicker({ options: [], hasMore: true, onLoadMore, emptyHint: "No client matches." });
    expect(screen.queryByText("No client matches.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    cleanup();
    renderPicker({ options: [], hasMore: false, onLoadMore, emptyHint: "No client matches." });
    expect(screen.getByText("No client matches.")).toBeTruthy();
  });

  it("disables Show more while the next page loads", () => {
    renderPicker({ hasMore: true, onLoadMore: vi.fn(), isLoadingMore: true });
    const button = screen.getByRole("button", { name: "Loading more…" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("loads the next page when the end of the list scrolls into view", () => {
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const onLoadMore = vi.fn();
    renderPicker({ hasMore: true, onLoadMore });
    const observer = FakeObserver.instances.at(-1);
    expect(observer?.observed[0]).toBe(screen.getByRole("button", { name: "Show more" }));
    act(() => observer?.fire(false));
    expect(onLoadMore).not.toHaveBeenCalled();
    act(() => observer?.fire(true));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("does not watch the end while a page loads, and stops watching on the last page", () => {
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const onLoadMore = vi.fn();
    const { rerender } = renderPicker({ hasMore: true, onLoadMore, isLoadingMore: true });
    expect(FakeObserver.instances).toHaveLength(0);
    rerender(
      <OptionPicker id="clientId" label="Client" placeholder="Search" selected={null} onSelect={vi.fn()} typed="" onType={vi.fn()} loadError={null} isPending={false} options={[deepa]} emptyHint="x" hasMore onLoadMore={onLoadMore} />,
    );
    const observer = FakeObserver.instances.at(-1);
    expect(observer).toBeDefined();
    rerender(
      <OptionPicker id="clientId" label="Client" placeholder="Search" selected={null} onSelect={vi.fn()} typed="" onType={vi.fn()} loadError={null} isPending={false} options={[deepa]} emptyHint="x" hasMore={false} onLoadMore={onLoadMore} />,
    );
    expect(observer?.disconnected).toBe(true);
  });

  it("still loads on Show more without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const onLoadMore = vi.fn();
    renderPicker({ hasMore: true, onLoadMore });
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
