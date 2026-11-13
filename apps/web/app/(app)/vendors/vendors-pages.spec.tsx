// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BroadcastsPage from "./broadcasts/page";
import OnboardingPage from "./onboarding/page";
import VendorsPage, { metadata as vendorsMetadata } from "./page";
import PerformancePage from "./performance/page";
import StatementPage from "./statement/page";
import TicketsPage from "./tickets/page";

vi.mock("./_components/vendors-view", () => ({ VendorsView: () => <p>vendors view</p> }));
vi.mock("./_components/broadcasts-view", () => ({ BroadcastsView: () => <p>broadcasts view</p> }));
vi.mock("./_components/onboarding-view", () => ({ OnboardingView: () => <p>onboarding view</p> }));
vi.mock("./_components/performance-view", () => ({ PerformanceView: () => <p>performance view</p> }));
vi.mock("./_components/statement-view", () => ({ StatementView: () => <p>statement view</p> }));
vi.mock("./_components/tickets-view", () => ({ TicketsView: () => <p>tickets view</p> }));

// The real helper reads the nav item and pulls in the API client; the page only has to pass its own slug.
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: `module ${slug}` }) }));

afterEach(cleanup);

describe("the Vendors pages", () => {
  it.each([
    ["the list", VendorsPage, "vendors view"],
    ["broadcasts", BroadcastsPage, "broadcasts view"],
    ["onboarding", OnboardingPage, "onboarding view"],
    ["performance", PerformancePage, "performance view"],
    ["the statement", StatementPage, "statement view"],
    ["tickets", TicketsPage, "tickets view"],
  ])("renders %s", (_name, Page, text) => {
    render(<Page />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("titles the list page with the vendors slug", () => {
    expect(vendorsMetadata.title).toBe("module vendors");
  });
});
