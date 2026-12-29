// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, openPickers, pageOf, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { AddSubmissionSheet } from "./add-submission-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", name: "Deepa Owner", role: "BOSS" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const candidate = (n: number) => ({ id: `c${n}`, code: n, name: `Deepa ${n}`, currentCompany: null });
const show = () => renderWithQuery(<AddSubmissionSheet open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
// Only the picker is under test: the reads that follow a choice stay on their way.
const waiting = () => new Promise(() => undefined);
const others = { "/candidates/{id}": waiting, "/submissions/duplicate-check": waiting };

describe("AddSubmissionSheet candidate picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "Candidate", path: "/candidates", row: candidate, show, others });

  it("leaves out candidates the caller may only read, and still offers the next page when a page holds no other", async () => {
    answerGets(api.GET, { ...others, "/candidates": (q) => apiOk(q.page === 2 ? pageOf([candidate(9)], 2, 9) : pageOf([1, 2, 3].map((n) => ({ ...candidate(n), canEdit: false })), 1, 9)) });
    show();
    openPickers();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Deepa 9")).toBeTruthy();
    expect(screen.queryByText("Deepa 1")).toBeNull();
  });
});
