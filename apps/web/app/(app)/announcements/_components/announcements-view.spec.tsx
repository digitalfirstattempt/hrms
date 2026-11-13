// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AnnouncementsView } from "./announcements-view";

const h = vi.hoisted(() => ({
  user: { id: "u1", role: "BOSS" } as { id: string; role: string },
  list: {} as Record<string, unknown>,
  params: new URLSearchParams(),
  page: 1,
  setParams: vi.fn(),
  noNav: false,
  noAccess: false,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: h.params, page: h.page, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => ({ useAnnouncements: () => h.list }));
vi.mock("./announcement-poll", () => ({ AnnouncementPoll: () => <div data-testid="poll" /> }));
vi.mock("./post-announcement-sheet", () => ({
  PostAnnouncementSheet: ({ open, audience }: { open: boolean; audience: string }) => (open ? <div data-testid="post-sheet">{audience}</div> : null),
}));
vi.mock("./archive-announcement-dialog", () => ({
  ArchiveAnnouncementDialog: ({ announcement, onOpenChange }: { announcement: { title: string } | null; onOpenChange: (o: boolean) => void }) =>
    announcement ? (
      <div data-testid="archive">
        {announcement.title}
        <button onClick={() => onOpenChange(false)}>close archive</button>
        <button onClick={() => onOpenChange(true)}>keep archive</button>
      </div>
    ) : null,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const post = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "Office closed",
  body: "Back on Monday",
  createdAt: "2026-11-12T19:00:00.000Z",
  createdBy: { id: "u1", name: "Deepa", role: "MANAGER" },
  poll: null,
  ...over,
});
const ready = (items: unknown[], total = items.length) => ({
  data: { items, page: 1, pageSize: 20, total },
  isPending: false,
  error: null,
  isFetching: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "BOSS" };
  h.params = new URLSearchParams();
  h.page = 1;
  h.noNav = false;
  h.noAccess = false;
  h.list = ready([post()]);
});
afterEach(cleanup);

describe("AnnouncementsView reading", () => {
  it("shows author, role and the time in India", () => {
    render(<AnnouncementsView />);
    expect(screen.getByRole("heading", { name: "Office closed" })).toBeTruthy();
    expect(screen.getByText("Back on Monday")).toBeTruthy();
    expect(screen.getByText(/Deepa · Manager/)).toBeTruthy();
    // 19:00 UTC on the 12th is 12:30 am on the 13th in India.
    expect(screen.getByText(/13 Nov/)).toBeTruthy();
  });

  it("shows a poll on a post that has one", () => {
    h.list = ready([post({ poll: { options: [] } })]);
    render(<AnnouncementsView />);
    expect(screen.getByTestId("poll")).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    h.list = { data: undefined, isPending: true, error: null, isFetching: true };
    render(<AnnouncementsView />);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows the load error", () => {
    h.list = { data: undefined, isPending: false, error: new ApiError(500, ["Server is down."]), isFetching: false };
    render(<AnnouncementsView />);
    expect(screen.getByText(/Server is down/)).toBeTruthy();
  });

  it("renders nothing when the nav entry is missing", () => {
    h.noNav = true;
    const { container } = render(<AnnouncementsView />);
    expect(container.textContent).toBe("");
  });

  it("tells a role without access so", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "RECRUITER" };
    render(<AnnouncementsView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("searches and pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = ready([post()], 45);
    render(<AnnouncementsView />);
    await user.type(screen.getByRole("textbox", { name: "Search announcements" }), "diwali{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "diwali", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("AnnouncementsView empty states", () => {
  it("invites the poster to write the first one", () => {
    h.list = ready([]);
    render(<AnnouncementsView />);
    expect(screen.getByText("No announcements yet")).toBeTruthy();
    expect(screen.getByText("Post the first one to share news with your team.")).toBeTruthy();
  });

  it("tells a reader that news will show up", () => {
    h.user = { id: "u2", role: "RECRUITER" };
    h.list = ready([]);
    render(<AnnouncementsView />);
    expect(screen.getByText("News from your managers shows up here.")).toBeTruthy();
  });

  it("explains an empty search", () => {
    h.params = new URLSearchParams("q=zzz");
    h.list = ready([]);
    render(<AnnouncementsView />);
    expect(screen.getByText("No announcements match your search")).toBeTruthy();
    expect(screen.getByText("Try a different word.")).toBeTruthy();
  });
});

describe("AnnouncementsView roles", () => {
  it.each([
    ["BOSS", "Everyone in the company sees it."],
    ["MANAGER", "Everyone who reports to you sees it: your team leads, their recruiters and accounts."],
    ["TL", "Your recruiters see it."],
  ])("lets %s post and tells them who is reached", async (role, audience) => {
    const user = userEvent.setup();
    h.user = { id: "u1", role };
    render(<AnnouncementsView />);
    await user.click(screen.getByRole("button", { name: /Post announcement/ }));
    expect(screen.getByTestId("post-sheet").textContent).toBe(audience);
  });

  it("gives a Recruiter no post or remove controls", () => {
    h.user = { id: "u2", role: "RECRUITER" };
    render(<AnnouncementsView />);
    expect(screen.queryByRole("button", { name: /Post announcement/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("lets the Owner remove anyone's post", async () => {
    const user = userEvent.setup();
    h.user = { id: "owner", role: "BOSS" };
    render(<AnnouncementsView />);
    await user.click(screen.getByRole("button", { name: "Remove Office closed" }));
    expect(screen.getByTestId("archive").textContent).toContain("Office closed");
    await user.click(screen.getByRole("button", { name: "keep archive" }));
    expect(screen.getByTestId("archive")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close archive" }));
    expect(screen.queryByTestId("archive")).toBeNull();
  });

  it("lets a Manager remove only their own post", () => {
    h.user = { id: "u1", role: "MANAGER" };
    h.list = ready([post(), post({ id: "a2", title: "Not mine", createdBy: { id: "u9", name: "Asha", role: "BOSS" } })]);
    render(<AnnouncementsView />);
    expect(screen.getByRole("button", { name: "Remove Office closed" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Not mine" })).toBeNull();
  });
});
