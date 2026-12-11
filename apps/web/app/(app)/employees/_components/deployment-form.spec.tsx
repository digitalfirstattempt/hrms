// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientCode } from "@/lib/codes";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { DeploymentForm } from "./deployment-form";
import type { Deployment } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const client = (n: number) => ({ id: `c${n}`, name: `Deepa Client ${n}`, code: n });
const clients = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => client(from + i));
const matches = () => within(screen.getByRole("list", { name: "Client matches" }));
const renderForm = (deployment?: Deployment) =>
  renderWithQuery(<DeploymentForm employeeId="u1" employeeName="Deepa" deployment={deployment} onDone={() => {}} />);

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("DeploymentForm client picker", () => {
  it("reads the first small page of clients with no search term", async () => {
    answerGets(api.GET, { "/clients": () => apiOk(pageOf([client(1)], 1, 1)) });
    renderForm();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(queriesTo(api.GET, "/clients")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText(clientCode(1))).toBeTruthy();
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

  it("keeps the chosen client named when a search hides it, and reads its contracts", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.q ? pageOf([client(42)], 1, 1) : pageOf([client(1)], 1, 1)) });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Client 1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(pickerText()).toContain("Deepa Client 1");
    expect(api.GET).toHaveBeenCalledWith("/clients/{clientId}/agreements", { params: { path: { clientId: "c1" }, query: { page: 1 } } });
  });

  it("shows the fixed client and no picker when editing", async () => {
    answerGets(api.GET, {});
    const deployment = {
      id: "d1",
      client: { id: "c1", name: "Deepa Client 1", code: 1 },
      agreement: null,
      site: "Pune",
      branch: null,
      department: null,
      startsOn: "2026-12-01",
      endsOn: null,
      note: null,
    } as unknown as Deployment;
    renderForm(deployment);
    expect(screen.getByText("Deepa Client 1")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("shows the API's sentence when the client list fails", async () => {
    answerGets(api.GET, { "/clients": () => apiRefused(403, "You can't list clients.") });
    renderForm();
    expect(await screen.findByText("You can't list clients.")).toBeTruthy();
  });
});
