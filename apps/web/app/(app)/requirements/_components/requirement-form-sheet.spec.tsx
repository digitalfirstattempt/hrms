// @vitest-environment jsdom
import { REQUIREMENT_FILLED_RULE_LABEL, REQUIREMENT_PRIORITY_LABEL, REQUIREMENT_STATUS_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementFormSheet } from "./requirement-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({ useCreateRequirement: vi.fn(), useUpdateRequirement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
// The picker and the AI writer have their own specs; here they are small stand-ins.
vi.mock("./client-picker", () => ({
  ClientPicker: ({ selected, onSelect, error }: { selected: { title: string } | null; onSelect: (o: { id: string; title: string; detail: string }) => void; error?: string }) => (
    <div>
      <button type="button" onClick={() => onSelect({ id: "c1", title: "Deepa Textiles", detail: "Retail" })}>
        Pick client
      </button>
      <span>{selected ? `Chosen ${selected.title}` : "No client"}</span>
      {error && <span role="alert">{error}</span>}
    </div>
  ),
}));
vi.mock("./job-description-writer", () => ({
  JobDescriptionWriter: ({ getTitle, onDraft }: { getTitle: () => string; onDraft: (t: string) => void }) => (
    <div>
      <span data-testid="title-seen">{getTitle()}</span>
      <button type="button" onClick={() => onDraft("AI draft text")}>
        Fake draft
      </button>
      <button type="button" onClick={() => alert(getTitle())}>
        Read title
      </button>
    </div>
  ),
}));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();
const onSaved = vi.fn();

const requirement = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    title: "Support executive",
    openings: 4,
    status: "ON_HOLD",
    priority: "HIGH",
    filledRule: "HOLD",
    autoReopen: false,
    location: "Pune",
    description: "Old text",
    feePaise: 2500050,
    client: { id: "c1", name: "Deepa Textiles" },
    ...over,
  }) as unknown as Requirement;

const show = (r: Requirement | null = null, open = true) =>
  render(<RequirementFormSheet requirement={r} open={open} onOpenChange={onOpenChange} onSaved={onSaved} />);

const choose = async (user: ReturnType<typeof userEvent.setup>, trigger: string, option: string) => {
  await user.click(screen.getByRole("combobox", { name: trigger }));
  await user.click(screen.getByRole("option", { name: option }));
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateRequirement.mockReturnValue(create);
  q.useUpdateRequirement.mockReturnValue(update);
});
afterEach(cleanup);

