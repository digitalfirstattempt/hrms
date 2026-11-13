// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OwnerFilter } from "./owner-filter";

const queries = vi.hoisted(() => ({ useOwnerOptions: vi.fn(), useOwnerName: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);

const staff = [
  { id: "u2", name: "Deepa Sharma" },
  { id: "u3", name: "Deepa Rao" },
];

function setup(value: string | undefined, opts: { data?: unknown; name?: unknown } = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
  queries.useOwnerOptions.mockReturnValue({ data: "data" in opts ? opts.data : { items: staff, total: 2 } });
  queries.useOwnerName.mockReturnValue(opts.name ?? { data: undefined, isError: false });
  const onChange = vi.fn();
  render(<OwnerFilter value={value} onChange={onChange} />);
  return { onChange, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("OwnerFilter", () => {
  it("lists Me with the role first, then staff, and reports the choice", async () => {
    const { onChange, user } = setup(undefined);
    await user.click(screen.getByRole("combobox", { name: "Filter by owner" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["All owners", "Me (Manager)", "Deepa Sharma", "Deepa Rao"]);
    await user.click(screen.getByRole("option", { name: "Deepa Rao" }));
    expect(onChange).toHaveBeenCalledWith("u3");
  });

  it("clears the filter with All owners", async () => {
    const { onChange, user } = setup("u2");
    await user.click(screen.getByRole("combobox", { name: "Filter by owner" }));
    await user.click(screen.getByRole("option", { name: "All owners" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("asks for the staff list and does not look up a person already on the page", () => {
    setup("u2");
    expect(queries.useOwnerOptions).toHaveBeenCalledWith(true, "");
    expect(queries.useOwnerName).toHaveBeenCalledWith(undefined);
  });

  it("does not look up the signed-in user, who is pinned", () => {
    setup("me");
    expect(queries.useOwnerName).toHaveBeenCalledWith(undefined);
  });

  it("looks up an owner from the URL that the page lacks and keeps it choosable", async () => {
    const { user } = setup("u9", { name: { data: { id: "u9", name: "Deepa Joshi" }, isError: false } });
    expect(queries.useOwnerName).toHaveBeenCalledWith("u9");
    await user.click(screen.getByRole("combobox", { name: "Filter by owner" }));
    expect(screen.getAllByRole("option", { name: "Deepa Joshi" }).length).toBeGreaterThan(0);
  });

  it("shows Unavailable when the owner in the URL cannot be read", () => {
    setup("u9", { name: { data: undefined, isError: true } });
    expect(screen.getByRole("combobox", { name: "Filter by owner" }).textContent).toBe("Unavailable");
  });

  it("offers a search box when there are more people than one page, and types into it", async () => {
    const { user } = setup(undefined, { data: { items: staff, total: 250 } });
    const box = screen.getByLabelText("Find owner");
    await user.type(box, "De");
    expect((box as HTMLInputElement).value).toBe("De");
  });

  it("has no search box while the people are still loading", () => {
    setup(undefined, { data: undefined });
    expect(screen.queryByLabelText("Find owner")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filter by owner" })).toBeTruthy();
  });
});
