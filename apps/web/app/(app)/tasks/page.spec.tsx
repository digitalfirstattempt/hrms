// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/tasks-view", () => ({ TasksView: () => <p>tasks view</p> }));
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug }) }));

afterEach(cleanup);

describe("Tasks page", () => {
  it("renders the tasks view and exports the module metadata", () => {
    render(<Page />);
    expect(screen.getByText("tasks view")).toBeTruthy();
    expect(metadata).toEqual({ title: "tasks" });
  });
});
