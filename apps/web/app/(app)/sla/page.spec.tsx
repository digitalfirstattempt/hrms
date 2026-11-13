// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/sla-view", () => ({ SlaView: () => <div>sla view</div> }));

afterEach(cleanup);

describe("sla page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("sla view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/sla/i);
  });
});
