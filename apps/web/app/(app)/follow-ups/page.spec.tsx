// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/follow-ups-view", () => ({ FollowUpsView: () => <div>follow-ups view</div> }));

afterEach(cleanup);

describe("follow-ups page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("follow-ups view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/follow-ups/i);
  });
});
