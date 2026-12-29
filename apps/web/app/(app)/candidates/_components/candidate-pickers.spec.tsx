// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, openPickers, pageOf, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { CandidateBulkReassign } from "./candidate-bulk-reassign";
import { CandidateMerge } from "./candidate-merge";
import { CandidateReassign } from "./candidate-reassign";
import type { Candidate } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", name: "Deepa Owner", role: "BOSS" }) }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const OPTIONS = "/candidates/{candidateId}/reassign-options";
const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, role: "RECRUITER" });
const candidate = (n: number) => ({ id: `c${n}`, code: n, name: `Deepa ${n}`, phone: "9876543210", email: null });

describe("Reassign pickers (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "New owner",
    path: OPTIONS,
    row: person,
    show: () => {
      renderWithQuery(<CandidateReassign candidateId="c1" name="Deepa" ownerName="Deepa Lead" />);
      fireEvent.click(screen.getByRole("button", { name: "Reassign" }));
    },
  });
});

describe("Bulk reassign picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "New owner",
    path: OPTIONS,
    row: person,
    show: () => renderWithQuery(<CandidateBulkReassign candidates={[candidate(1), candidate(2)] as unknown as Candidate[]} onOpenChange={vi.fn()} />),
  });
});

describe("Merge picker (T-2444b)", () => {
  const show = () => renderWithQuery(<CandidateMerge candidateId="c99" name="Deepa" archived={false} />);
  const others = { "/candidates/{candidateId}/merge-preview": () => new Promise(() => undefined) };
  itPagesAndSearches(api.GET, { label: "Duplicate record", path: "/candidates", row: candidate, show, others });

  it("never offers the record itself, and goes on to the next page when it was the only row", async () => {
    answerGets(api.GET, { ...others, "/candidates": (q) => apiOk(q.page === 2 ? pageOf([candidate(1)], 2, 9) : pageOf([candidate(99)], 1, 9)) });
    show();
    openPickers();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText(/^Deepa 1 /)).toBeTruthy();
    expect(screen.queryByText(/^Deepa 99/)).toBeNull();
  });
});
