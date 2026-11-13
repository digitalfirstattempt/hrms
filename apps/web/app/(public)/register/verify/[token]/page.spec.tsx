// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("../../_components/verify-card", () => ({ VerifyCard: ({ token }: { token: string }) => <div>Verify {token}</div> }));

afterEach(cleanup);

describe("verify page", () => {
  it("passes the link's token to the card", async () => {
    render(await Page({ params: Promise.resolve({ token: "tok-9" }) }));
    expect(screen.getByText("Verify tok-9")).toBeTruthy();
  });

  it("keeps the link out of search results and referrers", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });
});
