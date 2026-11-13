// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModulePlaceholder, moduleMetadata } from "./module-placeholder";

const mocks = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/components/patterns/module-placeholder-body", () => ({ ModulePlaceholderBody: ({ slug }: { slug: string }) => <div>Body {slug}</div> }));

afterEach(() => {
  cleanup();
  mocks.notFound.mockClear();
});

describe("moduleMetadata", () => {
  it("titles the page from the nav item", () => {
    expect(moduleMetadata("clients").title).toBe("Clients");
  });

  it("has no title for an unknown module", () => {
    expect(moduleMetadata("no-such-module").title).toBeUndefined();
  });
});

describe("ModulePlaceholder", () => {
  it("renders the body for a known module", () => {
    render(<ModulePlaceholder slug="clients" />);
    expect(screen.getByText("Body clients")).toBeTruthy();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("is a 404 for an unknown module", () => {
    expect(() => render(<ModulePlaceholder slug="no-such-module" />)).toThrow("NEXT_NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalled();
  });
});
