// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

import { InterviewWeek } from "./interview-week";

afterEach(cleanup);

const round = (id: string, over: object = {}) => ({
  id,
  round: 1,
  scheduledAt: "2026-12-08T05:30:00.000Z",
  timeSet: true,
  status: "SCHEDULED",
  pending: false,
  notRecorded: false,
  rescheduleCount: 0,
  submission: { candidate: { name: `Deepa ${id}` }, requirement: { title: "Telecaller", client: { name: "Deepa Textiles" } } },
  ...over,
});

describe("InterviewWeek (T-2508)", () => {
  it("reads the rounds the This week card counts and prints their number", async () => {
    get.mockResolvedValue({ data: { items: [round("a"), round("b", { notRecorded: true })], total: 2, page: 1, pageSize: 100 }, response: { ok: true } });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <InterviewWeek monday="2026-12-07" onWeek={vi.fn()} enabled />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("2 interviews")).toBeTruthy();
    expect(get.mock.calls[0]?.[1].params.query).toMatchObject({ from: "2026-12-07", to: "2026-12-13", outcome: "ALL" });
    expect(screen.getByText("Not recorded")).toBeTruthy();
  });
});
