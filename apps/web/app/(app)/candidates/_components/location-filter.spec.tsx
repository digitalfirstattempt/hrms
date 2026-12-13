// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocationFilter } from "./location-filter";

afterEach(cleanup);

function setup(value = "") {
  const submit = vi.fn((event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    return new FormData(event.currentTarget).get("location");
  });
  render(
    <>
      <form id="search" onSubmit={submit}>
        <button type="submit">Search</button>
      </form>
      <LocationFilter form="search" value={value} />
      <button type="button">Elsewhere</button>
    </>,
  );
  return { submit, user: userEvent.setup() };
}

describe("LocationFilter (T-2386c)", () => {
  it("submits the search form when focus leaves the box, so the filter count updates without Enter", async () => {
    const { submit, user } = setup();
    await user.type(screen.getByRole("textbox", { name: "Filter by location" }), "Pune");
    expect(submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.results[0]?.value).toBe("Pune");
  });

  it("submits on Enter too, as before", async () => {
    const { submit, user } = setup();
    await user.type(screen.getByRole("textbox", { name: "Filter by location" }), "Pune{Enter}");
    expect(submit).toHaveBeenCalled();
  });

  it("shows the location from the URL", () => {
    setup("Nagpur");
    const box = screen.getByRole("textbox", { name: "Filter by location" }) as HTMLInputElement;
    expect(box.value).toBe("Nagpur");
    expect(box.maxLength).toBe(80);
  });
});

describe("LocationFilter as another typed box (T-2467)", () => {
  it("uses the given name as the form key and the label for the placeholder and screen readers", () => {
    render(<LocationFilter form="search" value="B.Com" name="qualification" label="Qualification" />);
    const box = screen.getByRole("textbox", { name: "Filter by qualification" }) as HTMLInputElement;
    expect(box.name).toBe("qualification");
    expect(box.placeholder).toBe("Qualification");
    expect(box.value).toBe("B.Com");
  });
});
