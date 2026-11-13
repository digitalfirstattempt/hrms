// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/register-form", () => ({ RegisterForm: () => <div>Register form</div> }));

afterEach(cleanup);

describe("registration page", () => {
  it("is the signup form on its own, with no shell", () => {
    render(<Page />);
    expect(screen.getByText("Register form")).toBeTruthy();
    expect(screen.getByText("First Attempt HRMS")).toBeTruthy();
    expect(metadata.title).toBe("Register your agency");
  });
});
