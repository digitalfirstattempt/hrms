// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientFormSheet } from "./client-form-sheet";

const mocks = vi.hoisted(() => ({ success: vi.fn(), saved: { id: "c1", name: "Deepa Textiles", feePaise: 2500000 } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "m1", role: "MANAGER" }) }));
vi.mock("./queries", () => {
  const mutation = () => ({
    mutate: (_: unknown, options: { onSuccess: (saved: unknown) => void }) => options.onSuccess(mocks.saved),
    error: null,
    isPending: false,
  });
  return {
  useCreateClient: mutation,
  useUpdateClient: mutation,
  useManagerOptions: () => ({ data: undefined }),
  useOnboardingOwnerOptions: () => ({ data: undefined }),
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.success.mockReset();
});
afterEach(cleanup);

describe("ClientFormSheet", () => {
  it("shows the sourcing fee kind with the short percent wording and aligned labels (T-2323)", () => {
    render(<ClientFormSheet client={null} open onOpenChange={() => undefined} onSaved={() => undefined} />);
    expect(screen.getByText("Sourcing fee as")).toBeTruthy();
    expect(screen.getByText("Fee worked out on")).toBeTruthy();
    expect(screen.queryByText(/Percent of monthly take-hom/)).toBeNull();
  });

  it("says a new client was added, never that its fee waits for approval (T-1677)", async () => {
    const user = userEvent.setup();
    render(<ClientFormSheet client={null} open onOpenChange={() => undefined} onSaved={() => undefined} />);
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Textiles");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(mocks.success).toHaveBeenCalledWith("Deepa Textiles added.");
  });
});
