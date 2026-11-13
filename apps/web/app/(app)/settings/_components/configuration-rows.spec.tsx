// @vitest-environment jsdom
import { APP_SETTINGS } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ConfigurationSection } from "./configuration-section";

const hooks = vi.hoisted(() => ({ useAppSettings: vi.fn(), useSetAppSetting: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

const save = { mutate: vi.fn(), isPending: false, error: null as Error | null };

const row = (key: string, value: unknown, over: Record<string, unknown> = {}) => ({ key, value, updatedAt: null, updatedBy: null, ...over });
function setup(data: unknown) {
  hooks.useAppSettings.mockReturnValue(data);
  hooks.useSetAppSetting.mockReturnValue(save);
  render(<ConfigurationSection />);
  return userEvent.setup();
}
const ok = (rows: unknown[]) => ({ data: rows, error: null, isPending: false, refetch: vi.fn() });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  save.isPending = false;
  save.error = null;
});
afterEach(cleanup);

describe("states", () => {
  it("shows a skeleton while loading", () => {
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
  });

  it("shows the API's sentence with retry on error", async () => {
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Settings failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("shows an empty state when the API knows only keys this build does not, or none", () => {
    setup(ok([row("future.unknownKey", 5)]));
    expect(screen.getByText("Nothing to configure yet")).toBeTruthy();
  });

  it("leaves out a key this build does not know and keeps the rest", () => {
    setup(ok([row("future.unknownKey", 5), row("assistant.questionsPer10Min", 20)]));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("number setting", () => {
  const KEY = "assistant.questionsPer10Min";
  const label = APP_SETTINGS[KEY].label;

  it("shows the number, the default and that it was never changed", () => {
    setup(ok([row(KEY, 20)]));
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe("20");
    expect(screen.getByText(/Never changed\. Default: 20\./)).toBeTruthy();
  });

  it("shows who set it and when, in India time", () => {
    setup(ok([row(KEY, 30, { updatedAt: "2026-11-01T19:00:00.000Z", updatedBy: { id: "u1", name: "Deepa Owner" } })]));
    expect(screen.getByText(/Set by Deepa Owner on 2 Nov 2026/)).toBeTruthy();
  });

  it("saves a changed whole number and toasts the label", async () => {
    const user = setup(ok([row(KEY, 20)]));
    const field = screen.getByLabelText(label);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(field);
    await user.type(field, "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = save.mutate.mock.calls[0];
    expect(call[0]).toEqual({ key: KEY, value: 40 });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(`${label} saved.`);
  });

  it("asks for a whole number for a blank or fractional entry and keeps Save off", async () => {
    const user = setup(ok([row(KEY, 20)]));
    const field = screen.getByLabelText(label);
    await user.clear(field);
    expect(screen.getByText("Enter a whole number.")).toBeTruthy();
    await user.type(field, "2.5");
    expect(screen.getByText("Enter a whole number.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's range sentence by the field and Saving while it runs", () => {
    save.error = new ApiError(400, ["Must be between 1 and 100."], undefined, { value: ["Must be between 1 and 100."] });
    save.isPending = true;
    setup(ok([row(KEY, 20)]));
    expect(screen.getByText("Must be between 1 and 100.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});

describe("on and off setting", () => {
  const KEY = "payslip.selfService";
  const label = APP_SETTINGS[KEY].label;

  it("shows On or Off, saves the switch as a boolean", async () => {
    const user = setup(ok([row(KEY, false)]));
    expect(screen.getByText(/Default: Off\./)).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: label }));
    await user.click(await screen.findByRole("option", { name: "On" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mutate.mock.calls[0][0]).toEqual({ key: KEY, value: true });
  });

  it("shows On for a true value", () => {
    setup(ok([row(KEY, true)]));
    expect(screen.getByRole("combobox", { name: label }).textContent).toBe("On");
  });
});

describe("choice setting", () => {
  const KEY = "invoices.gstRatePercent";
  const def = APP_SETTINGS[KEY];

  it("lists the options, shows the default's label, and saves the option's value", async () => {
    const user = setup(ok([row(KEY, def.default)]));
    await user.click(screen.getByRole("combobox", { name: def.label }));
    const options = await screen.findAllByRole("option");
    expect(options.length).toBe(def.options.length);
    const other = def.options.find((o) => o.value !== def.default);
    if (!other) throw new Error("the setting has one option");
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: other.label }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mutate.mock.calls[0][0]).toEqual({ key: KEY, value: other.value });
  });
});

describe("longer text setting", () => {
  const KEY = "offerLetters.emailText";
  const def = APP_SETTINGS[KEY];

  it("uses a multi-line box and shows the shipped wording in a disclosure", () => {
    setup(ok([row(KEY, def.default)]));
    expect(screen.getByLabelText(def.label).tagName).toBe("TEXTAREA");
    expect(screen.getByText("Shipped wording")).toBeTruthy();
  });

  it("resets to the shipped wording, restoring the box and toasting", async () => {
    const user = setup(ok([row(KEY, "My own wording")]));
    await user.click(screen.getByRole("button", { name: "Reset to shipped wording" }));
    const call = save.mutate.mock.calls[0];
    expect(call[0]).toEqual({ key: KEY, value: def.default });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(`${def.label} reset to the shipped wording.`);
    expect((screen.getByLabelText(def.label) as HTMLTextAreaElement).value).toBe(def.default);
  });

  it("does not submit blank text", async () => {
    const user = setup(ok([row(KEY, def.default)]));
    const box = screen.getByLabelText(def.label);
    await user.clear(box);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(save.mutate).not.toHaveBeenCalled();
  });
});
