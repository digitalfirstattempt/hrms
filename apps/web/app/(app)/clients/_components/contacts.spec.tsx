// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientContacts } from "./client-contacts";
import { ContactForm } from "./contact-form";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({ useClientContacts: vi.fn(), useCreateContact: vi.fn(), useUpdateContact: vi.fn(), useArchiveContact: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./escalation-matrix", () => ({ EscalationMatrix: () => <p>matrix</p> }));

let create: Mutation;
let update: Mutation;
let archive: Mutation;
const onDone = vi.fn();

const contact = (over: Record<string, unknown> = {}) => ({
  id: "k1",
  name: "Deepa HR",
  designation: "HR manager",
  email: "hr@example.test",
  phone: "+91 98765 43210",
  function: "HR",
  escalationLevel: 2,
  isPrimary: false,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 20, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  archive = mut();
  q.useCreateContact.mockReturnValue(create);
  q.useUpdateContact.mockReturnValue(update);
  q.useArchiveContact.mockReturnValue(archive);
});
afterEach(cleanup);

describe("ContactForm", () => {
  it("adds a contact with defaults (Other, level 1) and nulls for empty fields", async () => {
    const user = userEvent.setup();
    render(<ContactForm clientId="c1" contact={null} onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Name/), " Deepa New ");
    await user.click(screen.getByRole("button", { name: "Add contact" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { name: "Deepa New", designation: null, email: null, phone: null, function: "OTHER", escalationLevel: 1, isPrimary: false },
      expect.any(Object),
    );
    (create.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa New" });
    expect(toast.success).toHaveBeenCalledWith("Deepa New added.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends every chosen value including function, level and primary", async () => {
    const user = userEvent.setup();
    render(<ContactForm clientId="c1" contact={null} onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Name/), "Deepa Fin");
    await user.type(screen.getByLabelText("Designation"), "CFO");
    await user.type(screen.getByLabelText("Phone"), "9876543210");
    await user.type(screen.getByLabelText("Email"), "fin@example.test");
    await user.click(screen.getByRole("combobox", { name: "Function" }));
    await user.click(screen.getByRole("option", { name: "Finance" }));
    await user.click(screen.getByRole("combobox", { name: "Escalation level" }));
    await user.click(screen.getByRole("option", { name: "Level 3 (last resort)" }));
    await user.click(screen.getByRole("checkbox", { name: "Primary contact" }));
    await user.click(screen.getByRole("button", { name: "Add contact" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({
      name: "Deepa Fin",
      designation: "CFO",
      email: "fin@example.test",
      phone: "9876543210",
      function: "FINANCE",
      escalationLevel: 3,
      isPrimary: true,
    });
  });

  it("edits a contact by id starting from its values", async () => {
    const user = userEvent.setup();
    render(<ContactForm clientId="c1" contact={contact({ isPrimary: true }) as never} onDone={onDone} />);
    expect(screen.getByRole("form", { name: "Edit Deepa HR" })).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Primary contact" }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save contact" }));
    expect(update.mutate).toHaveBeenCalledWith(
      { id: "k1", body: { name: "Deepa HR", designation: "HR manager", email: "hr@example.test", phone: "+91 98765 43210", function: "HR", escalationLevel: 2, isPrimary: true } },
      expect.any(Object),
    );
    (update.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa HR" });
    expect(toast.success).toHaveBeenCalledWith("Deepa HR updated.");
  });

  it("edits a contact with no optional values", () => {
    render(<ContactForm clientId="c1" contact={contact({ designation: null, email: null, phone: null }) as never} onDone={onDone} />);
    expect((screen.getByLabelText("Designation") as HTMLInputElement).value).toBe("");
  });

  it("shows the API error by field and form-wide, the saving state, and Cancel closes", async () => {
    create.error = new ApiError(400, ["Enter a valid email."], undefined, { email: ["Enter a valid email."] });
    create.isPending = true;
    render(<ContactForm clientId="c1" contact={null} onDone={onDone} />);
    expect(screen.getByText("Enter a valid email.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("ClientContacts", () => {
  it("lists contacts with function, level, designation and links; the primary one has a badge and no Make primary", () => {
    q.useClientContacts.mockReturnValue(page([contact({ isPrimary: true }), contact({ id: "k2", name: "Deepa Fin", designation: null, phone: null, email: null, function: "FINANCE", escalationLevel: 1 })]));
    render(<ClientContacts clientId="c1" canWrite />);
    expect(screen.getByText("matrix")).toBeTruthy();
    expect(screen.getByText("Primary")).toBeTruthy();
    expect(screen.getByText("HR · L2")).toBeTruthy();
    expect(screen.getByText("Finance · L1")).toBeTruthy();
    expect(screen.getByRole("link", { name: "hr@example.test" }).getAttribute("href")).toBe("mailto:hr@example.test");
    expect(screen.getAllByRole("button", { name: /Make primary/ })).toHaveLength(1);
  });

  it("a read-only viewer has no add, edit, archive or make primary", () => {
    q.useClientContacts.mockReturnValue(page([contact()]));
    render(<ClientContacts clientId="c1" canWrite={false} />);
    expect(screen.queryByRole("button", { name: /Add contact|Edit|Archive|Make primary/ })).toBeNull();
  });

  it("makes a contact primary with a toast, and toasts the API error", async () => {
    const user = userEvent.setup();
    q.useClientContacts.mockReturnValue(page([contact()]));
    render(<ClientContacts clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Make primary/ }));
    expect(update.mutate).toHaveBeenCalledWith({ id: "k1", body: { isPrimary: true } }, expect.any(Object));
    const opts = update.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void; onError: (e: unknown) => void };
    opts.onSuccess({ name: "Deepa HR" });
    expect(toast.success).toHaveBeenCalledWith("Deepa HR is now the primary contact.");
    opts.onError(new ApiError(403, ["Not your client."]));
    expect(toast.error).toHaveBeenCalledWith("Not your client.");
  });

  it("adds and edits inline, replacing the row with its form", async () => {
    const user = userEvent.setup();
    q.useClientContacts.mockReturnValue(page([contact()]));
    render(<ClientContacts clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Add contact/ }));
    expect(screen.getByRole("form", { name: "Add contact" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add contact" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Edit Deepa HR" }));
    expect(screen.getByRole("form", { name: "Edit Deepa HR" })).toBeTruthy();
  });

  it("archives after a confirm, naming the consequence for the primary contact", async () => {
    const user = userEvent.setup();
    q.useClientContacts.mockReturnValue(page([contact({ isPrimary: true })]));
    render(<ClientContacts clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Archive Deepa HR" }));
    expect(screen.getByText(/no primary contact until you pick one/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive contact" }));
    expect(archive.mutate).toHaveBeenCalledWith("k1", expect.any(Object));
    const opts = archive.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void; onError: (e: unknown) => void };
    opts.onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
    opts.onSuccess({ name: "Deepa HR" });
    expect(toast.success).toHaveBeenCalledWith("Deepa HR archived.");
  });

  it("a non-primary archive uses the plain sentence", async () => {
    const user = userEvent.setup();
    q.useClientContacts.mockReturnValue(page([contact()]));
    render(<ClientContacts clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Archive Deepa HR" }));
    expect(screen.getByText("They leave this client's contacts.")).toBeTruthy();
  });

  it("empty text by role, loading, error and paging", async () => {
    q.useClientContacts.mockReturnValue(page([]));
    const writer = render(<ClientContacts clientId="c1" canWrite />);
    expect(screen.getByText(/Add the person you speak to/)).toBeTruthy();
    writer.unmount();
    const reader = render(<ClientContacts clientId="c1" canWrite={false} />);
    expect(screen.getByText("No contacts yet.")).toBeTruthy();
    reader.unmount();
    q.useClientContacts.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientContacts clientId="c1" canWrite />);
    expect(screen.queryByText(/No contacts yet/)).toBeNull();
    loading.unmount();
    q.useClientContacts.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Contacts failed."]) });
    const failed = render(<ClientContacts clientId="c1" canWrite />);
    expect(screen.getByText(/Contacts failed\./)).toBeTruthy();
    failed.unmount();
    q.useClientContacts.mockReturnValue(page([contact()], { total: 45, pageSize: 20 }));
    render(<ClientContacts clientId="c1" canWrite />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientContacts).toHaveBeenLastCalledWith("c1", 2);
  });
});
