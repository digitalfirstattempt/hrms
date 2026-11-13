// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pager } from "./pager";

afterEach(cleanup);

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Pager", () => {
  it("shows the range of the first page and only allows Next", () => {
    render(<Pager page={1} pageSize={25} total={40} onPage={vi.fn()} />);
    expect(screen.getByText("Showing 1–25 of 40")).toBeTruthy();
    expect(button("Previous").disabled).toBe(true);
    expect(button("Next").disabled).toBe(false);
  });

  it("shows the short last page and only allows Previous", () => {
    render(<Pager page={2} pageSize={25} total={40} onPage={vi.fn()} />);
    expect(screen.getByText("Showing 26–40 of 40")).toBeTruthy();
    expect(button("Previous").disabled).toBe(false);
    expect(button("Next").disabled).toBe(true);
  });

  it("shows 0–0 for an empty list and disables both", () => {
    render(<Pager page={1} pageSize={25} total={0} onPage={vi.fn()} />);
    expect(screen.getByText("Showing 0–0 of 0")).toBeTruthy();
    expect(button("Previous").disabled).toBe(true);
    expect(button("Next").disabled).toBe(true);
  });

  it("asks for the neighbouring pages", async () => {
    const onPage = vi.fn();
    render(<Pager page={2} pageSize={10} total={50} onPage={onPage} />);
    const user = userEvent.setup();
    await user.click(button("Next"));
    expect(onPage).toHaveBeenLastCalledWith(3);
    await user.click(button("Previous"));
    expect(onPage).toHaveBeenLastCalledWith(1);
  });
});
