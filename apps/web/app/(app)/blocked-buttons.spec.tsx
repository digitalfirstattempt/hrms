// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeesView } from "@/app/(app)/employees/_components/employees-view";
import { ExpensesView } from "@/app/(app)/expenses/_components/expenses-view";
import { LeadsView } from "@/app/(app)/leads/_components/leads-view";
import { TasksView } from "@/app/(app)/tasks/_components/tasks-view";
import { VendorsView } from "@/app/(app)/vendors/_components/vendors-view";

const mocks = vi.hoisted(() => ({ blocked: [] as string[], get: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: "MANAGER" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => !mocks.blocked.includes(`${m}.${a}`) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

beforeEach(() => {
  installDomPolyfills();
  mocks.blocked = [];
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({ data: path.includes("tree") ? [] : { items: [], total: 0, page: 1, pageSize: 20, totalAmountPaise: 0 }, response: { ok: true, status: 200 } }),
  );
});
afterEach(cleanup);

const show = (view: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{view}</QueryClientProvider>);
const controls = (name: string) => [...screen.queryAllByRole("button", { name }), ...screen.queryAllByRole("link", { name })];

/** A person whose "create" the Owner blocked sees no button for it (T-2136); the API refuses the call either way. */
describe("add buttons follow the person's permissions", () => {
  it.each([
    ["tasks.create", <TasksView key="t" />, ["Add task"]],
    ["leads.create", <LeadsView key="l" />, ["Add lead", "Import CSV"]],
    ["expenses.create", <ExpensesView key="e" />, ["Log expense"]],
    ["employees.create", <EmployeesView key="p" />, ["Add employee"]],
    ["vendors.create", <VendorsView key="v" />, ["Add vendor", "Drafts"]],
  ])("%s", async (action, view, names) => {
    show(view);
    for (const name of names) expect(controls(name).length, name).toBeGreaterThan(0);
    cleanup();
    mocks.blocked = [action];
    show(view);
    for (const name of names) expect(controls(name), name).toHaveLength(0);
  });
});
