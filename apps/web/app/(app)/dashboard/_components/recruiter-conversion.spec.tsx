// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecruiterConversion } from "./recruiter-conversion";

const mocks = vi.hoisted(() => ({ role: "MANAGER", get: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
  mocks.role = "MANAGER";
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RecruiterConversion />
    </QueryClientProvider>,
  );
}

const row = { recruiterId: "r1", name: "Deepa", submitted: 9, shortlisted: 5, selected: 3, joined: 1 };

describe("RecruiterConversion", () => {
  it("prints each recruiter's funnel as the API sends it", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [row], truncated: false } });
    show();
    expect(await screen.findByText("Deepa")).toBeTruthy();
    for (const text of ["Submitted 9", "Shortlisted 5", "Selected 3", "Joined 1"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(mocks.get).toHaveBeenCalledWith("/dashboard/recruiter-conversion");
    expect(screen.queryByText(/Showing the first/)).toBeNull();
  });

  it("says when the list is cut", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [row], truncated: true } });
    show();
    expect(await screen.findByText("Showing the first 1 recruiters by name.")).toBeTruthy();
  });

  it("says so when there are no recruiters", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [], truncated: false } });
    show();
    expect(await screen.findByText("No recruiters in your scope yet.")).toBeTruthy();
  });

  it("renders and asks for nothing for roles other than Owner and Manager", () => {
    for (const role of ["ACCOUNTS", "TL", "RECRUITER"]) {
      mocks.role = role;
      show();
      cleanup();
    }
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
