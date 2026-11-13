// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/subscription-view", () => ({ SubscriptionView: () => <p>subscription view</p> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
afterEach(cleanup);

describe("Subscription page", () => {
  it("renders the subscription view and is titled for the module", () => {
    render(<Page />);
    expect(screen.getByText("subscription view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/Subscription/);
  });
});
