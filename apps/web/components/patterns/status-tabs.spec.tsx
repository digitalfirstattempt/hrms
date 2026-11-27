// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StatusTabs, splitTabs, type StatusTab } from "./status-tabs";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/interviews",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

beforeEach(() => {
  installDomPolyfills();
  nav.search = "";
});
afterEach(cleanup);

const tabs = (n: number): StatusTab[] => Array.from({ length: n }, (_, i) => ({ value: `S${i + 1}`, label: `Status ${i + 1}`, count: i }));
const row = () => screen.getByRole("navigation", { name: "Lineup status" });
const tabLinks = () => within(row()).getAllByRole("link");

describe("splitTabs", () => {
  it("keeps everything at or under the limit", () => {
    expect(splitTabs([1, 2, 3], 3)).toEqual({ visible: [1, 2, 3], overflow: [] });
    expect(splitTabs([], 7)).toEqual({ visible: [], overflow: [] });
  });

  it("folds the rest past the limit", () => {
    expect(splitTabs([1, 2, 3, 4], 3)).toEqual({ visible: [1, 2, 3], overflow: [4] });
  });

  it("keeps at least one tab for a limit of 0 or less", () => {
    expect(splitTabs([1, 2], 0)).toEqual({ visible: [1], overflow: [2] });
    expect(splitTabs([1, 2], -3)).toEqual({ visible: [1], overflow: [2] });
  });
});

describe("StatusTabs", () => {
  it("puts All first, marks it current with no param, and links each tab to its value", () => {
    render(<StatusTabs label="Lineup status" tabs={tabs(2)} all={{ count: 10 }} />);
    const links = tabLinks();
    expect(links.map((l) => l.textContent)).toEqual(["All10", "Status 10", "Status 21"]);
    expect(links[0]!.getAttribute("aria-current")).toBe("page");
    expect(links[0]!.getAttribute("href")).toBe("/interviews");
    expect(links[1]!.getAttribute("href")).toBe("/interviews?status=S1");
  });

  it("marks the tab of the URL value current, and resets the page but keeps other params", () => {
    nav.search = "status=S2&page=3&q=Deepa";
    render(<StatusTabs label="Lineup status" tabs={tabs(2)} />);
    const links = tabLinks();
    expect(links.filter((l) => l.getAttribute("aria-current") === "page").map((l) => l.textContent)).toEqual(["Status 21"]);
    expect(links[0]!.getAttribute("href")).toBe("/interviews?q=Deepa");
    expect(links[1]!.getAttribute("href")).toBe("/interviews?status=S1&q=Deepa");
  });

  it("uses the given param and leaves All out when asked", () => {
    render(<StatusTabs label="Lineup status" tabs={tabs(1)} param="state" all={false} />);
    expect(tabLinks().map((l) => l.getAttribute("href"))).toEqual(["/interviews?state=S1"]);
  });

  it("shows no pill for an undefined count and a pill for 0", () => {
    render(<StatusTabs label="Lineup status" tabs={[{ value: "A", label: "Attended" }, { value: "B", label: "Booked", count: 0 }]} />);
    const [all, attended, booked] = tabLinks();
    expect(all!.textContent).toBe("All");
    expect(attended!.textContent).toBe("Attended");
    expect(booked!.textContent).toBe("Booked0");
  });

  it("paints a danger tab red with a warning icon", () => {
    render(<StatusTabs label="Lineup status" tabs={[{ value: "NO_SHOW", label: "No show", count: 3, danger: true }]} />);
    const link = screen.getByRole("link", { name: /No show/ });
    expect(link.className).toContain("text-danger");
    expect(link.querySelector("svg")).toBeTruthy();
  });

  it("shows 7 tabs by default and folds the rest into More +n", async () => {
    render(<StatusTabs label="Lineup status" tabs={tabs(8)} />);
    expect(tabLinks()).toHaveLength(7);
    const more = screen.getByRole("button", { name: /More \+2/ });
    await userEvent.setup().click(more);
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Status 76", "Status 87"]);
    expect(items[1]!.getAttribute("href")).toBe("/interviews?status=S8");
  });

  it("shows no More at exactly maxVisible tabs", () => {
    render(<StatusTabs label="Lineup status" tabs={tabs(3)} maxVisible={4} />);
    expect(tabLinks()).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
  });

  it("underlines More when the current tab is folded into it", () => {
    nav.search = "status=S5";
    render(<StatusTabs label="Lineup status" tabs={tabs(5)} maxVisible={3} />);
    const more = screen.getByRole("button", { name: /Status 5/ });
    expect(more.className).toContain("border-primary");
    expect(tabLinks().some((l) => l.getAttribute("aria-current") === "page")).toBe(false);
  });

  it("names the folded current tab with its count on the More trigger and marks it current (T-2386c)", () => {
    nav.search = "status=S5";
    render(<StatusTabs label="Lineup status" tabs={tabs(5)} maxVisible={3} />);
    const more = screen.getByRole("button", { name: /Status 5/ });
    expect(more.getAttribute("aria-current")).toBe("true");
    expect(more.textContent).toContain("Status 5");
    expect(more.textContent).toContain("4");
    expect(more.textContent).not.toContain("More +3");
    expect(more.textContent).toContain("more statuses");
  });

  it("keeps More +n, not current, while the current tab is in the row", () => {
    nav.search = "status=S1";
    render(<StatusTabs label="Lineup status" tabs={tabs(5)} maxVisible={3} />);
    const more = screen.getByRole("button", { name: /More \+3/ });
    expect(more.getAttribute("aria-current")).toBeNull();
    expect(more.className).not.toContain("border-primary");
  });

  it("moves focus with the arrow keys, Home and End, wrapping around", async () => {
    render(<StatusTabs label="Lineup status" tabs={tabs(2)} />);
    const user = userEvent.setup();
    const links = tabLinks();
    links[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(links[1]);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(links[2]);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(links[0]);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(links[2]);
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(links[0]);
  });

  it("opens the search icon into the search box and searches on Enter", async () => {
    const onSearch = vi.fn();
    render(<StatusTabs label="Lineup status" tabs={tabs(1)} search={{ value: "", onSearch, placeholder: "Search candidate", label: "Search lineups" }} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search lineups" }));
    const box = screen.getByRole("textbox", { name: "Search lineups" });
    expect(document.activeElement).toBe(box);
    await user.type(box, " Deepa {Enter}");
    expect(onSearch).toHaveBeenCalledWith("Deepa");
  });

  it("starts open with a set search and clears it on close", async () => {
    const onSearch = vi.fn();
    render(<StatusTabs label="Lineup status" tabs={tabs(1)} search={{ value: "Deepa", onSearch, placeholder: "Search", label: "Search lineups" }} />);
    expect((screen.getByRole("textbox", { name: "Search lineups" }) as HTMLInputElement).value).toBe("Deepa");
    await userEvent.setup().click(screen.getByRole("button", { name: "Close search" }));
    expect(onSearch).toHaveBeenCalledWith("");
    expect(screen.getByRole("button", { name: "Search lineups" })).toBeTruthy();
  });

  it("closes an empty search without a search call", async () => {
    const onSearch = vi.fn();
    render(<StatusTabs label="Lineup status" tabs={tabs(1)} search={{ value: "", onSearch, placeholder: "Search", label: "Search lineups" }} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search lineups" }));
    await user.click(screen.getByRole("button", { name: "Close search" }));
    expect(onSearch).not.toHaveBeenCalled();
  });
});
