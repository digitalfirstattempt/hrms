// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { Users } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { KpiStrip } from "./kpi-strip";
import { StatCard } from "./stat-card";

afterEach(cleanup);

const deltaLine = (container: HTMLElement) => container.querySelector("[data-direction]");

describe("StatCard", () => {
  it("sets a long amount smaller so a narrow tile never cuts it, and leaves values that wrap or fit alone (T-2507)", () => {
    render(
      <>
        <StatCard label="a" value="₹10,41,916.40" />
        <StatCard label="b" value="₹1,18,000" />
        <StatCard label="c" value="14 invoices · ₹3,43,332" />
      </>,
    );
    expect(screen.getByText("₹10,41,916.40").className).toContain("text-base");
    expect(screen.getByText("₹1,18,000").className).toContain("text-2xl");
    expect(screen.getByText(/14 invoices/).className).toContain("text-2xl");
  });

  it("drops the icon in a card too narrow for it and never cuts the label or hint to one line (T-2567)", () => {
    const { container } = render(<StatCard label="Pending outcome" value="3" hint="Time passed, no result yet" icon={Users} />);
    const icon = container.querySelector('[data-slot="stat-icon"]')!;
    expect(icon.className).toMatch(/\bhidden\b/);
    expect(icon.className).toContain("@[8rem]:flex");
    expect(icon.closest('[data-slot="card-content"]')!.className).toContain("@container");
    expect(screen.getByText("Time passed, no result yet").className).not.toContain("truncate");
  });

  it("keeps the old delta prop: +12% vs last month in green", () => {
    render(<StatCard label="Open requirements" value="48" delta={12} deltaLabel="vs last month" />);
    const line = screen.getByText(/12%/);
    expect(line.textContent).toBe("+12% vs last month");
    expect(line.className).toContain("text-success");
  });

  it("keeps the old negative delta in red", () => {
    render(<StatCard label="Interviews" value="9" delta={-4} />);
    expect(screen.getByText(/-4%/).className).toContain("text-danger");
  });

  it("draws the computed delta line up in green", () => {
    const { container } = render(<StatCard label="Lineups" value="126" current={126} previous={100.64} />);
    const line = deltaLine(container)!;
    expect(line.textContent).toBe("up 25.2% vs last month");
    expect(line.getAttribute("data-direction")).toBe("up");
    expect(line.className).toContain("text-success");
  });

  it("draws down in red and flat in grey with the given period", () => {
    const down = render(<StatCard label="A" value="9" current={9} previous={12} compareLabel="vs last week" />);
    expect(deltaLine(down.container)!.textContent).toBe("down 25% vs last week");
    expect(deltaLine(down.container)!.className).toContain("text-danger");
    cleanup();
    const flat = render(<StatCard label="B" value="14" current={14} previous={14} />);
    expect(deltaLine(flat.container)!.textContent).toBe("no change vs last month");
    expect(deltaLine(flat.container)!.className).toContain("text-muted-foreground");
  });

  it("shows no percentage when the previous number is 0", () => {
    const { container } = render(<StatCard label="New" value="5" current={5} previous={0} />);
    expect(deltaLine(container)!.textContent).toBe("up vs last month");
  });

  it("shows no delta line when a number is missing, while loading or on error", () => {
    const missing = render(<StatCard label="A" value="5" current={5} previous={null} />);
    expect(deltaLine(missing.container)).toBeNull();
    cleanup();
    const loading = render(<StatCard label="A" current={5} previous={4} />);
    expect(deltaLine(loading.container)).toBeNull();
    cleanup();
    const failed = render(<StatCard label="A" value="5" error current={5} previous={4} />);
    expect(deltaLine(failed.container)).toBeNull();
    expect(screen.getByText("Couldn’t load this number.")).toBeTruthy();
  });

  it("prefers the computed delta over the old delta prop", () => {
    const { container } = render(<StatCard label="A" value="5" delta={99} current={5} previous={4} />);
    expect(deltaLine(container)!.textContent).toBe("up 25% vs last month");
    expect(screen.queryByText(/99%/)).toBeNull();
  });

  it("shows the icon in a chip tinted by tone", () => {
    const { container } = render(<StatCard label="Lineups" value="1" icon={Users} tone="success" />);
    expect(container.querySelector('[data-slot="stat-icon"]')!.className).toContain("bg-success-soft");
  });

  it("makes the whole card one link without a secondary link", () => {
    render(<StatCard label="Lineups" value="1" href="/interviews" />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toBe("/interviews");
  });

  it("with a secondary link puts href on the value and never nests links", () => {
    const { container } = render(<StatCard label="Lineups" value="12" href="/interviews" secondary={{ label: "Show only these", href: "/interviews?status=X" }} />);
    expect(screen.getByRole("link", { name: "12" }).getAttribute("href")).toBe("/interviews");
    expect(screen.getByRole("link", { name: "Show only these" }).getAttribute("href")).toBe("/interviews?status=X");
    expect(container.querySelector("a a")).toBeNull();
  });

  it("hides the secondary link while loading", () => {
    render(<StatCard label="Lineups" secondary={{ label: "Show only these", href: "/x" }} />);
    expect(screen.queryByRole("link", { name: "Show only these" })).toBeNull();
  });
});

describe("KpiStrip", () => {
  it("groups its cards under a label in one row", () => {
    render(
      <KpiStrip label="Lineup numbers">
        <StatCard label="A" value="1" />
        <StatCard label="B" value="2" />
      </KpiStrip>,
    );
    const group = screen.getByRole("group", { name: "Lineup numbers" });
    expect(group.children).toHaveLength(2);
    expect(group.className).toContain("overflow-x-auto");
    expect(group.className).toContain("md:grid-flow-col");
  });
});
