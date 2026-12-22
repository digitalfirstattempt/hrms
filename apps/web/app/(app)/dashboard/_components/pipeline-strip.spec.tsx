// @vitest-environment jsdom
import { STAGE_LABEL, STAGES, type Role, type Stage } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PipelineStrip } from "./pipeline-strip";

const mocks = vi.hoisted(() => ({ role: "BOSS" as Role, useDashboard: vi.fn() }));
vi.mock("./queries", () => ({ useDashboard: mocks.useDashboard }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: Stage) => STAGE_LABEL[stage] }));

afterEach(cleanup);

type Row = { stage: Stage; count: number };
const ALL_STAGES: Row[] = STAGES.map((stage, i) => ({ stage, count: i * 3 }));

/** `data` is the whole `GET /dashboard` answer the hook holds: `{}` is a role the API sends no pipeline. */
function show(role: Role, data: { pipeline?: Row[] } | undefined = { pipeline: ALL_STAGES }) {
  mocks.role = role;
  mocks.useDashboard.mockReturnValue({ data });
  render(<PipelineStrip />);
}

/** The step items; the chevrons between them are hidden from the accessibility tree. */
const steps = () => screen.getAllByRole("listitem");
const chevrons = () => document.querySelectorAll('li[aria-hidden="true"]');

describe("PipelineStrip", () => {
  it("says a step counts candidates and Selected counts applications (T-2508)", () => {
    show("BOSS");
    expect(screen.getByText(/counts a candidate once; .+ counts applications\./)).toBeTruthy();
  });

  it("shows the heading and one line of help", () => {
    show("BOSS");
    expect(screen.getByRole("heading", { name: "How work flows" })).toBeTruthy();
    expect(screen.getByText("A candidate moves through these steps. Open a step to see who is in it.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "How work flows" })).toBeTruthy();
  });

  it("numbers every stage from 1 in order, with its name and count", () => {
    show("BOSS");
    const items = steps();
    expect(items).toHaveLength(STAGES.length);
    expect(chevrons()).toHaveLength(STAGES.length - 1);
    STAGES.forEach((stage, i) => {
      expect(items[i]!.textContent).toBe(`Step ${i + 1}${STAGE_LABEL[stage]}${i * 3}`);
    });
  });

  it("links each step to the page that lists its stage for a role that can open them all", () => {
    show("TL");
    const href = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href(/Interested/)).toBe("/candidates?stage=INTERESTED");
    expect(href(/CV submitted/)).toBe("/candidates?stage=CV_SUBMITTED");
    expect(href(/Screening/)).toBe("/candidates?stage=SCREENING");
    expect(href(/Interview scheduled/)).toBe("/candidates?stage=INTERVIEW_SCHEDULED");
    expect(href(/Interview completed/)).toBe("/candidates?stage=INTERVIEW_COMPLETED");
    expect(href(/Selected/)).toBe("/candidates/selected");
    expect(href(/Joined/)).toBe("/candidates?stage=JOINED");
    expect(href(/Dropped/)).toBe("/candidates?stage=DROPPED");
    expect(screen.getAllByRole("link")).toHaveLength(STAGES.length);
  });

  it("keeps every step as plain text when the role cannot open its page", () => {
    show("ACCOUNTS");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    const first = steps()[0]!;
    expect(within(first).getByText("Interested")).toBeTruthy();
    expect(within(first).getByText("0")).toBeTruthy();
    expect(steps()).toHaveLength(STAGES.length);
  });

  it("gives a Recruiter a link for every step", () => {
    show("RECRUITER");
    expect(screen.getByRole("link", { name: /Joined/ }).getAttribute("href")).toBe("/candidates?stage=JOINED");
    expect(screen.getByRole("link", { name: /Selected/ }).getAttribute("href")).toBe("/candidates/selected");
    expect(screen.getAllByRole("link")).toHaveLength(STAGES.length);
  });

  it("numbers by position when the API sends fewer stages", () => {
    show("BOSS", {
      pipeline: [
        { stage: "SELECTED", count: 4 },
        { stage: "JOINED", count: 1 },
      ],
    });
    const items = steps();
    expect(items.map((li) => li.textContent)).toEqual(["Step 1Selected4", "Step 2Joined1"]);
    expect(chevrons()).toHaveLength(1);
  });

  it("makes each link keyboard focusable with a visible focus ring", () => {
    show("BOSS");
    const link = screen.getByRole("link", { name: /Joined/ });
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(link.className).toContain("focus-visible:outline-ring");
  });

  it("scrolls sideways inside the step row only", () => {
    show("BOSS");
    expect(screen.getByRole("list").className).toContain("overflow-x-auto");
    expect(screen.getByRole("region", { name: "How work flows" }).className).not.toContain("overflow-x-auto");
  });

  it("contains its screen-reader text, so absolute text cannot widen the page (T-2395)", () => {
    show("BOSS");
    const row = screen.getByRole("list");
    expect(row.querySelectorAll(".sr-only").length).toBe(STAGES.length);
    // An absolute child escapes a scroll container that is not its containing block.
    expect(row.className.split(" ")).toContain("relative");
  });

  it("renders nothing for a role the API sends no pipeline", () => {
    show("ACCOUNTS", {});
    expect(screen.queryByRole("heading", { name: "How work flows" })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("renders nothing while the dashboard is loading", () => {
    mocks.role = "BOSS";
    mocks.useDashboard.mockReturnValue({ data: undefined });
    render(<PipelineStrip />);
    expect(screen.queryByRole("heading", { name: "How work flows" })).toBeNull();
  });

  it("shows the heading with no steps for an empty pipeline", () => {
    show("BOSS", { pipeline: [] });
    expect(screen.getByRole("heading", { name: "How work flows" })).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});