describe("RequirementFormSheet add", () => {
  it("renders nothing while closed", () => {
    show(null, false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("requires a client before it sends anything", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Job title/), "Support");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.getByText("Choose a client.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates with the client, trimmed text, defaults and a null fee", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole("heading", { name: "Add requirement" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/^Job title/), "  Support executive ");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    const [body] = create.mutate.mock.calls[0] as [Record<string, unknown>];
    expect(body).toEqual({
      clientId: "c1",
      title: "Support executive",
      openings: 1,
      status: "OPEN",
      priority: "MEDIUM",
      filledRule: "OFF",
      autoReopen: true,
      location: null,
      description: null,
      feePaise: null,
    });
    expect(update.mutate).not.toHaveBeenCalled();
  });

  it("sends the chosen selects, openings, location, fee in paise and description", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/^Job title/), "Support");
    const openings = screen.getByLabelText(/^Openings/);
    await user.clear(openings);
    await user.type(openings, "12");
    await user.type(screen.getByLabelText("Location"), " Pune ");
    await choose(user, "Status", REQUIREMENT_STATUS_LABEL.CLOSED);
    await choose(user, "Priority", REQUIREMENT_PRIORITY_LABEL.LOW);
    await choose(user, "When all openings are filled", REQUIREMENT_FILLED_RULE_LABEL.CLOSE);
    await choose(user, "Open it again if a joiner leaves", "No");
    await user.type(screen.getByLabelText("Fee (₹)"), "25000.50");
    await user.type(screen.getByLabelText("Job description"), "  Night shift ");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(create.mutate.mock.calls[0]?.[0]).toEqual({
      clientId: "c1",
      title: "Support",
      openings: 12,
      status: "CLOSED",
      priority: "LOW",
      filledRule: "CLOSE",
      autoReopen: false,
      location: "Pune",
      description: "Night shift",
      feePaise: 2500050,
    });
  });

  it("keeps the reopen choice off while the filled rule does nothing", () => {
    show();
    expect(screen.getByRole("combobox", { name: "Open it again if a joiner leaves" }).hasAttribute("disabled")).toBe(true);
  });

  it("rejects a fee that is not rupees and keeps the form", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/^Job title/), "Support");
    await user.type(screen.getByLabelText("Fee (₹)"), "abc");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.getByText("Enter the fee in rupees, like 25000 or 25000.50.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("toasts and hands the saved requirement over on success", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.type(screen.getByLabelText(/^Job title/), "Support");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    const options = create.mutate.mock.calls[0]?.[1] as { onSuccess: (r: Requirement) => void };
    act(() => options.onSuccess({ id: "r9", title: "Support" } as Requirement));
    expect(toast.success).toHaveBeenCalledWith("Support added.");
    expect(onSaved).toHaveBeenCalledWith({ id: "r9", title: "Support" });
  });

  it("shows the API's refusal and a saving state", () => {
    create.error = new ApiError(409, ["A requirement with this title already exists."]);
    create.isPending = true;
    show();
    expect(screen.getByText("A requirement with this title already exists.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("cancels", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("RequirementFormSheet edit", () => {
  it("starts from the requirement, names the client read-only and cannot change it", () => {
    show(requirement());
    expect(screen.getByRole("heading", { name: "Edit requirement" })).toBeTruthy();
    expect(screen.getByText("Support executive · Deepa Textiles")).toBeTruthy();
    const client = screen.getByLabelText("Client") as HTMLInputElement;
    expect(client.value).toBe("Deepa Textiles");
    expect(client.readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
    expect((screen.getByLabelText(/^Job title/) as HTMLInputElement).value).toBe("Support executive");
    expect((screen.getByLabelText(/^Openings/) as HTMLInputElement).value).toBe("4");
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe("Pune");
    expect((screen.getByLabelText("Fee (₹)") as HTMLInputElement).value).toBe("25000.50");
    expect((screen.getByLabelText("Job description") as HTMLTextAreaElement).value).toBe("Old text");
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe(REQUIREMENT_STATUS_LABEL.ON_HOLD);
    expect(screen.getByRole("combobox", { name: "Open it again if a joiner leaves" }).textContent).toBe("No");
  });

  it("sends the edit with the requirement's id and no client", async () => {
    const user = userEvent.setup();
    show(requirement());
    const title = screen.getByLabelText(/^Job title/);
    await user.clear(title);
    await user.type(title, "Senior support");
    await user.clear(screen.getByLabelText("Fee (₹)"));
    await user.clear(screen.getByLabelText("Location"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate.mock.calls[0]?.[0]).toEqual({
      id: "r1",
      body: {
        title: "Senior support",
        openings: 4,
        status: "ON_HOLD",
        priority: "HIGH",
        filledRule: "HOLD",
        autoReopen: false,
        location: null,
        description: "Old text",
        feePaise: null,
      },
    });
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("leaves the fee empty for a requirement that uses the client's fee, and toasts the update", async () => {
    const user = userEvent.setup();
    show(requirement({ feePaise: null, description: null, location: null }));
    expect((screen.getByLabelText("Fee (₹)") as HTMLInputElement).value).toBe("");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const options = update.mutate.mock.calls[0]?.[1] as { onSuccess: (r: Requirement) => void };
    act(() => options.onSuccess({ id: "r1", title: "Support executive" } as Requirement));
    expect(toast.success).toHaveBeenCalledWith("Support executive updated.");
    expect(onSaved).toHaveBeenCalled();
  });
});

describe("RequirementFormSheet AI draft", () => {
  it("passes the typed title to the writer", async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    show();
    await user.type(screen.getByLabelText(/^Job title/), "  Support ");
    await user.click(screen.getByRole("button", { name: "Read title" }));
    expect(alertSpy).toHaveBeenCalledWith("Support");
    alertSpy.mockRestore();
  });

  it("replaces an empty description with the draft, says so, and Undo restores it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Fake draft" }));
    expect((screen.getByLabelText("Job description") as HTMLTextAreaElement).value).toBe("AI draft text");
    expect(toast.success).toHaveBeenCalledWith("Draft added. Check it and edit it before you save.");
    expect(screen.getByText("The AI draft replaced an empty description.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect((screen.getByLabelText("Job description") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says the draft replaced the user's text, and typing afterwards drops the Undo", async () => {
    const user = userEvent.setup();
    show(requirement());
    await user.click(screen.getByRole("button", { name: "Fake draft" }));
    const notice = screen.getByText("The AI draft replaced your text.");
    expect(within(notice.parentElement as HTMLElement).getByRole("button", { name: "Undo" })).toBeTruthy();
    await user.type(screen.getByLabelText("Job description"), "!");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
