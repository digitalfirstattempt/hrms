// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoAttendance } from "./attendance";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const day = (breakStartedAt: string | null) => ({
  data: { day: "2026-12-22", status: "CHECKED_IN", record: { checkOutAt: null }, breakStartedAt, breakAuto: breakStartedAt !== null, idleMinutes: 5 },
  response: new Response(),
});

function Shell() {
  useAutoAttendance();
  return null;
}

describe("useAutoAttendance", () => {
  beforeEach(() => {
    api.GET.mockReset();
    api.POST.mockReset();
  });

  it("ends an automatic break once, though input goes on while the new day is still being read (T-2507)", async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.GET.mockResolvedValueOnce(day("2026-12-22T10:00:00.000Z"))
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    api.POST.mockResolvedValue({ data: {}, response: new Response() });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Shell />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      fireEvent.keyDown(window);
      expect(api.POST).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(window);
    expect(api.POST).toHaveBeenCalledTimes(1);
    answer(day(null));
  });
});
