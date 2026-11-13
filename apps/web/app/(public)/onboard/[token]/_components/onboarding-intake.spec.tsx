// @vitest-environment jsdom
import { CLIENT_ONBOARDING_MAX_CONTACTS } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OnboardingIntake } from "./onboarding-intake";

installDomPolyfills();

type Options = { onSuccess?: (value: unknown) => void };
const mocks = vi.hoisted(() => ({
  link: { isPending: false, error: null as unknown, data: undefined as unknown, refetch: vi.fn() },
  submit: { mutate: vi.fn(), error: null as unknown, isPending: false },
  upload: { mutate: vi.fn(), error: null as unknown, isPending: false },
}));
vi.mock("./queries", () => ({
  useOnboardingLink: () => mocks.link,
  useSubmitOnboarding: () => mocks.submit,
  useUploadOnboardingDocument: () => mocks.upload,
}));

const LINK = { companyHint: null as string | null, submitted: false, documentCount: 0, maxDocuments: 3 };

beforeEach(() => {
  mocks.link.isPending = false;
  mocks.link.error = null;
  mocks.link.data = { ...LINK };
  mocks.link.refetch.mockReset();
  mocks.submit.mutate.mockReset();
  mocks.submit.error = null;
  mocks.submit.isPending = false;
  mocks.upload.mutate.mockReset();
  mocks.upload.error = null;
  mocks.upload.isPending = false;
});
afterEach(cleanup);

describe("OnboardingIntake link states", () => {
  it("shows a skeleton while the link loads", () => {
    mocks.link.isPending = true;
    const { container } = render(<OnboardingIntake token="t" />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  });

  it("says a missing link is not valid, with no retry", () => {
    mocks.link.error = new ApiError(404, ["Not found"]);
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("This link is not valid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the sentence for another failure and retries", async () => {
    mocks.link.error = new ApiError(500, ["Server broke"]);
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText("Server broke")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.link.refetch).toHaveBeenCalled();
  });
});

describe("OnboardingIntake details", () => {
  it("greets by the company the staff named, else asks generally", () => {
    mocks.link.data = { ...LINK, companyHint: "Deepa Textiles" };
    const { unmount } = render(<OnboardingIntake token="t" />);
    expect(screen.getByText("Welcome, Deepa Textiles")).toBeTruthy();
    unmount();
    mocks.link.data = { ...LINK };
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("Tell us about your company")).toBeTruthy();
  });

  it("sends the trimmed details with empty optional fields as null", async () => {
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Company name/), "  Deepa Textiles ");
    await user.type(screen.getByLabelText(/^Name/), "Deepa");
    await user.type(screen.getByLabelText("City"), "Pune");
    await user.click(screen.getByRole("button", { name: "Send details" }));
    expect(mocks.submit.mutate).toHaveBeenCalledWith(
      {
        companyName: "Deepa Textiles",
        industry: null,
        gstin: null,
        address: null,
        city: "Pune",
        state: null,
        contacts: [{ name: "Deepa", designation: null, email: null, phone: null }],
      },
      expect.any(Object),
    );
  });

  it("adds contacts up to the limit and removes one, but never the main contact", async () => {
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    expect(screen.queryByRole("button", { name: /Remove contact 1/ })).toBeNull();
    for (let i = 1; i < CLIENT_ONBOARDING_MAX_CONTACTS; i++) await user.click(screen.getByRole("button", { name: "Add another contact" }));
    expect(screen.queryByRole("button", { name: "Add another contact" })).toBeNull();
    expect(screen.getByText("Main contact")).toBeTruthy();
    expect(screen.getByText("Contact 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove contact 2" }));
    expect(screen.getByRole("button", { name: "Add another contact" })).toBeTruthy();
  });

  it("shows the API's sentence by a contact field and Sending while it runs", () => {
    mocks.submit.error = new ApiError(400, ["Email is not valid."], undefined, { "contacts.0.email": ["Email is not valid."] });
    mocks.submit.isPending = true;
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("Email is not valid.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves to documents with the reference once the details are accepted", async () => {
    mocks.submit.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ reference: "ONB-0001" }));
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Company name/), "Deepa Textiles");
    await user.type(screen.getByLabelText(/^Name/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Send details" }));
    expect(screen.getByText("Details received")).toBeTruthy();
    expect(screen.getByText("ONB-0001")).toBeTruthy();
    expect(screen.getByText("Documents")).toBeTruthy();
    expect(screen.queryByLabelText(/^Company name/)).toBeNull();
  });
});

