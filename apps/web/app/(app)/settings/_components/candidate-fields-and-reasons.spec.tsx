// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateFieldsSection } from "./candidate-fields-section";
import { RejectionReasonsSection } from "./rejection-reasons-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({
  useCandidateFields: vi.fn(),
  fieldQ: { useCreateCandidateField: vi.fn(), useUpdateCandidateField: vi.fn(), useArchiveCandidateField: vi.fn() },
  reasonQ: { useRejectionReasons: vi.fn(), useRejectionAnalytics: vi.fn(), useCreateRejectionReason: vi.fn(), useUpdateRejectionReason: vi.fn(), useArchiveRejectionReason: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: hooks.useCandidateFields }));
vi.mock("./candidate-field-queries", () => hooks.fieldQ);
vi.mock("./rejection-reason-queries", () => hooks.reasonQ);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let archive: Mutation;

const field = (over: Record<string, unknown> = {}) => ({ id: "f1", label: "Preferred shift", type: "SELECT", options: ["Day", "Night"], hint: null, hiddenFromRoles: [], requiredAtSubmission: false, ...over });
const result = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("CandidateFieldsSection", () => {
  function setup(list: unknown = result([field()])) {
    create = mut();
    update = mut();
    archive = mut();
    hooks.useCandidateFields.mockReturnValue(list);
    hooks.fieldQ.useCreateCandidateField.mockReturnValue(create);
    hooks.fieldQ.useUpdateCandidateField.mockReturnValue(update);
    hooks.fieldQ.useArchiveCandidateField.mockReturnValue(archive);
    render(<CandidateFieldsSection />);
    return userEvent.setup();
  }

  it("prints the type, options, hint, and what is required or hidden", () => {
    setup(result([field({ hint: "Pick one" }), field({ id: "f2", label: "Notice", type: "NUMBER", options: [], requiredAtSubmission: true, hiddenFromRoles: ["RECRUITER", "TL"] }), field({ id: "f3", label: "Both", type: "TEXT", options: [], hiddenFromRoles: ["MANAGER"] })]));
    expect(screen.getByText("Choice from a list · Day, Night")).toBeTruthy();
    expect(screen.getByText("Pick one")).toBeTruthy();
    expect(screen.getByText("Required before submitting · Hidden from Recruiter, Team Lead")).toBeTruthy();
    expect(screen.getByText("Hidden from Manager")).toBeTruthy();
  });

  it("disables Add at the maximum and shows empty, loading and error states", async () => {
    setup(result([field()], { total: 30 }));
    const add = screen.getByRole("button", { name: /Add field/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("At most 30 fields");
    cleanup();
    setup(result([], { total: 0 }));
    expect(screen.getByText("No custom fields")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Fields failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("archives after a confirm, toasting success and the API's refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Preferred shift" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("f1");
    act(() => archive.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Preferred shift archived.");
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
  });

  it("requires a name, and options for a select list", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.selectOptions(screen.getByLabelText(/^Type/), "SELECT");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the field.")).toBeTruthy();
    expect(screen.getByText("Give at least one option.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("refuses a required field that is also hidden from a role", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.type(screen.getByLabelText(/^Name/), "Notice");
    await user.click(screen.getByRole("checkbox", { name: "Recruiter" }));
    await user.click(screen.getByRole("checkbox", { name: /Required before a candidate is submitted/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("A field that is required at submission cannot be hidden from anyone.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates a select field with one option per line, blanks dropped, and the hint and hidden roles", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.type(screen.getByLabelText(/^Name/), "  Shift  ");
    await user.selectOptions(screen.getByLabelText(/^Type/), "SELECT");
    await user.type(screen.getByLabelText(/^Options/), "Day{Enter}{Enter}  Night  ");
    await user.type(screen.getByLabelText("Hint"), " Pick one ");
    await user.click(screen.getByRole("checkbox", { name: "Recruiter" }));
    await user.click(screen.getByRole("checkbox", { name: "Recruiter" }));
    await user.click(screen.getByRole("checkbox", { name: "Manager" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({ label: "Shift", hint: "Pick one", hiddenFromRoles: ["MANAGER"], requiredAtSubmission: false, options: ["Day", "Night"], type: "SELECT" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Field added.");
  });

  it("sends no options for a non-select type and a null hint when blank", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.type(screen.getByLabelText(/^Name/), "Notice");
    await user.click(screen.getByRole("checkbox", { name: /Required before a candidate is submitted/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ label: "Notice", hint: null, hiddenFromRoles: [], requiredAtSubmission: true, type: "TEXT" });
  });

  it("edits with the type locked, by id, prefilled", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Preferred shift" }));
    expect((screen.getByLabelText(/^Type/) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText("The type cannot change once the field is added.")).toBeTruthy();
    expect((screen.getByLabelText(/^Options/) as HTMLTextAreaElement).value).toBe("Day\nNight");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "f1", body: { label: "Preferred shift", hint: null, hiddenFromRoles: [], requiredAtSubmission: false, options: ["Day", "Night"] } });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Field saved.");
  });

  it("shows the API's sentence and a saving label, and Cancel closes", async () => {
    const user = setup();
    update.error = new ApiError(409, ["That name is taken."]);
    update.isPending = true;
    await user.click(screen.getByRole("button", { name: "Edit Preferred shift" }));
    expect(screen.getByText("That name is taken.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("RejectionReasonsSection", () => {
  const reason = (over: Record<string, unknown> = {}) => ({ id: "x1", label: "Salary too high", vendorFeedback: "Budget is lower than expected.", ...over });
  function setup(list: unknown = result([reason()]), analytics: unknown = { data: { items: [{ reasonId: "x1", count: 4 }, { reasonId: null, count: 2 }] } }) {
    create = mut();
    update = mut();
    archive = mut();
    hooks.reasonQ.useRejectionReasons.mockReturnValue(list);
    hooks.reasonQ.useRejectionAnalytics.mockReturnValue(analytics);
    hooks.reasonQ.useCreateRejectionReason.mockReturnValue(create);
    hooks.reasonQ.useUpdateRejectionReason.mockReturnValue(update);
    hooks.reasonQ.useArchiveRejectionReason.mockReturnValue(archive);
    render(<RejectionReasonsSection />);
    return userEvent.setup();
  }

  it("prints how many candidates each reason accounts for, and those dropped with none", () => {
    setup();
    expect(screen.getByText("4 dropped")).toBeTruthy();
    expect(screen.getByText("2 dropped with no reason")).toBeTruthy();
    expect(screen.getByText("Budget is lower than expected.")).toBeTruthy();
  });

  it("shows zero counts while the analytics are still loading", () => {
    setup(result([reason()]), { data: undefined });
    expect(screen.getByText("0 dropped")).toBeTruthy();
    expect(screen.getByText("0 dropped with no reason")).toBeTruthy();
  });

  it("disables Add at the maximum and shows empty, loading and error states", async () => {
    setup(result([reason()], { total: 50 }));
    expect((screen.getByRole("button", { name: /Add reason/ }) as HTMLButtonElement).title).toBe("At most 50 reasons");
    cleanup();
    setup(result([], { total: 0 }));
    expect(screen.getByText("No rejection reasons")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Reasons failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the reasons", async () => {
    const user = setup(result([reason()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.reasonQ.useRejectionReasons).toHaveBeenLastCalledWith(2, expect.any(Number));
  });

  it("archives after a confirm, toasting success and the refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Salary too high" }));
    expect(screen.getByText(/Candidates already dropped for it keep it/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    act(() => archive.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Salary too high archived.");
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
  });

  it("requires a name and the vendor feedback", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add reason/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the reason.")).toBeTruthy();
    expect(screen.getByText("Enter what the vendor is told.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates with trimmed text and toasts", async () => {
    const user = setup(result([]));
    await user.click(screen.getByRole("button", { name: /Add reason/ }));
    await user.type(screen.getByLabelText(/^Name/), "  Salary too high  ");
    await user.type(screen.getByLabelText(/^Vendor feedback/), "  Budget is lower.  ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({ label: "Salary too high", vendorFeedback: "Budget is lower." });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Reason added.");
  });

  it("edits by id, prefilled, and toasts Reason saved", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Salary too high" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Salary too high");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "x1", body: { label: "Salary too high", vendorFeedback: "Budget is lower than expected." } });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Reason saved.");
  });

  it("shows the API's sentence and a saving label, and Cancel closes", async () => {
    const user = setup();
    update.error = new ApiError(409, ["That reason exists."]);
    update.isPending = true;
    await user.click(screen.getByRole("button", { name: "Edit Salary too high" }));
    expect(screen.getByText("That reason exists.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
