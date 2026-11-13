// @vitest-environment jsdom
import { LOGO_MAX_BYTES } from "@fa/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BrandingSection } from "./branding-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  q: {
    useAgencyBranding: vi.fn(),
    useAgencyLogo: vi.fn(),
    useNotificationTemplates: vi.fn(),
    useRemoveAgencyLogo: vi.fn(),
    useResetNotificationTemplate: vi.fn(),
    useSaveAgencyBranding: vi.fn(),
    useSaveNotificationTemplate: vi.fn(),
    useUploadAgencyLogo: vi.fn(),
  },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./branding-queries", () => mocks.q);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => <span role="img" aria-label={alt} data-src={src} /> }));
vi.mock("sonner", () => ({ toast }));

let upload: Mutation;
let remove: Mutation;
let reset: Mutation;
let saveLook: Mutation;
let saveTpl: Mutation;

const branding = (over: Record<string, unknown> = {}) => ({ agencyName: "Deepa Staffing", updatedAt: "2026-11-01T10:00:00.000Z", accentColor: "#1F4E79", tagline: "People first", footerNote: "deepa.example.com", logo: null, ...over });
const logo = { fileName: "logo.png", width: 400, height: 100, sizeBytes: 20480 };
const template = (over: Record<string, unknown> = {}) => ({
  key: "INVOICE_MAIL",
  label: "Invoice mail",
  purpose: "Sent with an invoice.",
  subject: "Invoice {{number}}",
  body: "Hello {{name}}",
  isDefault: true,
  updatedAt: null,
  placeholders: [{ name: "number" }, { name: "name" }],
  previewSubject: "Invoice FA/0001",
  previewBody: "Hello Deepa",
  ...over,
});

