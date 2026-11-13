// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import VendorPortalLayout from "./layout";
import Page, { metadata } from "./page";

vi.mock("@/components/shell/vendor-gate", () => ({ VendorGate: ({ children }: { children: React.ReactNode }) => <div data-testid="gate">{children}</div> }));
vi.mock("@/components/shell/vendor-shell", () => ({ VendorShell: ({ children }: { children: React.ReactNode }) => <div data-testid="shell">{children}</div> }));
vi.mock("./_components/vendor-home", () => ({ VendorHome: () => <p>vendor home</p> }));

afterEach(cleanup);

describe("the vendor portal route", () => {
  it("wraps every portal page in the vendor gate, then the vendor shell (never the staff shell)", () => {
    render(
      <VendorPortalLayout>
        <p>page body</p>
      </VendorPortalLayout>,
    );
    const gate = screen.getByTestId("gate");
    const shell = screen.getByTestId("shell");
    expect(gate.contains(shell)).toBe(true);
    expect(shell.textContent).toBe("page body");
  });

  it("renders the portal home with its own title", () => {
    render(<Page />);
    expect(screen.getByText("vendor home")).toBeTruthy();
    expect(metadata.title).toBe("Vendor portal");
  });
});
