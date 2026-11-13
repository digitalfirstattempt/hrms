// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CommandMenu } from "./command-menu";

installDomPolyfills();

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  search: { data: undefined as unknown, isFetching: false },
  searchArgs: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/candidate-search", () => ({
  CANDIDATE_SEARCH_MIN_LENGTH: 2,
  useCandidateSearch: (q: string, enabled: boolean) => {
    mocks.searchArgs(q, enabled);
    return mocks.search;
  },
}));

const item = (slug: string, title: string) => ({ slug, title, icon: "Users", roles: [] }) as never;
const withCandidates = [{ title: "Work", items: [item("candidates", "Candidates"), item("clients", "Clients")] }];
const withoutCandidates = [{ title: "Work", items: [item("clients", "Clients")] }, { title: "Empty", items: [] }];

beforeEach(() => {
  mocks.push.mockReset();
  mocks.searchArgs.mockReset();
  mocks.search = { data: undefined, isFetching: false };
});
afterEach(cleanup);

describe("CommandMenu", () => {
  it("is closed until the button is pressed", async () => {
    render(<CommandMenu sections={withCandidates} />);
    expect(screen.queryByPlaceholderText(/Search modules/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByPlaceholderText("Search modules or candidates…")).toBeTruthy();
  });

  it("opens and closes with Ctrl+K", async () => {
    render(<CommandMenu sections={withCandidates} />);
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByPlaceholderText(/Search modules/)).toBeTruthy();
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => expect(screen.queryByPlaceholderText(/Search modules/)).toBeNull());
  });

  it("ignores K without a modifier", async () => {
    render(<CommandMenu sections={withCandidates} />);
    await userEvent.setup().keyboard("k");
    expect(screen.queryByPlaceholderText(/Search modules/)).toBeNull();
  });

  it("lists the modules by group, skipping an empty group, and goes to one", async () => {
    render(<CommandMenu sections={withoutCandidates} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByPlaceholderText("Search modules…")).toBeTruthy();
    expect(screen.queryByText("Empty")).toBeNull();
    await user.click(screen.getByText("Clients"));
    expect(mocks.push).toHaveBeenCalledWith("/clients");
    await waitFor(() => expect(screen.queryByPlaceholderText(/Search modules/)).toBeNull());
  });

  it("does not search candidates for a role without the Candidates module", async () => {
    render(<CommandMenu sections={withoutCandidates} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.type(await screen.findByPlaceholderText("Search modules…"), "zzz");
    expect(await screen.findByText("No module found.")).toBeTruthy();
    expect(mocks.searchArgs.mock.calls.every(([, enabled]) => enabled === false)).toBe(true);
  });

  it("shows candidate matches and opens one in the candidates page", async () => {
    mocks.search = { data: { items: [{ id: "c1", name: "Deepa Rao", phone: "9876543210", code: 12 }] }, isFetching: false };
    render(<CommandMenu sections={withCandidates} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.type(await screen.findByPlaceholderText(/Search modules/), "Dee");
    const match = await screen.findByText("Deepa Rao");
    expect(screen.getByText("9876543210")).toBeTruthy();
    await user.click(match);
    expect(mocks.push).toHaveBeenCalledWith("/candidates?candidate=c1");
  });

  it("says it is searching while a search settles, and that nothing matched afterwards", async () => {
    mocks.search = { data: { items: [] }, isFetching: false };
    render(<CommandMenu sections={withCandidates} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.type(await screen.findByPlaceholderText(/Search modules/), "zzz");
    expect(await screen.findByText("Searching candidates…")).toBeTruthy();
    expect(await screen.findByText("No module or candidate found.")).toBeTruthy();
  });

  it("shows no candidates for text shorter than the minimum", async () => {
    mocks.search = { data: { items: [{ id: "c1", name: "Deepa Rao", phone: "1", code: 1 }] }, isFetching: false };
    render(<CommandMenu sections={withCandidates} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.type(await screen.findByPlaceholderText(/Search modules/), "D");
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(screen.queryByText("Deepa Rao")).toBeNull();
  });
});
