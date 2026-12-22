// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyVendors } from "./my-vendors";

const mocks = vi.hoisted(() => ({ role: "RECRUITER", get: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
  mocks.role = "RECRUITER";
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MyVendors />
    </QueryClientProvider>,
  );
}

describe("MyVendors", () => {
  it("prints each vendor with the API's own counts", async () => {
    mocks.get.mockResolvedValue({
      response: { ok: true },
      data: { items: [{ vendorId: "v1", name: "Deepa Staffing", submissions: 3, interviews: 2, selections: 1, joinings: 1 }], truncated: false },
    });
    show();
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("Applications 3")).toBeTruthy();
    expect(screen.getByText("Interviews 2")).toBeTruthy();
    expect(screen.getByText("Selected or joined now 1")).toBeTruthy();
    expect(screen.getByText("Joined now 1")).toBeTruthy();
  });

  it("says so when no vendor is mapped", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [], truncated: false } });
    show();
    expect(await screen.findByText("No vendors are mapped to you yet.")).toBeTruthy();
  });

  it("renders and asks for nothing for other roles", () => {
    mocks.role = "MANAGER";
    show();
    expect(screen.queryByText("My vendors")).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
