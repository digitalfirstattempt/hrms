// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchBox, SearchInput } from "./search-box";

afterEach(cleanup);

describe("SearchBox", () => {
  it("starts from the current search text and submits the trimmed text on Enter", async () => {
    const onSearch = vi.fn();
    render(<SearchBox value="old" onSearch={onSearch} placeholder="Search clients" label="Search clients" />);
    const input = screen.getByRole("textbox", { name: "Search clients" }) as HTMLInputElement;
    expect(input.value).toBe("old");
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, "  Deepa  {Enter}");
    expect(onSearch).toHaveBeenCalledWith("Deepa");
  });

  it("clears the filter with an empty submit", async () => {
    const onSearch = vi.fn();
    render(<SearchBox value="old" onSearch={onSearch} placeholder="Search" label="Search" />);
    const user = userEvent.setup();
    await user.clear(screen.getByRole("textbox", { name: "Search" }));
    await user.type(screen.getByRole("textbox", { name: "Search" }), "{Enter}");
    expect(onSearch).toHaveBeenCalledWith("");
  });

  it("is a search landmark", () => {
    render(<SearchBox value="" onSearch={vi.fn()} placeholder="Search" label="Search" />);
    expect(screen.getByRole("search")).toBeTruthy();
  });

  it("resets the text when the value from the URL changes", () => {
    const { rerender } = render(<SearchBox value="a" onSearch={vi.fn()} placeholder="Search" label="Search" />);
    rerender(<SearchBox value="b" onSearch={vi.fn()} placeholder="Search" label="Search" />);
    expect((screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).value).toBe("b");
  });
});

describe("SearchInput", () => {
  it("names its field q by default and accepts another name", () => {
    const { rerender } = render(<SearchInput value="" placeholder="Search" label="Search" />);
    expect((screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).name).toBe("q");
    rerender(<SearchInput name="term" value="" placeholder="Search" label="Search" />);
    expect((screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).name).toBe("term");
  });
});
