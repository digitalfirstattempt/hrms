// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { IntegrationsSection } from "./integrations-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({
  useIntegrations: vi.fn(),
  useDeliveries: vi.fn(),
  useCreateIntegration: vi.fn(),
  useUpdateIntegration: vi.fn(),
  useSetIntegrationActive: vi.fn(),
  useArchiveIntegration: vi.fn(),
  useRotateSecret: vi.fn(),
  useSendTest: vi.fn(),
  useRetryDelivery: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./integration-queries", () => hooks);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let setActive: Mutation;
let archive: Mutation;
let rotate: Mutation;
let sendTest: Mutation;
let retry: Mutation;

const integ = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  name: "Deepa's CRM",
  targetUrl: "https://example.com/hooks",
  events: ["candidate.created", "invoice.issued"],
  active: true,
  secretHint: "a1b2",
  pendingCount: 2,
  failedCount: 0,
  archivedAt: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });

function setup(list: unknown = page([integ()]), deliveries: unknown = page([])) {
  create = mut();
  update = mut();
  setActive = mut();
  archive = mut();
  rotate = mut();
  sendTest = mut();
  retry = mut();
  hooks.useIntegrations.mockReturnValue(list);
  hooks.useDeliveries.mockReturnValue(deliveries);
  hooks.useCreateIntegration.mockReturnValue(create);
  hooks.useUpdateIntegration.mockReturnValue(update);
  hooks.useSetIntegrationActive.mockReturnValue(setActive);
  hooks.useArchiveIntegration.mockReturnValue(archive);
  hooks.useRotateSecret.mockReturnValue(rotate);
  hooks.useSendTest.mockReturnValue(sendTest);
  hooks.useRetryDelivery.mockReturnValue(retry);
  render(<IntegrationsSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("list", () => {
  it("prints name, address, event labels, secret hint and counts, with failures in the danger style", () => {
    setup(page([integ({ failedCount: 3 })]));
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("https://example.com/hooks")).toBeTruthy();
    expect(screen.getByText("Candidate added, Invoice issued")).toBeTruthy();
    expect(screen.getByText(/Secret ends in a1b2 · 2 waiting/)).toBeTruthy();
    expect(screen.getByText("3 failed").className).toMatch(/text-danger/);
  });

  it("does not style zero failures as a problem and labels a paused integration", () => {
    setup(page([integ({ active: false })]));
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText("0 failed").className).not.toMatch(/text-danger/);
    expect((screen.getByRole("button", { name: "Send test to Deepa's CRM" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Resume Deepa's CRM" })).toBeTruthy();
  });

  it("disables Add at the maximum and shows empty, loading and error states", async () => {
    setup(page([integ()], { total: 20 }));
    const add = screen.getByRole("button", { name: /Add integration/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("At most 20 integrations");
    cleanup();
    setup(page([], { total: 0 }));
    expect(screen.getByText("No integrations")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Integrations failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the list", async () => {
    const user = setup(page([integ()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useIntegrations).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("row actions", () => {
  it("toasts the accepted test message, the receiver's error when not accepted, and the API's error", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Send test to Deepa's CRM" }));
    const options = sendTest.mutate.mock.calls[0][1];
    expect(sendTest.mutate.mock.calls[0][0]).toBe("i1");
    options.onSuccess({ status: "DELIVERED" });
    expect(toast.success).toHaveBeenCalledWith("The receiver accepted the test message.");
    options.onSuccess({ status: "FAILED", lastError: "Receiver answered 500." });
    expect(toast.error).toHaveBeenCalledWith("Receiver answered 500.");
    options.onSuccess({ status: "FAILED", lastError: null });
    expect(toast.error).toHaveBeenCalledWith("The test message was not accepted.");
    options.onError(new ApiError(409, ["Integration is paused."]));
    expect(toast.error).toHaveBeenCalledWith("Integration is paused.");
  });

  it("pauses an active integration and resumes a paused one, toasting each", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Pause Deepa's CRM" }));
    expect(setActive.mutate.mock.calls[0][0]).toEqual({ id: "i1", active: false });
    setActive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa's CRM paused.");
    setActive.mutate.mock.calls[0][1].onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
    cleanup();
    const again = setup(page([integ({ active: false })]));
    await again.click(screen.getByRole("button", { name: "Resume Deepa's CRM" }));
    expect(setActive.mutate.mock.calls[0][0]).toEqual({ id: "i1", active: true });
    setActive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa's CRM resumed.");
  });

  it("confirms an archive, archives and toasts, and shows the API's refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Deepa's CRM" }));
    expect(screen.getByText(/messages still waiting are marked failed/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("i1");
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa's CRM archived.");
  });

  it("replaces the secret after a confirm and shows the new one once, with Copy and a closing button", async () => {
    const user = setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.click(screen.getByRole("button", { name: "New secret for Deepa's CRM" }));
    expect(screen.getByText("Replace the secret of Deepa's CRM?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Replace secret" }));
    expect(rotate.mutate.mock.calls[0][0]).toBe("i1");
    const { act } = await import("@testing-library/react");
    act(() => rotate.mutate.mock.calls[0][1].onSuccess({ id: "i1", name: "Deepa's CRM", secret: "whsec_abc123" }));
    expect(screen.getByTestId("integration-secret").textContent).toBe("whsec_abc123");
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("whsec_abc123");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByTestId("integration-secret")).toBeNull();
  });

  it("toasts the API's error when the rotation fails", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "New secret for Deepa's CRM" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Replace secret" }));
    rotate.mutate.mock.calls[0][1].onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
  });
});

describe("add and edit", () => {
  it("names each missing field and sends nothing", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add integration/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the integration.")).toBeTruthy();
    expect(screen.getByText("Enter the address to send events to.")).toBeTruthy();
    expect(screen.getByText("Choose at least one event.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates with a trimmed name and address and the ticked events, then shows the one-time secret", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add integration/ }));
    await user.type(screen.getByLabelText(/^Name/), "  Deepa's CRM  ");
    await user.type(screen.getByLabelText(/^Address/), " https://example.com/hooks ");
    await user.click(screen.getByLabelText("Candidate added"));
    await user.click(screen.getByLabelText("Invoice issued"));
    await user.click(screen.getByLabelText("Invoice issued"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({ name: "Deepa's CRM", targetUrl: "https://example.com/hooks", events: ["candidate.created"] });
    const { act } = await import("@testing-library/react");
    act(() => call[1].onSuccess({ id: "i9", name: "Deepa's CRM", secret: "whsec_new" }));
    expect(screen.getByTestId("integration-secret").textContent).toBe("whsec_new");
  });

  it("edits by id, prefilled, and toasts", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Deepa's CRM" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Deepa's CRM");
    expect((screen.getByLabelText("Candidate added") as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "i1", body: { name: "Deepa's CRM", targetUrl: "https://example.com/hooks", events: ["candidate.created", "invoice.issued"] } });
    const { act } = await import("@testing-library/react");
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Integration saved.");
  });

  it("shows the API's address sentence and a saving label, and Cancel closes", async () => {
    const user = setup();
    update.error = new ApiError(400, ["Private addresses are refused."]);
    update.isPending = true;
    await user.click(screen.getByRole("button", { name: "Edit Deepa's CRM" }));
    expect(screen.getByText("Private addresses are refused.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("delivery log", () => {
  const delivery = (over: Record<string, unknown> = {}) => ({
    id: "d1",
    status: "FAILED",
    event: "candidate.created",
    createdAt: "2026-11-01T19:00:00.000Z",
    attempts: 5,
    lastStatusCode: 500,
    lastError: "Receiver error",
    nextAttemptAt: "2026-11-02T19:00:00.000Z",
    ...over,
  });

  it("prints each try's outcome, with a Test message label for a ping and the next try for a waiting one", async () => {
    const user = setup(
      page([integ()]),
      page([delivery(), delivery({ id: "d2", status: "PENDING", event: "webhook.ping", attempts: 1, lastStatusCode: null, lastError: null }), delivery({ id: "d3", status: "DELIVERED", attempts: 0, lastStatusCode: 200, lastError: null })]),
    );
    await user.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    expect(screen.getByText("Deliveries: Deepa's CRM")).toBeTruthy();
    expect(screen.getByText(/5 tries · answer 500/)).toBeTruthy();
    expect(screen.getByText("Receiver error")).toBeTruthy();
    expect(screen.getByText("Test message")).toBeTruthy();
    expect(screen.getByText(/1 try · next 3 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/0 tries · answer 200/)).toBeTruthy();
  });

  it("retries a failed delivery and toasts, and shows the API's error", async () => {
    const user = setup(page([integ()]), page([delivery()]));
    await user.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    await user.click(screen.getByRole("button", { name: /Retry/ }));
    expect(retry.mutate.mock.calls[0][0]).toEqual({ id: "i1", deliveryId: "d1" });
    retry.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Back in the queue. It is sent within a few seconds.");
    retry.mutate.mock.calls[0][1].onError(new ApiError(409, ["Not failed."]));
    expect(toast.error).toHaveBeenCalledWith("Not failed.");
  });

  it("offers no Retry on an archived integration", async () => {
    const user = setup(page([integ({ archivedAt: "2026-10-01T00:00:00.000Z" })]), page([delivery()]));
    await user.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
  });

  it("filters by status and goes back to page 1", async () => {
    const user = setup(page([integ()]), page([delivery()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    await user.selectOptions(screen.getByLabelText("Show"), "FAILED");
    expect(hooks.useDeliveries).toHaveBeenLastCalledWith("i1", 1, expect.any(Number), "FAILED");
    await user.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(hooks.useDeliveries).toHaveBeenLastCalledWith("i1", 2, expect.any(Number), "FAILED");
  });

  it("shows empty, loading and error states", async () => {
    const user = setup(page([integ()]), page([], { total: 0 }));
    await user.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    expect(screen.getByText("No deliveries")).toBeTruthy();
    cleanup();
    const loading = setup(page([integ()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    await loading.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    expect(screen.getAllByText(/Deliveries/).length).toBeGreaterThan(0);
    cleanup();
    const refetch = vi.fn();
    const bad = setup(page([integ()]), { data: undefined, error: new ApiError(500, ["Log failed."]), isPending: false, refetch });
    await bad.click(screen.getByRole("button", { name: "Deliveries of Deepa's CRM" }));
    await bad.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});
