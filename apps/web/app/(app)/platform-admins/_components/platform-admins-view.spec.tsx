// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformAdminsView } from "./platform-admins-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const h = vi.hoisted(() => ({
  user: {} as Record<string, unknown>,
  setParams: vi.fn(),
  people: {} as Record<string, unknown>,
  changes: {} as Record<string, unknown>,
  setAdmin: undefined as unknown,
  changePages: [] as number[],
  noNav: false,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => ({
  usePlatformAdmins: () => h.people,
  usePlatformAdminChanges: (page: number) => {
    h.changePages.push(page);
    return h.changes;
  },
  useSetPlatformAdmin: () => h.setAdmin,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return { ...real, findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)) };
});

const me = { id: "u1", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const person = (over: Record<string, unknown> = {}) => ({ id: "u2", name: "Deepa", email: "deepa@example.com", platformAdmin: false, ...over });
const loaded = (items: unknown[]) => ({ data: { items }, error: null, refetch: vi.fn() });
const change = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  userName: "Deepa",
  granted: true,
  note: "Covers billing",
  actorName: "Asha",
  createdAt: "2026-11-12T19:00:00.000Z",
  ...over,
});
const changePage = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, error: null, refetch: vi.fn() });

let setAdmin: Mutation;
beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = me;
  h.noNav = false;
  h.changePages = [];
  h.people = loaded([person(), person({ id: "u1", name: "Asha", platformAdmin: true })]);
  h.changes = changePage([change()]);
  setAdmin = { mutate: vi.fn(), isPending: false, error: null };
  h.setAdmin = setAdmin;
});
afterEach(cleanup);

describe("PlatformAdminsView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<PlatformAdminsView />);
    expect(container.textContent).toBe("");
  });

  it("tells an ordinary Owner that only a platform admin can open it", () => {
    h.user = { id: "u9", role: "BOSS", agencyId: "other", platformAdmin: false };
    render(<PlatformAdminsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Only a platform admin can/)).toBeTruthy();
  });
});

describe("PlatformAdminsView people", () => {
  it("lists Owners with their admin badge, marks the signed-in person and offers Grant or Revoke", () => {
    render(<PlatformAdminsView />);
    expect(screen.getByText("Owner only")).toBeTruthy();
    expect(screen.getByText("Platform admin", { selector: "[data-slot=badge]" })).toBeTruthy();
    expect(screen.getByText("(you)")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Grant\s*platform admin for Deepa/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Revoke\s*platform admin for Asha/ })).toBeTruthy();
  });

  it("shows skeleton, error with retry, and the empty state", async () => {
    const user = userEvent.setup();
    h.people = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlatformAdminsView />);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    const refetch = vi.fn();
    h.people = { data: undefined, error: new ApiError(500, ["People are down."]), refetch };
    const second = render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
    second.unmount();
    h.people = loaded([]);
    render(<PlatformAdminsView />);
    expect(screen.getByText("No Owners found")).toBeTruthy();
  });

  it("grants with a trimmed note", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Grant\s*platform admin for Deepa/ }));
    expect(screen.getByText("Deepa will be able to run the platform across every agency.")).toBeTruthy();
    await user.type(screen.getByLabelText("Note"), "  Covers billing  ");
    await user.click(screen.getByRole("button", { name: "Grant" }));
    expect(setAdmin.mutate.mock.calls[0][0]).toEqual({ platformAdmin: true, note: "Covers billing" });
    setAdmin.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa is now a platform admin.");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("revokes with a null note when none is typed", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Revoke\s*platform admin for Asha/ }));
    expect(screen.getByText(/There must always be at least one platform admin/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    expect(setAdmin.mutate.mock.calls[0][0]).toEqual({ platformAdmin: false, note: null });
    setAdmin.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Asha is no longer a platform admin.");
  });

  it("cancels without calling the API", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Grant\s*platform admin for Deepa/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(setAdmin.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Grant\s*platform admin for Deepa/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's 409 and a saving state in the dialog", async () => {
    const user = userEvent.setup();
    setAdmin.error = new ApiError(409, ["Keep at least one platform admin."]);
    setAdmin.isPending = true;
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Revoke\s*platform admin for Asha/ }));
    expect(screen.getByText("Keep at least one platform admin.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PlatformAdminsView changes", () => {
  it("lists a grant with its note, who made it and when in India time", () => {
    render(<PlatformAdminsView />);
    expect(screen.getByText("was made a platform admin")).toBeTruthy();
    expect(screen.getByText("Covers billing")).toBeTruthy();
    expect(screen.getByText(/Asha · 13 Nov/)).toBeTruthy();
  });

  it("words a revoke, omits an empty note and names a removed actor", () => {
    h.changes = changePage([change({ granted: false, note: null, actorName: null })]);
    render(<PlatformAdminsView />);
    expect(screen.getByText("was removed as a platform admin")).toBeTruthy();
    expect(screen.queryByText("Covers billing")).toBeNull();
    expect(screen.getByText(/A removed person/)).toBeTruthy();
  });

  it("shows skeleton, error with retry and the empty state", async () => {
    const user = userEvent.setup();
    h.changes = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlatformAdminsView />);
    expect(screen.queryByText("was made a platform admin")).toBeNull();
    first.unmount();
    const refetch = vi.fn();
    h.changes = { data: undefined, error: new ApiError(500, ["Changes are down."]), refetch };
    const second = render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
    second.unmount();
    h.changes = changePage([]);
    render(<PlatformAdminsView />);
    expect(screen.getByText("No changes yet")).toBeTruthy();
  });

  it("pages through the URL", async () => {
    const user = userEvent.setup();
    h.changes = changePage([change()], 45);
    render(<PlatformAdminsView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});
