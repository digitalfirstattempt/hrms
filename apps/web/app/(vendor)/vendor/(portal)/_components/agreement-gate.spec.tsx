// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isMain: true,
  agreement: {
    required: true,
    accepted: false,
    acceptedVersion: null as number | null,
    currentVersion: 2,
    state: "ACCEPTANCE_PENDING",
    body: "Deepa agreement text",
    effectiveFrom: "2026-11-10T00:00:00.000Z" as string | null,
  },
  mutate: vi.fn(),
}));

vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ isMain: mocks.isMain }) }));
vi.mock("./queries", () => ({
  usePortalAgreement: () => ({ data: mocks.agreement, error: null, isPending: false }),
  useAcceptAgreement: () => ({ mutate: mocks.mutate, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { AgreementGate } from "./agreement-gate";

beforeEach(() => {
  mocks.isMain = true;
  mocks.agreement.required = true;
  mocks.agreement.effectiveFrom = "2026-11-10T00:00:00.000Z";
  mocks.mutate.mockReset();
});
afterEach(cleanup);

const open = () =>
  render(
    <AgreementGate>
      <p>Portal home</p>
    </AgreementGate>,
  );

describe("AgreementGate", () => {
  it("shows the agreement, not the portal, with the box unchecked and Accept disabled", () => {
    open();
    expect(screen.getByText("Deepa agreement text")).toBeTruthy();
    expect(screen.queryByText("Portal home")).toBeNull();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "Accept and continue" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables Accept once ticked and sends the version in force", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Accept and continue" }));
    expect(mocks.mutate).toHaveBeenCalledWith(2, expect.anything());
  });

  it("shows the effective date and a download for the exact text", () => {
    open();
    expect(screen.getByText(/In force since 10 Nov 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Download this agreement/ })).toBeTruthy();
  });

  it("says the first version has no publish date", () => {
    mocks.agreement.effectiveFrom = null;
    open();
    expect(screen.getByText(/first version/)).toBeTruthy();
  });

  it("opens the portal when nothing is required", () => {
    mocks.agreement.required = false;
    open();
    expect(screen.getByText("Portal home")).toBeTruthy();
  });

  it("leaves a recruiter seat alone", () => {
    mocks.isMain = false;
    open();
    expect(screen.getByText("Portal home")).toBeTruthy();
    expect(screen.queryByText("Deepa agreement text")).toBeNull();
  });
});
