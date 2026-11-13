// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RuleClientPicker } from "./rule-client-picker";

const q = vi.hoisted(() => ({ useRuleClientOptions: vi.fn() }));
vi.mock("./queries", () => q);

const found = (items: unknown[]) => ({ data: { items }, error: null, isPending: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  q.useRuleClientOptions.mockReturnValue(found([{ id: "c1", name: "Acme Textiles", industry: "Textiles", city: "Surat" }]));
});
afterEach(cleanup);

describe("RuleClientPicker", () => {
  it("lists the clients with industry and city and picks one", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<RuleClientPicker selected={null} onSelect={onSelect} />);
    expect(screen.getByText("Textiles · Surat")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Acme Textiles/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "c1", title: "Acme Textiles", detail: "Textiles · Surat" });
  });

  it("falls back to the word Client when a client has no industry or city", () => {
    q.useRuleClientOptions.mockReturnValue(found([{ id: "c2", name: "Bare Co", industry: null, city: null }]));
    render(<RuleClientPicker selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("Client")).toBeTruthy();
  });

  it("shows the chosen client with a button that clears it", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<RuleClientPicker selected={{ id: "c1", title: "Acme Textiles", detail: "" }} onSelect={onSelect} />);
    expect(screen.getByText("Limited to Acme Textiles")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Any client" }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("says so when nothing matches, and when the search fails", () => {
    q.useRuleClientOptions.mockReturnValue({ data: undefined, error: null, isPending: false });
    const { rerender } = render(<RuleClientPicker selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("No client matches.")).toBeTruthy();
    q.useRuleClientOptions.mockReturnValue({ data: undefined, error: new ApiError(500, ["Clients are down."]), isPending: false });
    rerender(<RuleClientPicker selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("Clients are down.")).toBeTruthy();
  });

  it("searches after the person stops typing", async () => {
    const user = userEvent.setup();
    render(<RuleClientPicker selected={null} onSelect={vi.fn()} />);
    await user.type(screen.getByLabelText("Only for this client"), "Acme");
    await vi.waitFor(() => expect(q.useRuleClientOptions).toHaveBeenLastCalledWith("Acme"));
  });
});
