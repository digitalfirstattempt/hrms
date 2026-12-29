// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, openPickers, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { LinkReplacementDialog } from "./replacement-case-dialogs";
import type { ReplacementCase } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const row = { id: "rc1", client: { id: "c1", name: "Deepa Textiles" }, originalJoining: { id: "j99", candidate: { name: "Deepa Left" } } } as unknown as ReplacementCase;
const joining = (n: number) => ({ id: `j${n}`, joiningDate: "2026-11-03", submission: { candidate: { name: `Deepa ${n}`, code: n }, requirement: { client: { name: "Deepa Textiles" } } } });
const show = () => renderWithQuery(<LinkReplacementDialog row={row} onOpenChange={vi.fn()} />);

describe("LinkReplacementDialog picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "Replacement", path: "/joinings", row: joining, show, filters: { clientId: "c1", replacementChoice: true } });

  it("leaves the dropped joining out, and still offers the next page when it was the only row", async () => {
    answerGets(api.GET, { "/joinings": (q) => apiOk(q.page === 2 ? pageOf([joining(1)], 2, 9) : pageOf([joining(99)], 1, 9)) });
    show();
    openPickers();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Deepa 1")).toBeTruthy();
    expect(screen.queryByText("Deepa 99")).toBeNull();
    expect(queriesTo(api.GET, "/joinings")).toHaveLength(2);
  });
});
