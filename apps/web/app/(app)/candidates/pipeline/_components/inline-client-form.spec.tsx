// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { apiOk } from "@/lib/testing/paged-picker";
import { InlineClientForm, inlineClientBody } from "./inline-client-form";

const api = vi.hoisted(() => ({ POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const refused = (statusCode: number, message: string | string[], fields?: Record<string, string[]>) => ({
  data: undefined,
  error: { statusCode, message, ...(fields ? { fields } : {}) },
  response: { ok: false, status: statusCode },
});

function renderForm() {
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const onOuterSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(
    <QueryClientProvider client={queryClient}>
      <form onSubmit={onOuterSubmit}>
        <InlineClientForm onCreated={onCreated} onCancel={onCancel} />
      </form>
    </QueryClientProvider>,
  );
  return { onCreated, onCancel, invalidate, onOuterSubmit };
}

beforeEach(() => {
  installDomPolyfills();
  api.POST.mockReset();
});
afterEach(cleanup);

describe("inlineClientBody (T-2459)", () => {
  it("sends the trimmed name, On hold and recruitment, and the city as the one location", () => {
    expect(inlineClientBody("  Deepa Foods ", " Pune ")).toEqual({
      name: "Deepa Foods",
      status: "ON_HOLD",
      serviceType: "RECRUITMENT",
      city: "Pune",
      locations: [{ city: "Pune", state: null, address: null }],
    });
  });

  it("leaves the city and locations out when no city is typed", () => {
    expect(inlineClientBody("Deepa Foods", "   ")).toEqual({ name: "Deepa Foods", status: "ON_HOLD", serviceType: "RECRUITMENT" });
  });
});

describe("InlineClientForm (T-2459)", () => {
  it("is not a nested form: its buttons do not submit the sheet", () => {
    renderForm();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    for (const button of screen.getAllByRole("button")) expect(button.getAttribute("type")).toBe("button");
  });

  it("asks for the name and sends nothing without it", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText(/City/), "Pune");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(screen.getByText("Enter the client name.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("a name of spaces only is empty", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText(/Client name/), "   ");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(screen.getByText("Enter the client name.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("posts the client and hands back a client waiting for approval", async () => {
    api.POST.mockResolvedValue(apiOk({ id: "cl9", name: "Deepa Foods", approvalStatus: "PENDING" }));
    const user = userEvent.setup();
    const { onCreated, invalidate } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa Foods");
    await user.type(screen.getByLabelText(/City/), "Pune");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(api.POST).toHaveBeenCalledWith("/clients", { body: inlineClientBody("Deepa Foods", "Pune") });
    expect(onCreated).toHaveBeenCalledWith({ id: "cl9", title: "Deepa Foods", detail: "New client, waiting for approval", approved: false });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["client-picker"] });
  });

  it("an approved client is handed back as approved", async () => {
    api.POST.mockResolvedValue(apiOk({ id: "cl9", name: "Deepa Foods", approvalStatus: "APPROVED" }));
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa Foods");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: "cl9", title: "Deepa Foods", detail: "New client", approved: true }));
  });

  it("puts the API's field sentences next to the fields", async () => {
    api.POST.mockResolvedValue(
      refused(400, ["Enter the client name.", "Enter the city of each location."], { name: ["Enter the client name."], "locations.0.city": ["Enter the city of each location."] }),
    );
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(await screen.findByText("Enter the city of each location.")).toBeTruthy();
    // Each sentence shows once, by its field, not again in the note.
    expect(screen.getAllByText("Enter the client name.")).toHaveLength(1);
    expect(screen.getAllByText("Enter the city of each location.")).toHaveLength(1);
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("shows any other refusal as the API's sentence", async () => {
    api.POST.mockResolvedValue(refused(403, "You do not have permission to do this."));
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa Foods");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(await screen.findByText("You do not have permission to do this.")).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("Enter in an input saves this form only, never the sheet's outer form (T-2456a)", async () => {
    api.POST.mockResolvedValue(apiOk({ id: "cl9", name: "Deepa Foods", approvalStatus: "APPROVED" }));
    const user = userEvent.setup();
    const { onCreated, onOuterSubmit } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa Foods");
    await user.type(screen.getByLabelText(/City/), "Pune{Enter}");
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(api.POST).toHaveBeenCalledTimes(1);
    expect(api.POST).toHaveBeenCalledWith("/clients", { body: inlineClientBody("Deepa Foods", "Pune") });
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });

  it("Enter with an empty name shows the check and submits nothing (T-2456a)", async () => {
    const user = userEvent.setup();
    const { onOuterSubmit } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "{Enter}");
    expect(screen.getByText("Enter the client name.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });

  it("Enter while the save runs sends nothing more (T-2456a)", async () => {
    api.POST.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    const { onOuterSubmit } = renderForm();
    await user.type(screen.getByLabelText(/Client name/), "Deepa Foods{Enter}");
    await screen.findByRole("button", { name: "Adding…" });
    await user.type(screen.getByLabelText(/Client name/), "{Enter}");
    expect(api.POST).toHaveBeenCalledTimes(1);
    expect(onOuterSubmit).not.toHaveBeenCalled();
  });

  it("Cancel calls onCancel", async () => {
    const user = userEvent.setup();
    const { onCancel } = renderForm();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});
