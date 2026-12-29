// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ReplacementCase } from "./queries";
import { ReplacementCasesTable } from "./replacement-cases-table";

const list = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "RECRUITER" }) }));
vi.mock("./queries", () => ({
  useReplacementCases: () => ({ data: { items: list.items, total: list.items.length, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false }),
  useEmailReplacementReminder: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./replacement-case-dialogs", () => ({ LinkReplacementDialog: () => null, CancelReplacementDialog: () => null }));
vi.mock("./replacement-emails-sheet", () => ({ ReplacementEmailsSheet: () => null }));
vi.mock("./replacement-liability", () => ({ ReplacementLiability: () => null }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

const row = (vendor: ReplacementCase["originalJoining"]["vendor"]) =>
  ({
    id: "case1",
    status: "OPEN",
    client: { id: "k", code: 1, name: "Deepa Logistics" },
    originalJoining: { id: "j1", joiningDate: "2026-11-02", candidate: { id: "c", code: 7, name: "Deepa Rao" }, recruiter: { id: "u", name: "Deepa R" }, vendor },
    replacementJoining: null,
    deadlineOn: "2026-12-10",
    daysLeft: 4,
    overdue: false,
    lastReminder: null,
    note: null,
  }) as unknown as ReplacementCase;

describe("ReplacementCasesTable: Owed by (T-2506)", () => {
  it("names the vendor and the recruiter of the dropped placement, in the column and folded under the candidate", () => {
    list.items = [row({ id: "v", code: 1, name: "Deepa Staffing" })];
    render(<ReplacementCasesTable page={1} setPage={() => undefined} />);
    expect(screen.getByRole("columnheader", { name: "Owed by" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Vendor Deepa Staffing · Recruiter Deepa R" })).toBeTruthy();
    expect(screen.getByText("Owed by Vendor Deepa Staffing · Recruiter Deepa R")).toBeTruthy();
  });

  it("names only the recruiter for own sourcing", () => {
    list.items = [row(null)];
    render(<ReplacementCasesTable page={1} setPage={() => undefined} />);
    expect(screen.getByRole("cell", { name: "Recruiter Deepa R" })).toBeTruthy();
    expect(screen.queryByText(/Vendor/)).toBeNull();
  });
});
