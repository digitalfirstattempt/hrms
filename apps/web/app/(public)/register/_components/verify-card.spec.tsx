// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { VerifyCard } from "./verify-card";

const mocks = vi.hoisted(() => ({ verify: { mutate: vi.fn(), data: undefined as unknown, error: null as unknown, isPending: false } }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("./queries", () => ({ useVerifyAgencyEmail: () => mocks.verify }));

beforeEach(() => {
  mocks.verify.mutate.mockReset();
  mocks.verify.data = undefined;
  mocks.verify.error = null;
  mocks.verify.isPending = false;
});
afterEach(cleanup);

describe("VerifyCard", () => {
  it("confirms nothing on load, only on the click, with the link's token", async () => {
    render(<VerifyCard token="tok-1" />);
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm my email" }));
    expect(mocks.verify.mutate).toHaveBeenCalledWith("tok-1");
  });

  it("shows Confirming and disables the button while it runs", () => {
    mocks.verify.isPending = true;
    render(<VerifyCard token="tok-1" />);
    expect((screen.getByRole("button", { name: "Confirming…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("thanks the agency by name once confirmed", () => {
    mocks.verify.data = { agencyName: "Deepa Staffing" };
    render(<VerifyCard token="tok-1" />);
    expect(screen.getByText("Email confirmed")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([404, 400])("treats a %s as a bad link and offers the way back to registration", (status) => {
    mocks.verify.error = new ApiError(status, ["Bad token"]);
    render(<VerifyCard token="tok-1" />);
    expect(screen.getByText(/not valid or has expired/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to registration" }).getAttribute("href")).toBe("/register");
    expect(screen.queryByRole("button", { name: "Confirm my email" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the sentence for any other failure and keeps the button to try again", () => {
    mocks.verify.error = new ApiError(500, ["Server broke"]);
    render(<VerifyCard token="tok-1" />);
    expect(screen.getByRole("alert").textContent).toBe("Server broke");
    expect(screen.getByRole("button", { name: "Confirm my email" })).toBeTruthy();
  });
});