function setup(opts: { branding?: unknown; templates?: unknown } = {}) {
  upload = mut();
  remove = mut();
  reset = mut();
  saveLook = mut();
  saveTpl = mut();
  mocks.q.useAgencyBranding.mockReturnValue(opts.branding ?? { data: branding(), error: null, isPending: false, refetch: vi.fn() });
  mocks.q.useAgencyLogo.mockReturnValue({ data: "data:image/png;base64,AAA" });
  mocks.q.useNotificationTemplates.mockReturnValue(opts.templates ?? { data: { items: [template()] }, error: null, isPending: false, refetch: vi.fn() });
  mocks.q.useUploadAgencyLogo.mockReturnValue(upload);
  mocks.q.useRemoveAgencyLogo.mockReturnValue(remove);
  mocks.q.useResetNotificationTemplate.mockReturnValue(reset);
  mocks.q.useSaveAgencyBranding.mockReturnValue(saveLook);
  mocks.q.useSaveNotificationTemplate.mockReturnValue(saveTpl);
  render(<BrandingSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("states", () => {
  it("shows a skeleton and a load error with retry", async () => {
    setup({ branding: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    expect(screen.queryByText("Logo")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ branding: { data: undefined, error: new ApiError(500, ["Branding failed."]), isPending: false, refetch } });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("shows a skeleton and a load error for the templates alone", async () => {
    setup({ templates: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    expect(screen.queryByText("Invoice mail")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ templates: { data: undefined, error: new ApiError(500, ["Templates failed."]), isPending: false, refetch } });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("logo", () => {
  it("says there is no logo yet and offers Upload logo, with the size rules", () => {
    setup();
    expect(screen.getByText("No logo yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload logo" })).toBeTruthy();
    expect(screen.getByText(/A PNG or JPEG, at most 512 KB/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove logo" })).toBeNull();
  });

  it("shows the stored logo with its name, size in pixels and file size, and Replace and Remove buttons", () => {
    setup({ branding: { data: branding({ logo }), error: null, isPending: false, refetch: vi.fn() } });
    expect(screen.getByRole("img", { name: "Deepa Staffing logo" })).toBeTruthy();
    expect(screen.getByText("logo.png")).toBeTruthy();
    expect(screen.getByText(/400 × 100 pixels/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace logo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove logo" })).toBeTruthy();
  });

  it("uploads the chosen file and toasts", async () => {
    const user = setup();
    const file = new File(["png"], "new.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Logo file"), file);
    const call = upload.mutate.mock.calls[0];
    expect(call[0]).toBe(file);
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Logo saved.");
  });

  it("refuses a file over the size limit without calling the API", async () => {
    const user = setup();
    const big = new File([new Uint8Array(LOGO_MAX_BYTES + 1)], "big.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Logo file"), big);
    expect(screen.getByText("The logo must be 512 KB or smaller.")).toBeTruthy();
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the upload is refused, and does nothing when no file is chosen", async () => {
    const user = setup();
    await user.upload(screen.getByLabelText("Logo file"), new File(["x"], "x.png", { type: "image/png" }));
    act(() => upload.mutate.mock.calls[0][1].onError(new ApiError(400, ["That is not a PNG or JPEG."])));
    expect(screen.getByText("That is not a PNG or JPEG.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Logo file"), { target: { files: [] } });
    expect(upload.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows Uploading while it runs", () => {
    mocks.q.useUploadAgencyLogo.mockReturnValue({ ...mut(), isPending: true });
    mocks.q.useAgencyBranding.mockReturnValue({ data: branding(), error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useNotificationTemplates.mockReturnValue({ data: { items: [] }, error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useRemoveAgencyLogo.mockReturnValue(mut());
    mocks.q.useSaveAgencyBranding.mockReturnValue(mut());
    render(<BrandingSection />);
    expect((screen.getByRole("button", { name: "Uploading…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks before removing, then removes and toasts; a refusal shows the API's sentence", async () => {
    const user = setup({ branding: { data: branding({ logo }), error: null, isPending: false, refetch: vi.fn() } });
    await user.click(screen.getByRole("button", { name: "Remove logo" }));
    expect(screen.getByText("Remove the logo?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove logo" }));
    const call = remove.mutate.mock.calls[0];
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Logo removed.");
    await user.click(screen.getByRole("button", { name: "Remove logo" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove logo" }));
    act(() => remove.mutate.mock.calls[1][1].onError(new ApiError(409, ["No logo to remove."])));
    expect(screen.getByText("No logo to remove.")).toBeTruthy();
  });
});

describe("invoice look", () => {
  it("prefills the stored values and saves colour uppercased with trimmed text", async () => {
    const user = setup();
    expect((screen.getByLabelText("Heading colour") as HTMLInputElement).value).toBe("#1F4E79");
    const colour = screen.getByLabelText("Heading colour");
    await user.clear(colour);
    await user.type(colour, "#abcdef");
    const tagline = screen.getByLabelText("Tagline");
    await user.clear(tagline);
    await user.type(tagline, "  Hiring right  ");
    await user.click(screen.getByRole("button", { name: "Save invoice look" }));
    const call = saveLook.mutate.mock.calls[0];
    expect(call[0]).toEqual({ accentColor: "#ABCDEF", tagline: "Hiring right", footerNote: "deepa.example.com" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Invoice look saved.");
  });

  it("follows the colour picker into the hex box, and falls back to black for an invalid hex", async () => {
    const user = setup({ branding: { data: branding({ accentColor: null, tagline: null, footerNote: null }), error: null, isPending: false, refetch: vi.fn() } });
    const picker = screen.getByLabelText("Colour picker") as HTMLInputElement;
    expect(picker.value).toBe("#000000");
    fireEvent.change(picker, { target: { value: "#ff0000" } });
    expect((screen.getByLabelText("Heading colour") as HTMLInputElement).value).toBe("#FF0000");
    await user.clear(screen.getByLabelText("Heading colour"));
    await user.type(screen.getByLabelText("Heading colour"), "red");
    expect((screen.getByLabelText("Colour picker") as HTMLInputElement).value).toBe("#000000");
  });

  it("shows the API's colour sentence by the field and a saving label", () => {
    mocks.q.useSaveAgencyBranding.mockReturnValue({ mutate: vi.fn(), isPending: true, error: new ApiError(400, ["Colour must be like #1F4E79."], undefined, { accentColor: ["Colour must be like #1F4E79."] }) });
    mocks.q.useAgencyBranding.mockReturnValue({ data: branding(), error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useNotificationTemplates.mockReturnValue({ data: { items: [] }, error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useUploadAgencyLogo.mockReturnValue(mut());
    mocks.q.useRemoveAgencyLogo.mockReturnValue(mut());
    render(<BrandingSection />);
    expect(screen.getByText("Colour must be like #1F4E79.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});

describe("mail wording", () => {
  it("shows each template's purpose, allowed placeholders and a preview with sample values", () => {
    setup();
    expect(screen.getByText("Sent with an invoice.")).toBeTruthy();
    expect(screen.getByText("You can use: {{number}}, {{name}}")).toBeTruthy();
    expect(screen.getByText("Invoice FA/0001")).toBeTruthy();
    expect(screen.getByText("Shipped wording")).toBeTruthy();
    expect(screen.getByText(/signed with your agency name, Deepa Staffing/)).toBeTruthy();
  });

  it("saves trimmed subject and message and toasts the template name", async () => {
    const user = setup({ templates: { data: { items: [template({ isDefault: false, updatedAt: "2026-11-01T10:00:00.000Z" })] }, error: null, isPending: false, refetch: vi.fn() } });
    const subject = screen.getByLabelText(/^Subject/);
    await user.clear(subject);
    await user.type(subject, "  New subject  ");
    await user.click(screen.getByRole("button", { name: "Save wording" }));
    const call = saveTpl.mutate.mock.calls[0];
    expect(call[0]).toEqual({ key: "INVOICE_MAIL", body: { subject: "New subject", body: "Hello {{name}}" } });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Invoice mail saved.");
  });

  it("disables reset on the shipped wording and resets custom wording", async () => {
    setup();
    expect((screen.getByRole("button", { name: "Reset to shipped wording" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    const user = setup({ templates: { data: { items: [template({ isDefault: false })] }, error: null, isPending: false, refetch: vi.fn() } });
    await user.click(screen.getByRole("button", { name: "Reset to shipped wording" }));
    expect(reset.mutate.mock.calls[0][0]).toBe("INVOICE_MAIL");
    act(() => reset.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Back to the shipped wording.");
  });

  it("shows the API's sentence for an unknown placeholder", () => {
    mocks.q.useSaveNotificationTemplate.mockReturnValue({ mutate: vi.fn(), isPending: false, error: new ApiError(400, ["{{oops}} is not a placeholder."]) });
    mocks.q.useAgencyBranding.mockReturnValue({ data: branding(), error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useNotificationTemplates.mockReturnValue({ data: { items: [template()] }, error: null, isPending: false, refetch: vi.fn() });
    mocks.q.useResetNotificationTemplate.mockReturnValue(mut());
    mocks.q.useUploadAgencyLogo.mockReturnValue(mut());
    mocks.q.useRemoveAgencyLogo.mockReturnValue(mut());
    mocks.q.useSaveAgencyBranding.mockReturnValue(mut());
    render(<BrandingSection />);
    expect(screen.getByText("{{oops}} is not a placeholder.")).toBeTruthy();
  });
});

describe("Accounts, read only", () => {
  it("drops upload, remove, save and reset buttons and disables every field", () => {
    mocks.role = "ACCOUNTS";
    setup({ branding: { data: branding({ logo }), error: null, isPending: false, refetch: vi.fn() } });
    expect(screen.queryByRole("button", { name: /logo/i })).toBeNull();
    expect(screen.queryByLabelText("Logo file")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save invoice look" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save wording" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset to shipped wording" })).toBeNull();
    expect(screen.getByLabelText("Tagline").matches(":disabled")).toBe(true);
    expect(screen.getByLabelText(/^Subject/).matches(":disabled")).toBe(true);
    expect(screen.queryByText(/A PNG or JPEG/)).toBeNull();
  });
});
