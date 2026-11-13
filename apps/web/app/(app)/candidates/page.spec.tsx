// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/candidates-view", () => ({ CandidatesView: () => <p>Candidates view</p> }));

afterEach(cleanup);

describe("Candidates page", () => {
  it("renders the view and carries the module's metadata", () => {
    render(<Page />);
    expect(screen.getByText("Candidates view")).toBeTruthy();
    expect(metadata.title).toBeTruthy();
    expect(JSON.stringify(metadata)).toContain("Candidates");
  });
});
