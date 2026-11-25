// @vitest-environment jsdom
import { SUBMISSION_ORIGIN_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PartnerApplications } from "./partner-applications";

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
      <PartnerApplications />
    </QueryClientProvider>,
  );
}

function answer(latest: { id: string; candidateId: string; candidateName: string }[], count = latest.length) {
  mocks.get.mockResolvedValue({
    response: { ok: true },
    data: {
      items: [],
      truncated: false,
      partnerApplications: {
        count,
        latest: latest.map((r) => ({ ...r, vendorName: "Deepa Staffing", jobTitle: "Java developer", submittedAt: "2026-11-20T05:00:00.000Z" })),
      },
    },
  });
}

describe("PartnerApplications", () => {
  it("prints the API's count and links each row to the candidate's pipeline", async () => {
    answer(
      Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, candidateId: `c${i}`, candidateName: `Deepa ${i}` })),
      7,
    );
    show();
    expect(await screen.findByText("Deepa 0")).toBeTruthy();
    expect(screen.getByText(SUBMISSION_ORIGIN_LABEL.VENDOR)).toBeTruthy();
    expect(screen.getByText("7 new")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("link", { name: "Deepa 0" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c0");
    expect(screen.getAllByText("via Deepa Staffing")).toHaveLength(5);
    expect(screen.getByRole("link", { name: "View all" }).getAttribute("href")).toBe("/candidates/partner-applications");
  });

  it("says so when nothing is new", async () => {
    answer([]);
    show();
    expect(await screen.findByText("No new candidates from your vendors.")).toBeTruthy();
  });

  it("shows for a Team Lead too", async () => {
    mocks.role = "TL";
    answer([]);
    show();
    expect(await screen.findByText("0 new")).toBeTruthy();
  });

  it("renders and asks for nothing for other roles", () => {
    mocks.role = "MANAGER";
    show();
    expect(screen.queryByText(SUBMISSION_ORIGIN_LABEL.VENDOR)).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
