// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeadFormSheet } from "./lead-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({ useCreateLead: vi.fn(), useUpdateLead: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();
const onSaved = vi.fn();

const lead = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  name: "Deepa One",
  phone: "9876543210",
  email: "d@example.com",
  source: "LINKEDIN",
  skills: "Java",
  experienceMonths: 30,
  location: "Pune",
  notes: "Call after 5",
  ...over,
});
const show = (l: unknown = null) => render(<LeadFormSheet lead={l as never} open onOpenChange={onOpenChange} onSaved={onSaved} />);

async function chooseSource(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateLead.mockReturnValue(create);
  q.useUpdateLead.mockReturnValue(update);
});
afterEach(cleanup);

describe("LeadFormSheet add", () => {
  it("needs a source before it sends anything", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "Deepa New");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Add lead" }));
    expect(screen.getByText("Choose where the lead came from.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("refuses experience that is not a number of years", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "Deepa New");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await chooseSource(user, "Naukri");
    await user.type(screen.getByLabelText("Experience (years)"), "two");
    await user.click(screen.getByRole("button", { name: "Add lead" }));
    expect(screen.getByText(/Enter the years of experience/)).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends the exact body with years as months, then toasts and hands the lead back", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "  Deepa New ");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await chooseSource(user, "Naukri");
    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.type(screen.getByLabelText("Experience (years)"), "2.5");
    await user.type(screen.getByLabelText("Location"), "Delhi");
    await user.type(screen.getByLabelText("Skills"), "Sales");
    await user.type(screen.getByLabelText("Notes"), "Hot lead");
    await user.click(screen.getByRole("button", { name: "Add lead" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { name: "Deepa New", phone: "9876543210", email: "new@example.com", source: "NAUKRI", skills: "Sales", experienceMonths: 30, location: "Delhi", notes: "Hot lead" },
      expect.any(Object),
    );
    const saved = { id: "l9", name: "Deepa New" };
    (create.mutate.mock.calls[0]![1] as { onSuccess: (l: unknown) => void }).onSuccess(saved);
    expect(toast.success).toHaveBeenCalledWith("Deepa New added to leads.");
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("sends nulls for every optional field left empty", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Full name/), "Deepa Min");
    await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
    await chooseSource(user, "Apna");
    await user.click(screen.getByRole("button", { name: "Add lead" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({ name: "Deepa Min", phone: "9876543210", email: null, source: "APNA", skills: null, experienceMonths: null, location: null, notes: null });
  });

  it("shows the API's sentence by the phone field for a 400 and the conflict for a 409", () => {
    create.error = new ApiError(400, ["Enter a valid mobile number."], undefined, { phone: ["Enter a valid mobile number."] });
    const view = show();
    expect(screen.getByText("Enter a valid mobile number.")).toBeTruthy();
    view.unmount();
    create.error = new ApiError(409, ["That phone number is already a lead."]);
    show();
    expect(screen.getByText("That phone number is already a lead.")).toBeTruthy();
  });

  it("disables the button while saving; Cancel closes", async () => {
    create.isPending = true;
    show();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("LeadFormSheet edit", () => {
  it("fills the form from the lead and sends an update by id", async () => {
    const user = userEvent.setup();
    show(lead());
    expect(screen.getByText("Edit lead", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText("Experience (years)") as HTMLInputElement).value).toBe("2.5");
    await user.clear(screen.getByLabelText("Location"));
    await user.type(screen.getByLabelText("Location"), "Mumbai");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      { id: "l1", body: { name: "Deepa One", phone: "9876543210", email: "d@example.com", source: "LINKEDIN", skills: "Java", experienceMonths: 30, location: "Mumbai", notes: "Call after 5" } },
      expect.any(Object),
    );
    (update.mutate.mock.calls[0]![1] as { onSuccess: (l: unknown) => void }).onSuccess({ id: "l1", name: "Deepa One" });
    expect(toast.success).toHaveBeenCalledWith("Deepa One updated.");
  });

  it("handles a lead with no optional details", () => {
    show(lead({ email: null, skills: null, experienceMonths: null, location: null, notes: null }));
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Experience (years)") as HTMLInputElement).value).toBe("");
  });
});
