// @vitest-environment jsdom
import { canAccess, DEFAULT_PAGE_SIZE, NAV, STAGES, type Role, type Stage } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementPipelineView } from "./requirement-pipeline-view";

const q = vi.hoisted(() => ({ useRequirement: vi.fn(), useRequirementPipeline: vi.fn() }));
const me = vi.hoisted(() => ({ role: "BOSS" as Role }));
const url = vi.hoisted(() => ({ params: new URLSearchParams(), setParams: vi.fn() }));
const clamp = vi.hoisted(() => ({ onPage: undefined as undefined | ((p: number) => void) }));
vi.mock("./queries", () => q);
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: me.role }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => `Stage ${stage}` }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: url.params, page: Number(url.params.get("page")) || 1, setParams: url.setParams }),
}));
vi.mock("@/lib/pagination", () => ({
  useClampPage: (_d: unknown, onPage: (p: number) => void) => {
    clamp.onPage = onPage;
  },
}));

const requirement = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    code: 7,
    title: "Support executive",
    status: "OPEN",
    priority: "HIGH",
    openings: 4,
    location: "Pune",
    feePaise: 2500000,
    archivedAt: null,
    archivedBy: null,
    client: { id: "c1", name: "Deepa Textiles" },
    assignments: [],
    ...over,
  }) as unknown as Requirement;

const item = (id: string, stage: Stage, over: Record<string, unknown> = {}) => ({
  id,
  stage,
  stageSince: new Date(Date.now() - 2 * 86400000).toISOString(),
  selectedAt: null,
  joining: null,
  billing: null,
  interviews: [],
  owner: { id: "u2", name: "Deepa Recruiter" },
  candidate: { id: `cand-${id}`, code: 12, name: `Deepa ${id}`, currentCompany: "Deepa Textiles" },
  ...over,
});

const stages = (totals: Partial<Record<Stage, number>> = {}) => STAGES.map((stage) => ({ stage, total: totals[stage] ?? 0 }));

const pipeline = (items: unknown[], totals: Partial<Record<Stage, number>>, over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, stages: stages(totals), ...over },
  error: null,
  isPending: false,
  isFetching: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  me.role = "BOSS";
  url.params = new URLSearchParams();
  q.useRequirement.mockReturnValue({ data: requirement(), error: null });
  q.useRequirementPipeline.mockReturnValue(pipeline([], {}));
});
afterEach(cleanup);

describe("RequirementPipelineView header and states", () => {
  it("shows a loading state with a way back", () => {
    q.useRequirement.mockReturnValue({ data: undefined, error: null });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByRole("heading", { name: "Requirement" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Requirements/ }).getAttribute("href")).toBe("/requirements");
  });

  it("shows the API's sentence when the requirement cannot load", () => {
    q.useRequirement.mockReturnValue({ data: undefined, error: new ApiError(404, ["Requirement not found."]) });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("Requirement not found.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Requirements/ })).toBeTruthy();
  });

  it("titles the page with the requirement, its code, client and location", () => {
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByRole("heading", { name: "Support executive" })).toBeTruthy();
    expect(screen.getByText("REQ-0007 · Deepa Textiles · Pune")).toBeTruthy();
    expect(q.useRequirement).toHaveBeenCalledWith("r1");
  });

  it("leaves a missing location out of the subtitle", () => {
    q.useRequirement.mockReturnValue({ data: requirement({ location: null }), error: null });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("REQ-0007 · Deepa Textiles")).toBeTruthy();
  });

  it("shows Accounts No access and loads nothing, because NAV closes the module to that role", () => {
    const item = NAV.flatMap((section) => section.items).find((entry) => entry.slug === "requirements");
    expect(item && canAccess("ACCOUNTS", item)).toBe(false);
    me.role = "ACCOUNTS";
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(q.useRequirement).not.toHaveBeenCalled();
    expect(q.useRequirementPipeline).not.toHaveBeenCalled();
  });
});

