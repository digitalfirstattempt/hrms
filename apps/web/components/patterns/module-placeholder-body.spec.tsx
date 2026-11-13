// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModulePlaceholderBody } from "./module-placeholder-body";

const mocks = vi.hoisted(() => ({ role: "RECRUITER" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));


afterEach(cleanup);

describe("ModulePlaceholderBody", () => {
  it("renders nothing for an unknown module", () => {
    mocks.role = "BOSS";
    const { container } = render(<ModulePlaceholderBody slug="no-such-module" />);
    expect(container.textContent).toBe("");
  });

  it("says Coming soon, with the module's title and purpose, to a role that can open it", () => {
    mocks.role = "BOSS";
    render(<ModulePlaceholderBody slug="clients" />);
    expect(screen.getByRole("heading", { name: "Clients" })).toBeTruthy();
    expect(screen.getByText("Coming soon")).toBeTruthy();
  });

  it("says No access, naming the role, to a role that cannot open it", () => {
    mocks.role = "RECRUITER";
    render(<ModulePlaceholderBody slug="invoices" />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Recruiter can't open/)).toBeTruthy();
    expect(screen.queryByText("Coming soon")).toBeNull();
  });
});
