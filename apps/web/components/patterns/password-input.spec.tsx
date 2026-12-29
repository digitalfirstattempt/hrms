// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasswordInput } from "./password-input";

afterEach(cleanup);

const field = () => document.getElementById("password") as HTMLInputElement;

describe("PasswordInput (T-2566)", () => {
  it("hides the password by default and passes the input props on", () => {
    render(<PasswordInput id="password" name="password" autoComplete="current-password" required />);
    expect(field().type).toBe("password");
    expect(field().name).toBe("password");
    expect(field().autocomplete).toBe("current-password");
    expect(field().required).toBe(true);
    expect(screen.getByRole("button", { name: "Show password" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("shows what was typed on a click and hides it again on the next, keeping the value", async () => {
    render(<PasswordInput id="password" />);
    await userEvent.type(field(), "s3cret");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field().type).toBe("text");
    expect(field().value).toBe("s3cret");
    const hide = screen.getByRole("button", { name: "Hide password" });
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(hide);
    expect(field().type).toBe("password");
    expect(field().value).toBe("s3cret");
  });

  it("does not submit the form when toggled", async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput id="password" />
      </form>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("cannot be turned into another input type by a caller", () => {
    const props = { id: "password", type: "email" } as React.ComponentProps<typeof PasswordInput>;
    render(<PasswordInput {...props} />);
    expect(field().type).toBe("password");
  });
});
