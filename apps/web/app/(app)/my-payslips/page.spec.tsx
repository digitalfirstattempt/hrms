// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./_components/my-payslips-view", () => ({ MyPayslipsView: () => <div>my payslips view</div> }));

afterEach(cleanup);

describe("my payslips page", () => {
  it("renders the view and carries the module title", () => {
    render(<Page />);
    expect(screen.getByText("my payslips view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/payslips/i);
  });
});
