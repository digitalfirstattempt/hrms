// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssigneeFilter } from "./assignee-filter";
import { ClientFilter } from "./client-filter";

const mocks = vi.hoisted(() => ({
  people: vi.fn(),
  clients: vi.fn(),
  staffName: vi.fn(),
  clientName: vi.fn(),
  select: vi.fn(),
  more: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));
vi.mock("./queries", () => ({
  useAssignablePeopleOptions: (enabled: boolean, q: string) => mocks.people(enabled, q),
  useClientFilterOptions: (q: string) => mocks.clients(q),
  useStaffName: (id: string | undefined) => mocks.staffName(id),
  useClientName: (id: string | undefined) => mocks.clientName(id),
}));
// The select itself has its own spec: here it prints what it was given.
vi.mock("@/components/patterns/filter-select", () => ({
  FilterSelect: (props: { options?: { id: string; label: string }[]; hasMore: boolean; onLoadMore?: () => void; selected?: { label: string }; allLabel: string }) => {
    mocks.select(props);
    return (
      <div>
        <ul aria-label={props.allLabel}>
          {props.options?.map((o) => (
            <li key={o.id}>{o.label}</li>
          ))}
        </ul>
        {props.selected && <p>Selected {props.selected.label}</p>}
        {props.hasMore && <button onClick={props.onLoadMore}>More</button>}
      </div>
    );
  },
}));

const paged = (items: unknown[], hasNextPage = false) => ({
  data: { pages: [{ items }] },
  error: null,
  isPending: false,
  hasNextPage,
  fetchNextPage: mocks.more,
  isFetchingNextPage: false,
});

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.staffName.mockReturnValue({ data: undefined, isError: false });
  mocks.clientName.mockReturnValue({ data: undefined, isError: false });
});
afterEach(cleanup);

describe("AssigneeFilter (T-2454)", () => {
  it("lists the assignable people a page at a time, naming the caller (you), and loads more on request", () => {
    mocks.people.mockReturnValue(paged([{ id: "me", name: "Deepa Me" }, { id: "u1", name: "Deepa One" }], true));
    render(<AssigneeFilter value={undefined} onChange={vi.fn()} />);
    expect(screen.getByText("Deepa Me (you)")).toBeTruthy();
    expect(screen.getByText("Deepa One")).toBeTruthy();
    expect(mocks.people).toHaveBeenCalledWith(true, "");
    screen.getByRole("button", { name: "More" }).click();
    expect(mocks.more).toHaveBeenCalledTimes(1);
  });

  it("looks the chosen person up by id only when the loaded pages lack them", () => {
    mocks.people.mockReturnValue(paged([{ id: "u1", name: "Deepa One" }]));
    mocks.staffName.mockImplementation((id) => ({ data: id ? { id, name: "Deepa Far" } : undefined, isError: false }));
    render(<AssigneeFilter value="u9" onChange={vi.fn()} />);
    expect(mocks.staffName).toHaveBeenLastCalledWith("u9");
    expect(screen.getByText("Selected Deepa Far")).toBeTruthy();
    cleanup();
    mocks.staffName.mockClear();
    render(<AssigneeFilter value="u1" onChange={vi.fn()} />);
    expect(mocks.staffName).toHaveBeenLastCalledWith(undefined);
  });

  it("shows no more button on the last page", () => {
    mocks.people.mockReturnValue(paged([{ id: "u1", name: "Deepa One" }]));
    render(<AssigneeFilter value={undefined} onChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });
});

describe("ClientFilter (T-2454)", () => {
  it("lists the clients a page at a time and loads more on request", () => {
    mocks.clients.mockReturnValue(paged([{ id: "c1", name: "Deepa Mills" }], true));
    render(<ClientFilter value={undefined} onChange={vi.fn()} />);
    expect(screen.getByText("Deepa Mills")).toBeTruthy();
    screen.getByRole("button", { name: "More" }).click();
    expect(mocks.more).toHaveBeenCalledTimes(1);
  });

  it("looks the chosen client up by id only when the loaded pages lack them", () => {
    mocks.clients.mockReturnValue(paged([{ id: "c1", name: "Deepa Mills" }]));
    mocks.clientName.mockImplementation((id) => ({ data: id ? { id, name: "Deepa Far Mills" } : undefined, isError: false }));
    render(<ClientFilter value="c9" onChange={vi.fn()} />);
    expect(mocks.clientName).toHaveBeenLastCalledWith("c9");
    expect(screen.getByText("Selected Deepa Far Mills")).toBeTruthy();
    cleanup();
    mocks.clientName.mockClear();
    render(<ClientFilter value="c1" onChange={vi.fn()} />);
    expect(mocks.clientName).toHaveBeenLastCalledWith(undefined);
  });
});