describe("RequirementPipelineView summary", () => {
  it("prints status, priority, openings, recruiters and the fee for the Owner", () => {
    render(<RequirementPipelineView id="r1" />);
    const summary = screen.getByRole("region", { name: "Requirement summary" });
    expect(within(summary).getByText("Open")).toBeTruthy();
    expect(within(summary).getByText("High")).toBeTruthy();
    expect(within(summary).getByText("4")).toBeTruthy();
    expect(within(summary).getByText("No one yet")).toBeTruthy();
    expect(within(summary).getByText("Fee")).toBeTruthy();
  });

  it("lists recruiters, marking the caller, and shows Client's fee for no own fee", () => {
    const a = (id: string, name: string) => ({ user: { id, name } });
    q.useRequirement.mockReturnValue({ data: requirement({ feePaise: null, assignments: [a("me", "Deepa Owner"), a("u2", "Deepa Two")] }), error: null });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("Deepa Owner (you), Deepa Two")).toBeTruthy();
    expect(screen.getByText("Client's fee")).toBeTruthy();
  });

  it("hides the fee from a Recruiter", () => {
    me.role = "RECRUITER";
    render(<RequirementPipelineView id="r1" />);
    expect(screen.queryByText("Fee")).toBeNull();
  });

  it("says who archived it, or leaves the name out when unknown", () => {
    q.useRequirement.mockReturnValue({ data: requirement({ archivedAt: "2026-11-05T10:00:00.000Z", archivedBy: { id: "u1", name: "Deepa Owner" } }), error: null });
    const view = render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText(/Archived on .* by Deepa Owner\. Its candidates stay here for reference\./)).toBeTruthy();
    view.unmount();
    q.useRequirement.mockReturnValue({ data: requirement({ archivedAt: "2026-11-05T10:00:00.000Z" }), error: null });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText(/Archived on [^b]*\. Its candidates stay/)).toBeTruthy();
  });
});

