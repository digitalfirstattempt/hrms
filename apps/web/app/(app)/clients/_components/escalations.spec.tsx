// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientEscalations } from "./client-escalations";
import { EscalationForm } from "./escalation-form";
import { EscalationMatrix } from "./escalation-matrix";
import { OpenEscalations } from "./open-escalations";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({
  useClientContacts: vi.fn(),
  useClientEscalations: vi.fn(),
  useOpenEscalations: vi.fn(),
  useRaiseEscalation: vi.fn(),
  useResolveEscalation: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

let raise: Mutation;
let resolve: Mutation;

const escalation = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  status: "OPEN",
  note: "Two joiners did not report.",
  raisedBy: { id: "u1", name: "Deepa Raiser" },
  // 19:00 UTC on 12 Nov is 00:30 on 13 Nov in India
  createdAt: "2026-11-12T19:00:00.000Z",
  resolvedBy: null,
  resolvedAt: null,
  resolutionNote: null,
  client: { id: "c1", name: "Deepa Foods", code: 7 },
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 5, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  raise = mut();
  resolve = mut();
  q.useRaiseEscalation.mockReturnValue(raise);
  q.useResolveEscalation.mockReturnValue(resolve);
});
afterEach(cleanup);

describe("EscalationMatrix", () => {
  const contact = (over: Record<string, unknown> = {}) => ({ id: "k1", name: "Deepa HR", function: "HR", escalationLevel: 1, phone: "+91 98765 43210", email: "hr@example.test", ...over });

  it("groups contacts by function with level badges and call and mail links", () => {
    q.useClientContacts.mockReturnValue(page([contact(), contact({ id: "k2", name: "Deepa Boss", escalationLevel: 2, phone: null, email: null }), contact({ id: "k3", name: "Deepa Last", escalationLevel: 3, function: "FINANCE" })]));
    render(<EscalationMatrix clientId="c1" />);
    expect(q.useClientContacts).toHaveBeenCalledWith("c1", 1, "escalation");
    const group = screen.getByRole("group", { name: "Escalation matrix" });
    expect(within(group).getAllByRole("region")).toHaveLength(2);
    expect(within(group).getByText("Level 1")).toBeTruthy();
    expect(within(group).getByText("Level 2")).toBeTruthy();
    expect(within(group).getByText("Level 3")).toBeTruthy();
    expect(within(group).getAllByRole("link", { name: "+91 98765 43210" })[0]!.getAttribute("href")).toBe("tel:+91 98765 43210");
    expect(within(group).getAllByRole("link", { name: "hr@example.test" })[0]!.getAttribute("href")).toBe("mailto:hr@example.test");
  });

  it("renders nothing without contacts, a skeleton while loading, the API error on failure", () => {
    q.useClientContacts.mockReturnValue(page([]));
    const none = render(<EscalationMatrix clientId="c1" />);
    expect(none.container.textContent).toBe("");
    none.unmount();
    q.useClientContacts.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<EscalationMatrix clientId="c1" />);
    expect(screen.queryByRole("group")).toBeNull();
    loading.unmount();
    q.useClientContacts.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Matrix failed."]) });
    render(<EscalationMatrix clientId="c1" />);
    expect(screen.getByText(/Matrix failed\./)).toBeTruthy();
  });
});

