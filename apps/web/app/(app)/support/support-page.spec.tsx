// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/support-view", () => ({ SupportView: () => <p>support view</p> }));

// The real helper reads the nav item and pulls in the API client; the page only has to pass its own slug.
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: `module ${slug}` }) }));

afterEach(cleanup);

describe("the Support page", () => {
  it("renders the support view and titles itself with the support slug", () => {
    render(<Page />);
    expect(screen.getByText("support view")).toBeTruthy();
    expect(metadata.title).toBe("module support");
  });
});
