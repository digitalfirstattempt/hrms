// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Detail, { metadata as detailMetadata } from "./[id]/page";
import Page, { metadata } from "./page";

vi.mock("./_components/requirements-view", () => ({ RequirementsView: () => <p>list view</p> }));
vi.mock("./_components/requirement-pipeline-view", () => ({ RequirementPipelineView: ({ id }: { id: string }) => <p>pipeline of {id}</p> }));

vi.mock("@/lib/api/client", () => ({ api: {} }));

afterEach(cleanup);

describe("requirements pages", () => {
  it("renders the list view", () => {
    render(<Page />);
    expect(screen.getByText("list view")).toBeTruthy();
  });

  it("renders the pipeline of the requirement named in the URL", async () => {
    render(await Detail({ params: Promise.resolve({ id: "r-7" }) }));
    expect(screen.getByText("pipeline of r-7")).toBeTruthy();
  });

  it("uses the same page title for both", () => {
    expect(metadata).toEqual(detailMetadata);
  });
});
