// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SubmissionTable, type SubmissionRow } from "./submission-table";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

const row = {
  id: "s1",
  stage: "SELECTED",
  status: null,
  rejectionReason: null,
  stageSince: "2026-11-20T10:00:00Z",
  candidate: { id: "c1", code: 7, name: "Deepa Rao", currentCompany: null, vendor: null },
  requirement: { id: "r1", code: 3, title: "Driver", client: { id: "k1", name: "Deepa Logistics" } },
  owner: { id: "u1", name: "Deepa" },
  createdAt: "2026-11-19T10:00:00Z",
  pendingRequest: null,
  joiningConfirmer: { id: "u1", name: "Deepa" },
  confirmsJoined: true,
  canMove: true,
  joiningDate: null,
} as unknown as SubmissionRow;

function show(rowActions?: boolean) {
  return render(
    <TooltipProvider>
      <SubmissionTable data={{ items: [row], total: 1, page: 1, pageSize: 20 }} isFetching={false} onPage={() => undefined} rowActions={rowActions} />
    </TooltipProvider>,
  );
}

describe("SubmissionTable", () => {
  it("shows the candidate as an entity cell: initials, linked name and code", () => {
    show();
    expect(screen.getByText("DR")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deepa Rao" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.getByText("CAND-0007")).toBeTruthy();
  });

  it("has no actions column unless asked (Partner applications)", () => {
    show();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(screen.queryByRole("link", { name: "View Deepa Rao" })).toBeNull();
  });

  it("adds a View action per row for Selected", () => {
    show(true);
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View Deepa Rao" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.queryByRole("button", { name: /Edit|Archive/ })).toBeNull();
  });
});
