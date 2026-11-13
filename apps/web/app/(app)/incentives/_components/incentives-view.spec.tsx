// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import Page from "../page";
import { IncentivesView } from "./incentives-view";

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  params: new URLSearchParams(),
  setParams: vi.fn(),
  sweep: { mutate: vi.fn(), isPending: false },
  nav: { overrideItem: false, overrideAccess: null as boolean | null },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("./queries", () => ({ useRefreshSweep: () => mocks.sweep }));
vi.mock("./incentives-tab", () => ({ IncentivesTab: ({ role }: { role: string }) => <div data-testid="incentives-tab">{role}</div> }));
vi.mock("./rules-tab", () => ({
  RulesTab: ({ adding, onAddingChange }: { adding: boolean; onAddingChange: (o: boolean) => void }) => (
    <div data-testid="rules-tab">
      {adding ? "sheet open" : "sheet closed"}
      <button onClick={() => onAddingChange(false)}>close adding</button>
    </div>
  ),
}));
vi.mock("@fa/shared", async (importOriginal) => {
  const real = await importOriginal<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (slug: string, role: never) => (mocks.nav.overrideItem ? undefined : real.findNavItem(slug, role)),
    canAccess: (role: never, item: never) => (mocks.nav.overrideAccess === null ? real.canAccess(role, item) : mocks.nav.overrideAccess),
  };
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  mocks.params = new URLSearchParams();
  mocks.sweep.isPending = false;
  mocks.nav.overrideItem = false;
  mocks.nav.overrideAccess = null;
});
afterEach(cleanup);

describe("IncentivesView", () => {
  it("renders nothing when the module is not in the role's nav", () => {
    mocks.nav.overrideItem = true;
    const { container } = render(<IncentivesView />);
    expect(container.textContent).toBe("");
  });

  it("says No access when the role may not open it", () => {
    mocks.nav.overrideAccess = false;
    render(<IncentivesView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/can't open/)).toBeTruthy();
  });

  it("gives the Owner both tabs, the Check for new button and the incentives list", () => {
    render(<IncentivesView />);
    expect(screen.getByRole("heading", { name: "Incentives" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Rules" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Check for new/ })).toBeTruthy();
    expect(screen.getByTestId("incentives-tab").textContent).toBe("BOSS");
    expect(screen.queryByRole("button", { name: /Add rule/ })).toBeNull();
  });

  it("gives a Recruiter only their list, under their own title, with no tabs or buttons", () => {
    mocks.role = "RECRUITER";
    mocks.params = new URLSearchParams("tab=rules");
    render(<IncentivesView />);
    expect(screen.getByRole("heading", { name: "My incentives" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button", { name: /Check for new/ })).toBeNull();
    expect(screen.getByTestId("incentives-tab")).toBeTruthy();
  });

  it("gives Accounts the list without approval controls or tabs", () => {
    mocks.role = "ACCOUNTS";
    render(<IncentivesView />);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button", { name: /Check for new/ })).toBeNull();
  });

  it("shows the Rules tab with an Add rule button that opens the sheet", () => {
    mocks.params = new URLSearchParams("tab=rules");
    render(<IncentivesView />);
    expect(screen.getByTestId("rules-tab").textContent).toContain("sheet closed");
    expect(screen.queryByRole("button", { name: /Check for new/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add rule/ }));
    expect(screen.getByTestId("rules-tab").textContent).toContain("sheet open");
    fireEvent.click(screen.getByRole("button", { name: "close adding" }));
    expect(screen.getByTestId("rules-tab").textContent).toContain("sheet closed");
  });

  it("switches tabs through the URL, clearing search, status and page", async () => {
    const user = userEvent.setup();
    render(<IncentivesView />);
    await user.click(screen.getByRole("tab", { name: "Rules" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "rules", page: null, q: null, status: null });
  });

  it("goes back to Incentives by dropping the tab from the URL", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("tab=rules");
    render(<IncentivesView />);
    await user.click(screen.getByRole("tab", { name: "Incentives" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: null, page: null, q: null, status: null });
  });
});

describe("Check for new", () => {
  const click = () => fireEvent.click(screen.getByRole("button", { name: /Check for new/ }));

  it("says how many were raised, one or many", () => {
    render(<IncentivesView />);
    click();
    const opts = mocks.sweep.mutate.mock.calls[0][1];
    opts.onSuccess({ raised: 1, noFee: 0 });
    expect(toast.success).toHaveBeenLastCalledWith("1 new incentive raised.");
    opts.onSuccess({ raised: 3, noFee: 0 });
    expect(toast.success).toHaveBeenLastCalledWith("3 new incentives raised.");
  });

  it("says nothing has matured when none were raised", () => {
    render(<IncentivesView />);
    click();
    mocks.sweep.mutate.mock.calls[0][1].onSuccess({ raised: 0, noFee: 0 });
    expect(toast.success).toHaveBeenCalledWith("Nothing new has matured.");
  });

  it("adds the joinings a percent rule could not price", () => {
    render(<IncentivesView />);
    click();
    const opts = mocks.sweep.mutate.mock.calls[0][1];
    opts.onSuccess({ raised: 2, noFee: 1 });
    expect(toast.success).toHaveBeenLastCalledWith("2 new incentives raised. 1 joining has no fee to work a percent from.");
    opts.onSuccess({ raised: 0, noFee: 4 });
    expect(toast.success).toHaveBeenLastCalledWith("Nothing new has matured. 4 joinings have no fee to work a percent from.");
  });

  it("toasts the API's sentence when the check fails", () => {
    render(<IncentivesView />);
    click();
    mocks.sweep.mutate.mock.calls[0][1].onError(new ApiError(500, ["The check failed."]));
    expect(toast.error).toHaveBeenCalledWith("The check failed.");
  });

  it("is disabled while it runs", () => {
    mocks.sweep.isPending = true;
    render(<IncentivesView />);
    expect((screen.getByRole("button", { name: /Check for new/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("incentives page", () => {
  it("renders the view inside the page", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Incentives" })).toBeTruthy();
  });
});
