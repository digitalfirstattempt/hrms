// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { apiOk } from "@/lib/testing/paged-picker";
import { InlineRequirementForm, inlineRequirementBody } from "./inline-requirement-form";

const api = vi.hoisted(() => ({ POST: vi.fn(), GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
// The signed-in role: the client's questions (T-2460) are read and added by the Owner and Managers only.
const session = vi.hoisted(() => ({ role: "RECRUITER" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: session.role }) }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const refused = (statusCode: number, message: string | string[], fields?: Record<string, string[]>) => ({
  data: undefined,
  error: { statusCode, message, ...(fields ? { fields } : {}) },
  response: { ok: false, status: statusCode },
});

const DEFAULTS = { priority: "MEDIUM", filledRule: "OFF", autoReopen: true, showClientName: false };

function renderForm() {
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const onOuterSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(
    <QueryClientProvider client={queryClient}>
      <form onSubmit={onOuterSubmit}>
        <InlineRequirementForm clientId="cl1" onCreated={onCreated} onCancel={onCancel} />
      </form>
    </QueryClientProvider>,
  );
  return { onCreated, onCancel, invalidate, onOuterSubmit };
}

beforeEach(() => {
  installDomPolyfills();
  api.POST.mockReset();
  api.GET.mockReset().mockResolvedValue(apiOk({ items: [] }));
  session.role = "RECRUITER";
});
afterEach(cleanup);

/** The client's own questions (T-2457) on the saved requirement: the sheet must ask them for a requirement added here too. */
const FIELDS = [{ id: "f1", label: "Shift", type: "CHOICE" as const, options: ["Day"], required: true }];

describe("inlineRequirementBody (T-2459)", () => {
  it("builds the body for the chosen client with the trimmed title and the API's defaults", () => {
    expect(inlineRequirementBody("cl1", "  Cook ", " 3 ")).toEqual({ body: { clientId: "cl1", title: "Cook", openings: 3, ...DEFAULTS }, errors: {} });
  });

  it("an empty title is refused", () => {
    expect(inlineRequirementBody("cl1", "  ", "1")).toEqual({ body: null, errors: { title: "Enter the job title." } });
  });

  it.each([
    ["", "Openings must be a whole number."],
    ["1.5", "Openings must be a whole number."],
    ["abc", "Openings must be a whole number."],
    ["0", "Openings must be 1 or more."],
    ["-2", "Openings must be 1 or more."],
    ["1001", "Openings can be at most 1000."],
  ])("openings %j: %s", (openings, sentence) => {
    expect(inlineRequirementBody("cl1", "Cook", openings)).toEqual({ body: null, errors: { openings: sentence } });
  });

  it.each([["1"], ["1000"]])("openings %s is fine (the bounds)", (openings) => {
    expect(inlineRequirementBody("cl1", "Cook", openings).body).toMatchObject({ openings: Number(openings) });
  });

  it("names both problems at once", () => {
    expect(inlineRequirementBody("cl1", "", "0").errors).toEqual({ title: "Enter the job title.", openings: "Openings must be 1 or more." });
  });
});

describe("InlineRequirementForm (T-2459)", () => {
  it("is not a nested form: its buttons do not submit the sheet", () => {
    renderForm();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    for (const button of screen.getAllByRole("button")) expect(button.getAttribute("type")).toBe("button");
  });

  it("starts at one opening and asks for the title", async () => {
    const user = userEvent.setup();
    renderForm();
    expect((screen.getByLabelText(/Openings/) as HTMLInputElement).value).toBe("1");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.getByText("Enter the job title.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("refuses zero openings without sending", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook");
    await user.clear(screen.getByLabelText(/Openings/));
    await user.type(screen.getByLabelText(/Openings/), "0");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.getByText("Openings must be 1 or more.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("posts the requirement for the client and hands back the new one with the client's required fields", async () => {
    api.POST.mockResolvedValue(
      apiOk({ id: "req7", code: 7, title: "Cook", client: { id: "cl1", code: 1, name: "Deepa Foods", requiredSubmissionFields: ["resume"], submissionCustomFields: FIELDS } }),
    );
    const user = userEvent.setup();
    const { onCreated, invalidate } = renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook");
    await user.clear(screen.getByLabelText(/Openings/));
    await user.type(screen.getByLabelText(/Openings/), "2");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(api.POST).toHaveBeenCalledWith("/requirements", { body: { clientId: "cl1", title: "Cook", openings: 2, ...DEFAULTS } });
    expect(onCreated).toHaveBeenCalledWith({ id: "req7", title: "Cook", detail: "REQ-0007 · Deepa Foods", requiredFields: ["resume"], clientFields: FIELDS, clientId: "cl1" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["requirement-picker"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["client-picker"] });
  });

  it("shows the API's sentence when the client is not approved (409)", async () => {
    const sentence = "This client is not approved yet. A Manager or the Owner must approve it before it can get requirements.";
    api.POST.mockResolvedValue(refused(409, sentence));
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("puts a 400's field sentence by its field and not again in the note", async () => {
    api.POST.mockResolvedValue(refused(400, ["Openings can be at most 1000."], { openings: ["Openings can be at most 1000."] }));
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(await screen.findAllByText("Openings can be at most 1000.")).toHaveLength(1);
  });

  it("Enter in an input saves this form only, never the sheet's outer form (T-2456a)", async () => {
    api.POST.mockResolvedValue(
      apiOk({ id: "req7", code: 7, title: "Cook", client: { id: "cl1", code: 1, name: "Deepa Foods", requiredSubmissionFields: [], submissionCustomFields: [] } }),
    );
    const user = userEvent.setup();
    const { onCreated, onOuterSubmit } = renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook{Enter}");
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(api.POST).toHaveBeenCalledTimes(1);
    expect(api.POST.mock.calls[0][1].body).toMatchObject({ clientId: "cl1", title: "Cook", openings: 1 });
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });

  it("Enter in Openings with a bad number shows the check and submits nothing (T-2456a)", async () => {
    const user = userEvent.setup();
    const { onOuterSubmit } = renderForm();
    await user.type(screen.getByLabelText(/Job title/), "Cook");
    await user.clear(screen.getByLabelText(/Openings/));
    await user.type(screen.getByLabelText(/Openings/), "0{Enter}");
    expect(screen.getByText("Openings must be 1 or more.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });

  it("Cancel calls onCancel", async () => {
    const user = userEvent.setup();
    const { onCancel } = renderForm();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("InlineRequirementForm client questions (T-2460)", () => {
  it.each(["BOSS", "MANAGER"])("lists the client's questions read-only for %s, with Add question", async (role) => {
    session.role = role;
    api.GET.mockResolvedValue(apiOk({ items: [{ ...FIELDS[0], position: 0 }] }));
    renderForm();
    expect(await screen.findByText("Shift")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
    expect(api.GET).toHaveBeenCalledWith("/clients/{clientId}/custom-submission-fields", { params: { path: { clientId: "cl1" } } });
  });

  it("says when the client has no questions yet", async () => {
    session.role = "BOSS";
    renderForm();
    expect(await screen.findByText("No client questions yet")).toBeTruthy();
  });

  it.each(["TL", "RECRUITER"])("shows and reads no questions for %s", (role) => {
    session.role = role;
    renderForm();
    expect(screen.queryByText("Client questions")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("Enter in the Add question dialog saves the question, not the requirement nor the sheet", async () => {
    session.role = "BOSS";
    api.POST.mockResolvedValue(apiOk({ id: "f9", label: "Night shifts", type: "TEXT", options: [], required: false, position: 0 }));
    const user = userEvent.setup();
    const { onCreated, onOuterSubmit } = renderForm();
    await user.click(await screen.findByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts{Enter}");
    await waitFor(() => expect(api.POST).toHaveBeenCalledTimes(1));
    expect(api.POST.mock.calls[0][0]).toBe("/clients/{clientId}/custom-submission-fields");
    expect(onCreated).not.toHaveBeenCalled();
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });
});
