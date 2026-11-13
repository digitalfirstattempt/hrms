// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FilterSelect, type FilterChoice } from "./filter-select";

installDomPolyfills();
afterEach(cleanup);

const OPTIONS: FilterChoice[] = [
  { id: "c1", label: "Deepa Textiles" },
  { id: "c2", label: "Deepa Foods" },
];

function setup(props: Partial<React.ComponentProps<typeof FilterSelect>> = {}) {
  const onChange = vi.fn();
  const onType = vi.fn();
  render(
    <FilterSelect
      value={undefined}
      onChange={onChange}
      allLabel="All clients"
      label="Filter by client"
      noun="client"
      options={OPTIONS}
      hasMore={false}
      typed=""
      onType={onType}
      {...props}
    />,
  );
  return { onChange, onType, user: userEvent.setup() };
}

const optionNames = () => screen.getAllByRole("option").map((o) => o.textContent);

describe("FilterSelect", () => {
  it("lists All first and then the choices, and picks one", async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames()).toEqual(["All clients", "Deepa Textiles", "Deepa Foods"]);
    await user.click(screen.getByRole("option", { name: "Deepa Foods" }));
    expect(onChange).toHaveBeenCalledWith("c2");
  });

  it("reports the everything choice as undefined", async () => {
    const { onChange, user } = setup({ value: "c1" });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    await user.click(screen.getByRole("option", { name: "All clients" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("has no search box when everything fits on one page", () => {
    setup();
    expect(screen.queryByLabelText("Find client")).toBeNull();
  });

  it("shows the search box when there are more matches than one page and passes typing on", async () => {
    const { onType, user } = setup({ hasMore: true });
    await user.type(screen.getByLabelText("Find client"), "x");
    expect(onType).toHaveBeenCalledWith("x");
  });

  it("keeps the search box while text is typed, and Enter does not submit a surrounding form", async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const user = userEvent.setup();
    render(
      <form onSubmit={onSubmit}>
        <FilterSelect value={undefined} onChange={vi.fn()} allLabel="All" label="Filter" noun="client" options={[]} hasMore={false} typed="De" onType={vi.fn()} />
      </form>,
    );
    await user.type(screen.getByLabelText("Find client"), "{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the chosen client listed through the id lookup when the search hides it", async () => {
    const { user } = setup({ value: "c9", selected: { id: "c9", label: "Deepa Retail" }, options: [OPTIONS[0]] });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames()).toEqual(["All clients", "Deepa Retail", "Deepa Textiles"]);
  });

  it("does not repeat a chosen client that is already in the list", async () => {
    const { user } = setup({ value: "c1", selected: { id: "c1", label: "Deepa Textiles" } });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames().filter((n) => n === "Deepa Textiles").length).toBe(1);
  });

  it("shows Unavailable for a choice that could not be looked up", async () => {
    const { user } = setup({ value: "gone", unavailable: true });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames()).toContain("Unavailable");
  });

  it("leads with pinned choices and does not list them twice", async () => {
    const { user } = setup({ pinned: [{ id: "me", label: "Me" }, { id: "c1", label: "Deepa Textiles" }] });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames()).toEqual(["All clients", "Me", "Deepa Textiles", "Deepa Foods"]);
  });

  it("works while the options have not loaded", async () => {
    const { user } = setup({ options: undefined });
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    expect(optionNames()).toEqual(["All clients"]);
  });
});
