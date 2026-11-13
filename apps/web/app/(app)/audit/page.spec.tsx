// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/audit-view", () => ({ AuditView: () => <div>audit view</div> }));

afterEach(cleanup);

describe("audit page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("audit view")).toBeTruthy();
    expect(String(metadata.title)).toContain("Audit");
  });
});
