// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoicesViewSwitch } from "./view-switch";

const mocks = vi.hoisted(() => ({ canExport: true }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "ACCOUNTS" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => mocks.canExport }));
vi.mock("next/navigation", () => ({ usePathname: () => "/invoices" }));

beforeEach(() => {
  installDomPolyfills();
  mocks.canExport = true;
});
afterEach(cleanup);

describe("InvoicesViewSwitch", () => {
  it("lists the Accounting export view when the export is allowed", () => {
    render(<InvoicesViewSwitch current="list" />);
    expect(screen.getByText("Accounting export")).toBeTruthy();
  });

  it("hides the Accounting export view when the export is not allowed", () => {
    mocks.canExport = false;
    render(<InvoicesViewSwitch current="list" />);
    expect(screen.queryByText("Accounting export")).toBeNull();
    expect(screen.getByText("Invoices")).toBeTruthy();
  });
});
