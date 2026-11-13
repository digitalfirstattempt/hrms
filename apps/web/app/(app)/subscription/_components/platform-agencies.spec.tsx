// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformAgencies } from "./platform-agencies";

const mocks = vi.hoisted(() => ({ error: null as unknown, row: {} as Record<string, unknown> }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => {
  const step = () => ({ mutate: vi.fn(), reset: vi.fn(), error: mocks.error, isPending: false });
  return {
    usePlatformSubscriptions: () => ({ data: { items: [mocks.row], page: 1, pageSize: 20, total: 1 }, error: null, refetch: vi.fn(), isFetching: false }),
    usePlatformAccessStep: step,
    usePlatformPeriodStep: step,
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.error = new ApiError(409, ["This agency is already suspended."]);
  mocks.row = {
    agencyId: "a1",
    agencyName: "Deepa Staffing",
    planName: "Growth",
    status: "ACTIVE",
    currentPeriodEnd: "2026-12-01T00:00:00.000Z",
    access: "ACTIVE",
    suspendedByPlatform: false,
  };
});
afterEach(cleanup);

describe("PlatformAgencies dialogs show the API's refusal (T-1677)", () => {
  it("in the suspend dialog", async () => {
    const user = userEvent.setup();
    render(<PlatformAgencies />);
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    expect(within(screen.getByRole("dialog")).getByText("This agency is already suspended.")).toBeTruthy();
  });

  it("in the free days dialog", async () => {
    const user = userEvent.setup();
    render(<PlatformAgencies />);
    await user.click(screen.getByRole("button", { name: "Free days" }));
    expect(within(screen.getByRole("dialog")).getByText("This agency is already suspended.")).toBeTruthy();
  });
});
