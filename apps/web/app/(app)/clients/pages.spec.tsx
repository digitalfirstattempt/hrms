// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OnboardingPage, { metadata as onboardingMeta } from "./onboarding/page";
import ClientsPage, { metadata as clientsMeta } from "./page";
import RenewalsPage, { metadata as renewalsMeta } from "./renewals/page";

vi.mock("./_components/clients-view", () => ({ ClientsView: () => <p>clients view</p> }));
vi.mock("./_components/onboarding-view", () => ({ OnboardingView: () => <p>onboarding view</p> }));
vi.mock("./_components/renewals-view", () => ({ RenewalsView: () => <p>renewals view</p> }));
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug }) }));

afterEach(cleanup);

describe("Clients pages", () => {
  it("the list page renders its view below Suspense and exports the module metadata", () => {
    render(<ClientsPage />);
    expect(screen.getByText("clients view")).toBeTruthy();
    expect(clientsMeta).toEqual({ title: "clients" });
  });

  it("the onboarding page renders its view and a title", () => {
    render(<OnboardingPage />);
    expect(screen.getByText("onboarding view")).toBeTruthy();
    expect(onboardingMeta.title).toBe("Client onboarding");
  });

  it("the renewals page renders its view and a title", () => {
    render(<RenewalsPage />);
    expect(screen.getByText("renewals view")).toBeTruthy();
    expect(renewalsMeta.title).toBe("Renewals and rate escalation");
  });
});
