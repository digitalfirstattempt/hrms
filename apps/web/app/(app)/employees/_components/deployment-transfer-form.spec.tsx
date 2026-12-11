// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { DeploymentTransferForm } from "./deployment-transfer-form";
import type { Deployment } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const client = (n: number) => ({ id: `c${n}`, name: `Deepa Client ${n}`, code: n });
const clients = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => client(from + i));
const matches = () => within(screen.getByRole("list", { name: "New client matches" }));
const deployment = {
  id: "d1",
  client: { id: "c250", name: "Deepa Client 250", code: 250 },
  employee: { id: "u1", name: "Deepa" },
  agreement: null,
  startsOn: "2026-11-01",
} as unknown as Deployment;
const renderForm = () => renderWithQuery(<DeploymentTransferForm deployment={deployment} onDone={() => {}} />);

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("DeploymentTransferForm client picker", () => {
  it("reads the first small page of clients and names the current client when not loaded", async () => {
    answerGets(api.GET, { "/clients": () => apiOk(pageOf([client(1)], 1, 300)) });
    renderForm();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(queriesTo(api.GET, "/clients")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(pickerText()).toContain("Deepa Client 250");
  });

  it("searches on the server with q from page 1", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.q ? pageOf([client(42)], 1, 1) : pageOf(clients(1, 8), 1, 20)) });
    renderForm();
    await screen.findByRole("button", { name: /Deepa Client 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(queriesTo(api.GET, "/clients").at(-1)).toEqual({ q: "deepa 42", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.page === 2 ? pageOf(clients(9, 10), 2, 10) : pageOf(clients(1, 8), 1, 10)) });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Client 10/ });
    expect(queriesTo(api.GET, "/clients")[1]).toEqual({ q: undefined, page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("marks a client on the second page once chosen", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.page === 2 ? pageOf(clients(9, 9), 2, 9) : pageOf(clients(1, 8), 1, 9)) });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Client 9/ }));
    // Choosing closes the drop-down; the field now names the client.
    await vi.waitFor(() => expect(pickerText()).toContain("Deepa Client 9"));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("shows the API's sentence when the client list fails", async () => {
    answerGets(api.GET, { "/clients": () => apiRefused(403, "You can't list clients.") });
    renderForm();
    expect(await screen.findByText("You can't list clients.")).toBeTruthy();
  });
});
