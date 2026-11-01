// @vitest-environment jsdom
import { OFFER_LETTER_EMAIL_SUBJECT } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ConfigurationSection } from "./configuration-section";

const hooks = vi.hoisted(() => ({ useAppSettings: vi.fn(), useSetAppSetting: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mutate = vi.fn();
const KEY = "offerLetters.emailSubject";

function setup(value: string, updatedBy: { id: string; name: string } | null = null) {
  hooks.useAppSettings.mockReturnValue({
    data: [{ key: KEY, value, updatedAt: updatedBy ? "2026-11-01T06:00:00.000Z" : null, updatedBy }],
    error: null,
    isPending: false,
    refetch: vi.fn(),
  });
  hooks.useSetAppSetting.mockReturnValue({ mutate, isPending: false, error: null });
  render(<ConfigurationSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("ConfigurationSection text setting", () => {
  it("shows the saved text, the placeholders it may use and the shipped wording", () => {
    setup(OFFER_LETTER_EMAIL_SUBJECT);
    expect((screen.getByLabelText("Offer letter email: subject") as HTMLInputElement).value).toBe(OFFER_LETTER_EMAIL_SUBJECT);
    expect(screen.getByText("{{candidateName}}")).toBeTruthy();
    expect(screen.getByText(/Using the shipped wording/)).toBeTruthy();
  });

  it("saves edited text as typed, and only once it differs", async () => {
    const user = setup(OFFER_LETTER_EMAIL_SUBJECT);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const field = screen.getByLabelText("Offer letter email: subject");
    await user.clear(field);
    expect(save.disabled).toBe(true);
    expect(screen.getByText("Enter some text.")).toBeTruthy();
    await user.type(field, "Offer for {{{{designation}}");
    await user.click(save);
    expect(mutate).toHaveBeenCalledWith({ key: KEY, value: "Offer for {{designation}}" }, expect.anything());
  });

  it("resets to the shipped wording only while custom wording is saved", async () => {
    const user = setup("My wording", { id: "u1", name: "Deepa" });
    expect(screen.getByText(/Using your wording/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reset to shipped wording" }));
    expect(mutate).toHaveBeenCalledWith({ key: KEY, value: OFFER_LETTER_EMAIL_SUBJECT }, expect.anything());
  });

  it("disables reset while the shipped wording is in force", () => {
    setup(OFFER_LETTER_EMAIL_SUBJECT);
    expect((screen.getByRole("button", { name: "Reset to shipped wording" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
