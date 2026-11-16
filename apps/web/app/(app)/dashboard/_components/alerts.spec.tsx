// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardAlerts } from "./alerts";

const hooks = vi.hoisted(() => ({ useDashboard: vi.fn() }));
vi.mock("./queries", () => ({ useDashboard: hooks.useDashboard }));

afterEach(cleanup);

const feeRevisions = (count: number, items?: { id: string; label: string; detail: string; href: string }[]) => ({
  kind: "FEE_REVISIONS_PENDING",
  label: "Fee revisions to decide",
  href: "/clients",
  count,
  ...(items && { items }),
});

function show(alerts: unknown[]) {
  hooks.useDashboard.mockReturnValue({ data: { alerts } });
  render(<DashboardAlerts />);
}

describe("DashboardAlerts", () => {
  it("shows the fee revision count as a link to the Clients page, with each client it lists opening its sheet", () => {
    show([
      feeRevisions(2, [
        { id: "r1", label: "Deepa Mills", detail: "Fee change from 12 Nov 2026", href: "/clients?open=c1" },
        { id: "r2", label: "Deepa Textiles", detail: "Fee change from 1 Dec 2026", href: "/clients?open=c2" },
      ]),
    ]);
    const card = screen.getByRole("link", { name: /Fee revisions to decide/ });
    expect(card.getAttribute("href")).toBe("/clients");
    expect(within(card).getByText("2")).toBeTruthy();
    const mills = screen.getByRole("link", { name: /Deepa Mills/ });
    expect(mills.getAttribute("href")).toBe("/clients?open=c1");
    expect(within(mills).getByText("Fee change from 12 Nov 2026")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Deepa Textiles/ }).getAttribute("href")).toBe("/clients?open=c2");
  });

  it("leaves the fee revision alert out at zero and says nothing waits", () => {
    show([feeRevisions(0)]);
    expect(screen.queryByRole("link", { name: /Fee revisions to decide/ })).toBeNull();
    expect(screen.getByText("Nothing is waiting for you.")).toBeTruthy();
  });

  it("renders nothing for a role the API sends no alerts", () => {
    show([]);
    expect(screen.queryByText("Alerts & notifications")).toBeNull();
  });
});