describe("EscalationForm", () => {
  const onDone = vi.fn();

  it("raises an escalation with the trimmed note, toasts and closes", async () => {
    const user = userEvent.setup();
    render(<EscalationForm clientId="c1" escalation={null} onDone={onDone} />);
    await user.type(screen.getByLabelText(/^What needs attention/), "  Call today  ");
    await user.click(screen.getByRole("button", { name: "Raise escalation" }));
    expect(raise.mutate).toHaveBeenCalledWith("Call today", expect.any(Object));
    (raise.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Escalation raised.");
    expect(onDone).toHaveBeenCalled();
  });

  it("resolves an open escalation with a note", async () => {
    const user = userEvent.setup();
    render(<EscalationForm clientId="c1" escalation={escalation() as never} onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Resolution note/), "Replacements start Monday");
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    expect(resolve.mutate).toHaveBeenCalledWith({ id: "e1", note: "Replacements start Monday" }, expect.any(Object));
    (resolve.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Escalation resolved.");
  });

  it("shows the API error and the saving state; Cancel closes", async () => {
    raise.error = new ApiError(403, ["Only Managers can raise escalations."]);
    raise.isPending = true;
    render(<EscalationForm clientId="c1" escalation={null} onDone={onDone} />);
    expect(screen.getByText("Only Managers can raise escalations.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("OpenEscalations", () => {
  const onOpen = vi.fn();

  it("lists open escalations with client code, who raised it and India time; a row opens the client", async () => {
    q.useOpenEscalations.mockReturnValue(page([escalation()]));
    render(<OpenEscalations onOpenClient={onOpen} />);
    expect(q.useOpenEscalations).toHaveBeenCalledWith(1, 5);
    expect(screen.getByText("1 open escalation")).toBeTruthy();
    expect(screen.getByText("CLI-0007")).toBeTruthy();
    expect(screen.getByText(/Raised by Deepa Raiser · 13 Nov 2026/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Deepa Foods/ }));
    expect(onOpen).toHaveBeenCalledWith("c1");
  });

  it("pluralises and pages only past five", async () => {
    q.useOpenEscalations.mockReturnValue(page([escalation(), escalation({ id: "e2" })], { total: 12, page: 2 }));
    render(<OpenEscalations onOpenClient={onOpen} />);
    expect(screen.getByText("12 open escalations")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useOpenEscalations).toHaveBeenLastCalledWith(3, 5);
  });

  it("renders nothing when there are none or while loading; shows the API error", () => {
    q.useOpenEscalations.mockReturnValue(page([], { total: 0 }));
    const none = render(<OpenEscalations onOpenClient={onOpen} />);
    expect(none.container.textContent).toBe("");
    none.unmount();
    q.useOpenEscalations.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<OpenEscalations onOpenClient={onOpen} />);
    expect(loading.container.textContent).toBe("");
    loading.unmount();
    q.useOpenEscalations.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Escalations failed."]) });
    render(<OpenEscalations onOpenClient={onOpen} />);
    expect(screen.getByText(/Escalations failed\./)).toBeTruthy();
  });
});

describe("ClientEscalations", () => {
  const resolved = escalation({ id: "e2", status: "RESOLVED", resolvedBy: { id: "u2", name: "Deepa Fixer" }, resolvedAt: "2026-11-13T04:30:00.000Z", resolutionNote: "Fixed." });

  it("a writer sees Raise, and Resolve on open ones only; resolved ones show who closed them", async () => {
    const user = userEvent.setup();
    q.useClientEscalations.mockReturnValue(page([escalation(), resolved], { pageSize: 20 }));
    render(<ClientEscalations clientId="c1" canWrite />);
    expect(screen.getByText("Open")).toBeTruthy();
    expect(screen.getByText("Resolved")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Resolve/ })).toHaveLength(1);
    expect(screen.getByText(/Resolved by Deepa Fixer · 13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Fixed.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Resolve/ }));
    expect(screen.getByRole("form", { name: "Resolve escalation" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("opens the raise form and hides the Raise button while it is open", async () => {
    const user = userEvent.setup();
    q.useClientEscalations.mockReturnValue(page([escalation()], { pageSize: 20 }));
    render(<ClientEscalations clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Raise escalation/ }));
    expect(screen.getByRole("form", { name: "Raise escalation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resolve/ })).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: "Raise escalation" })).toHaveLength(1);
  });

  it("a read-only viewer has no Raise or Resolve", () => {
    q.useClientEscalations.mockReturnValue(page([escalation()], { pageSize: 20 }));
    render(<ClientEscalations clientId="c1" canWrite={false} />);
    expect(screen.queryByRole("button", { name: /Raise escalation|Resolve/ })).toBeNull();
  });

  it("empty text depends on who is looking; loading and error states", () => {
    q.useClientEscalations.mockReturnValue(page([]));
    const writer = render(<ClientEscalations clientId="c1" canWrite />);
    expect(screen.getByText(/Raise one when an issue/)).toBeTruthy();
    writer.unmount();
    const reader = render(<ClientEscalations clientId="c1" canWrite={false} />);
    expect(screen.getByText("No escalations.")).toBeTruthy();
    reader.unmount();
    q.useClientEscalations.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientEscalations clientId="c1" canWrite />);
    expect(screen.queryByText(/No escalations/)).toBeNull();
    loading.unmount();
    q.useClientEscalations.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No access."]) });
    render(<ClientEscalations clientId="c1" canWrite />);
    expect(screen.getByText(/No access/)).toBeTruthy();
  });

  it("pages when there is more than one page", async () => {
    q.useClientEscalations.mockReturnValue(page([escalation()], { total: 30, pageSize: 10, page: 1 }));
    render(<ClientEscalations clientId="c1" canWrite />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientEscalations).toHaveBeenLastCalledWith("c1", 2);
  });
});