describe("RequirementPipelineView candidates", () => {
  it("shows a loading skeleton", () => {
    q.useRequirementPipeline.mockReturnValue({ data: undefined, error: null, isPending: true, isFetching: true });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.queryByRole("group", { name: "Filter by stage" })).toBeNull();
  });

  it("shows the API's sentence when the candidates cannot load", () => {
    q.useRequirementPipeline.mockReturnValue({ data: undefined, error: new ApiError(500, ["The server is down."]), isPending: false, isFetching: false });
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("The server is down.")).toBeTruthy();
  });

  it("explains an empty pipeline", () => {
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("No candidates yet")).toBeTruthy();
    expect(screen.getByText(/Put a candidate forward for this requirement/)).toBeTruthy();
  });

  it("asks for all stages on page 1 by default", () => {
    render(<RequirementPipelineView id="r1" />);
    expect(q.useRequirementPipeline).toHaveBeenCalledWith("r1", undefined, 1);
  });

  it("reads the stage and page from the URL, ignoring an unknown stage", () => {
    url.params = new URLSearchParams(`stage=${STAGES[2]}&page=2`);
    render(<RequirementPipelineView id="r1" />);
    expect(q.useRequirementPipeline).toHaveBeenCalledWith("r1", STAGES[2], 2);
    cleanup();
    url.params = new URLSearchParams("stage=BOGUS");
    render(<RequirementPipelineView id="r1" />);
    expect(q.useRequirementPipeline).toHaveBeenLastCalledWith("r1", undefined, 1);
  });

  it("explains an empty chosen stage", () => {
    url.params = new URLSearchParams(`stage=${STAGES[1]}`);
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText(`No candidates at Stage ${STAGES[1]}`)).toBeTruthy();
    expect(screen.getByText("Choose another stage, or All.")).toBeTruthy();
  });

  it("draws a chip per stage with the API's counts, All first, and turns off an empty stage", () => {
    q.useRequirementPipeline.mockReturnValue(pipeline([item("a", STAGES[0])], { [STAGES[0]]: 3, [STAGES[1]]: 2 }));
    render(<RequirementPipelineView id="r1" />);
    const group = screen.getByRole("group", { name: "Filter by stage" });
    expect((within(group).getByRole("button", { name: /^All 5$/ }) as HTMLButtonElement).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: `Stage ${STAGES[0]} 3` })).toBeTruthy();
    expect((within(group).getByRole("button", { name: `Stage ${STAGES[2]} 0` }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(group).getAllByRole("button")).toHaveLength(STAGES.length + 1);
  });

  it("filters by a stage chip, and back to All, resetting the page", async () => {
    q.useRequirementPipeline.mockReturnValue(pipeline([item("a", STAGES[0])], { [STAGES[0]]: 3 }));
    const user = userEvent.setup();
    render(<RequirementPipelineView id="r1" />);
    await user.click(screen.getByRole("button", { name: `Stage ${STAGES[0]} 3` }));
    expect(url.setParams).toHaveBeenCalledWith({ stage: STAGES[0], page: null });
    await user.click(screen.getByRole("button", { name: /^All/ }));
    expect(url.setParams).toHaveBeenLastCalledWith({ stage: null, page: null });
  });

  it("keeps the chosen stage's chip pressed even when its count is zero", () => {
    url.params = new URLSearchParams(`stage=${STAGES[1]}`);
    render(<RequirementPipelineView id="r1" />);
    const chip = screen.getByRole("button", { name: `Stage ${STAGES[1]} 0` }) as HTMLButtonElement;
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.disabled).toBe(false);
  });

  it("groups rows under a heading wherever the stage changes", () => {
    q.useRequirementPipeline.mockReturnValue(
      pipeline([item("a", STAGES[0]), item("b", STAGES[0]), item("c", STAGES[1])], { [STAGES[0]]: 2, [STAGES[1]]: 1 }),
    );
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getAllByRole("listitem", { name: `Stage ${STAGES[0]}, 2 candidates` })).toHaveLength(1);
    expect(screen.getAllByRole("listitem", { name: `Stage ${STAGES[1]}, 1 candidates` })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Deepa a" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=cand-a");
  });

  it("shows a candidate's code, company, owner and time in stage", () => {
    q.useRequirementPipeline.mockReturnValue(pipeline([item("a", STAGES[0])], { [STAGES[0]]: 1 }));
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("CAND-0012")).toBeTruthy();
    expect(screen.getByText("CAND-0012").parentElement?.textContent).toBe("CAND-0012 · Deepa Textiles");
    expect(screen.getByText("Owner: Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("In stage: 2 days")).toBeTruthy();
  });

  it("marks the caller as owner and leaves out a missing company and an empty facts list", () => {
    q.useRequirementPipeline.mockReturnValue(
      pipeline([item("a", STAGES[0], { owner: { id: "me", name: "Deepa Owner" }, candidate: { id: "x", code: 1, name: "Deepa X", currentCompany: null } })], { [STAGES[0]]: 1 }),
    );
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("Owner: Deepa Owner (you)")).toBeTruthy();
    expect(screen.getByText("CAND-0001").parentElement?.textContent).toBe("CAND-0001");
    expect(screen.queryByText("Selected")).toBeNull();
  });

  it("lists interviews, selection, joining and the invoice for a role that sees billing", () => {
    q.useRequirementPipeline.mockReturnValue(
      pipeline(
        [
          item("a", STAGES[0], {
            interviews: [{ id: "i1", round: 2, status: "SCHEDULED", scheduledAt: "2026-11-10T10:00:00.000Z" }],
            selectedAt: "2026-11-11T10:00:00.000Z",
            joining: { joiningDate: "2026-12-01" },
            billing: { number: "INV-0001", feePaise: 2500000 },
          }),
        ],
        { [STAGES[0]]: 1 },
      ),
    );
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("Round 2")).toBeTruthy();
    expect(screen.getByText("Selected")).toBeTruthy();
    expect(screen.getByText("Joining")).toBeTruthy();
    expect(screen.getByText("Invoice")).toBeTruthy();
    expect(screen.getByText(/INV-0001/)).toBeTruthy();
  });

  it("does not show the invoice to a role that may not see billing", () => {
    me.role = "RECRUITER";
    q.useRequirementPipeline.mockReturnValue(pipeline([item("a", STAGES[0], { billing: { number: "INV-0001", feePaise: 100 } })], { [STAGES[0]]: 1 }));
    render(<RequirementPipelineView id="r1" />);
    expect(screen.queryByText("Invoice")).toBeNull();
  });

  it("pages and marks the list busy while the next page loads", async () => {
    q.useRequirementPipeline.mockReturnValue({ ...pipeline([item("a", STAGES[0])], { [STAGES[0]]: 60 }, { total: 60, page: 2 }), isFetching: true });
    url.params = new URLSearchParams("page=2");
    const user = userEvent.setup();
    const view = render(<RequirementPipelineView id="r1" />);
    expect(view.container.querySelector("[aria-busy=true]")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("sends a page past the end back through the clamp", () => {
    render(<RequirementPipelineView id="r1" />);
    act(() => clamp.onPage?.(3));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: "3" });
    act(() => clamp.onPage?.(1));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
