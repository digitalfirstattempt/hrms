// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ACCOUNTING_EXPORT_KIND_HINT, type PermissionAction, type PermissionModule, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AccountingExportView } from "./accounting-export-view";

const mocks = vi.hoisted(() => ({ role: "ACCOUNTS", perms: {} as Record<string, boolean>, mutate: vi.fn(), saveBlob: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("./queries", () => ({ useAccountingExport: () => ({ mutate: mocks.mutate, isPending: false }) }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
// A controllable answer per "module.action", falling back to the shared role default like the real hook.
vi.mock("@/lib/permissions", async () => {
  const { defaultPermission } = await import("@fa/shared");
  return {
    useCan: (module: PermissionModule, action: PermissionAction) =>
      mocks.perms[`${module}.${action}`] ?? defaultPermission(mocks.role as Role, module, action),
  };
});
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "ACCOUNTS";
  mocks.perms = {};
  mocks.mutate.mockReset();
  mocks.saveBlob.mockReset();
});
afterEach(cleanup);

describe("AccountingExportView", () => {
  it("names the billing disputes in its description and shows the sales hint by default", () => {
    render(<AccountingExportView />);
    expect(screen.getByText(/billing disputes as a CSV/)).toBeTruthy();
    expect(screen.getByText(ACCOUNTING_EXPORT_KIND_HINT.SALES)).toBeTruthy();
  });

  it("saves the file under the name the shared function gives", () => {
    render(<AccountingExportView />);
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    const [params, handlers] = mocks.mutate.mock.calls[0] as [{ kind: string; target: string; from: string; to: string }, { onSuccess: (blob: Blob) => void }];
    const blob = new Blob(["x"]);
    handlers.onSuccess(blob);
    expect(mocks.saveBlob).toHaveBeenCalledWith(blob, `sales-tally-${params.from}-to-${params.to}.csv`);
  });

  it("shows no access to a Manager, who cannot export for the books", () => {
    mocks.role = "MANAGER";
    render(<AccountingExportView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows the form to the Owner by default", () => {
    mocks.role = "BOSS";
    render(<AccountingExportView />);
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeTruthy();
  });

  it("shows the form to a TL who was granted the export", () => {
    mocks.role = "TL";
    mocks.perms = { "accounting.export": true };
    render(<AccountingExportView />);
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeTruthy();
  });

  it("shows no access to Accounts when the export is blocked for them", () => {
    mocks.perms = { "accounting.export": false };
    render(<AccountingExportView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Export CSV/ })).toBeNull();
  });
});