describe("OnboardingIntake documents", () => {
  beforeEach(() => {
    mocks.link.data = { ...LINK, submitted: true, documentCount: 1 };
  });

  it("goes straight to documents for a link whose details were already sent", () => {
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("Details received")).toBeTruthy();
    expect(screen.getByText("1 of 3 documents sent.")).toBeTruthy();
  });

  it("asks for a file before uploading", async () => {
    render(<OnboardingIntake token="t" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Upload document" }));
    expect(screen.getByText("Choose a document to upload.")).toBeTruthy();
    expect(mocks.upload.mutate).not.toHaveBeenCalled();
  });

  it.each([
    ["scan.exe", "x", "The document must be a PDF, JPG or PNG file."],
    ["scan.pdf", "", "The document is empty."],
  ])("refuses %s before sending it", async (name, content, message) => {
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText(/^File/), new File([content], name));
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(screen.getByText(message)).toBeTruthy();
    expect(mocks.upload.mutate).not.toHaveBeenCalled();
  });

  it("refuses a file over the size limit", async () => {
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    const big = new File(["x"], "big.pdf");
    Object.defineProperty(big, "size", { value: 50 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/^File/), big);
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(screen.getByText(/or smaller\.$/)).toBeTruthy();
    expect(mocks.upload.mutate).not.toHaveBeenCalled();
  });

  it("uploads a good file with its kind and lists it", async () => {
    mocks.upload.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ fileName: "gst.pdf", kind: "GST_CERTIFICATE", sizeBytes: 2048 }));
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText(/^File/), new File(["x"], "gst.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(mocks.upload.mutate).toHaveBeenCalledWith({ kind: "GST_CERTIFICATE", file: expect.objectContaining({ name: "gst.pdf" }) }, expect.any(Object));
    expect(screen.getByRole("list", { name: "Documents sent" }).textContent).toContain("gst.pdf");
  });

  it("lets the person choose what the document is", async () => {
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getAllByRole("option")[1]);
    await user.upload(screen.getByLabelText(/^File/), new File(["x"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(mocks.upload.mutate.mock.calls[0][0].kind).not.toBe("GST_CERTIFICATE");
  });

  it("shows Uploading while it runs and the API's sentence on failure", () => {
    mocks.upload.isPending = true;
    mocks.upload.error = new ApiError(400, ["Too many documents."]);
    render(<OnboardingIntake token="t" />);
    expect(screen.getByRole("button", { name: "Uploading…" })).toBeTruthy();
    expect(screen.getByText("Too many documents.")).toBeTruthy();
  });

  it("stops offering uploads once the limit is reached", () => {
    mocks.link.data = { ...LINK, submitted: true, documentCount: 3 };
    render(<OnboardingIntake token="t" />);
    expect(screen.getByText("You have sent the most documents we can take.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload document" })).toBeNull();
  });

  it("thanks the person when done, mentioning documents only when some were sent", async () => {
    render(<OnboardingIntake token="t" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "I am done" }));
    expect(screen.getByText("Thank you")).toBeTruthy();
    expect(screen.getByText(/and documents/)).toBeTruthy();
    cleanup();

    mocks.link.data = { ...LINK, submitted: true, documentCount: 0 };
    render(<OnboardingIntake token="t" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "I am done" }));
    expect(screen.queryByText(/and documents/)).toBeNull();
  });

  it("includes the reference in the thank-you after sending details in this visit", async () => {
    mocks.link.data = { ...LINK };
    mocks.submit.mutate.mockImplementation((_body: unknown, options: Options) => options.onSuccess?.({ reference: "ONB-0002" }));
    render(<OnboardingIntake token="t" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Company name/), "Deepa Textiles");
    await user.type(screen.getByLabelText(/^Name/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Send details" }));
    await user.click(screen.getByRole("button", { name: "I am done" }));
    expect(screen.getByText("ONB-0002")).toBeTruthy();
  });
});
