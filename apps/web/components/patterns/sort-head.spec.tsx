// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SortHead } from "./sort-head";

afterEach(cleanup);

function setup(sort: "name" | "-name" | "placed" | "-placed", numeric?: boolean) {
  const onSort = vi.fn();
  render(
    <table>
      <thead>
        <tr>
          <SortHead<"name" | "placed"> label="Name" column="name" sort={sort} onSort={onSort} numeric={numeric} />
        </tr>
      </thead>
    </table>,
  );
  return { onSort, head: screen.getByRole("columnheader", { name: "Name" }) };
}

describe("SortHead", () => {
  it.each([
    ["name", "ascending"],
    ["-name", "descending"],
    ["placed", "none"],
    ["-placed", "none"],
  ] as const)("with the list sorted by %s says %s", (sort, direction) => {
    expect(setup(sort).head.getAttribute("aria-sort")).toBe(direction);
  });

  it("asks for its own column on click", () => {
    const { onSort } = setup("-placed");
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(onSort).toHaveBeenCalledExactlyOnceWith("name");
  });

  it("sits right for numbers only", () => {
    expect(setup("name", true).head.className).toContain("text-right");
    cleanup();
    expect(setup("name").head.className).not.toContain("text-right");
  });
});
