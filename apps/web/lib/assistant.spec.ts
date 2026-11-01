import { beforeEach, describe, expect, it, vi } from "vitest";

// The hooks are read as the options they pass to TanStack Query, so the calls they make can be checked without React.
const rq = vi.hoisted(() => ({
  useQuery: vi.fn((options: unknown) => options),
  useMutation: vi.fn((options: unknown) => options),
}));
vi.mock("@tanstack/react-query", () => rq);

const client = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: client }));

import { ApiError } from "@/lib/api/errors";
import { useAssistantStatus, useSuggestions, useTeamReport } from "./assistant";

type Options = { queryKey?: unknown[]; queryFn?: () => Promise<unknown>; mutationFn?: (m: unknown) => Promise<unknown> };

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const failed = (status: number, body: unknown) => Promise.resolve({ error: body, response: { ok: false, status } });

beforeEach(() => {
  client.GET.mockReset();
  client.POST.mockReset();
});

describe("useAssistantStatus", () => {
  it("reads GET /assistant/status under the ai key and returns the data", async () => {
    client.GET.mockReturnValue(ok({ enabled: false }));
    const options = useAssistantStatus() as unknown as Options;
    expect(options.queryKey).toEqual(["ai", "status"]);
    await expect(options.queryFn?.()).resolves.toEqual({ enabled: false });
    expect(client.GET).toHaveBeenCalledWith("/assistant/status");
  });

  it("throws the API's sentence when the call fails", async () => {
    client.GET.mockReturnValue(failed(403, { message: "You do not have permission to do this." }));
    const options = useAssistantStatus() as unknown as Options;
    await expect(options.queryFn?.()).rejects.toMatchObject({
      status: 403,
      message: "You do not have permission to do this.",
    });
  });
});

describe("useSuggestions", () => {
  it("reads GET /assistant/suggestions and never retries or refetches on its own", async () => {
    const day = { day: "2026-11-01", generatedAt: "2026-11-01T04:00:00Z", items: ["Clear the stale submissions."] };
    client.GET.mockReturnValue(ok(day));
    const options = useSuggestions(true) as unknown as Options & { enabled: boolean; retry: boolean; refetchOnWindowFocus: boolean };
    expect(options.queryKey).toEqual(["ai", "suggestions"]);
    expect(options.enabled).toBe(true);
    // Each try may call the AI service, so a failure is shown with a button, not retried.
    expect(options.retry).toBe(false);
    expect(options.refetchOnWindowFocus).toBe(false);
    await expect(options.queryFn?.()).resolves.toEqual(day);
    expect(client.GET).toHaveBeenCalledWith("/assistant/suggestions");
  });

  it("is off while the key is not known to be set", () => {
    expect((useSuggestions(false) as unknown as { enabled: boolean }).enabled).toBe(false);
  });

  it("throws the API's sentence for a 503", async () => {
    client.GET.mockReturnValue(failed(503, { message: "The AI assistant is not set up yet." }));
    const options = useSuggestions(true) as unknown as Options;
    await expect(options.queryFn?.()).rejects.toMatchObject({ status: 503, message: "The AI assistant is not set up yet." });
  });
});

describe("useTeamReport", () => {
  it("posts the period to /assistant/team-report and returns the report", async () => {
    const report = { period: "WEEK", from: "2026-10-26", to: "2026-11-01", report: "Steady." };
    client.POST.mockReturnValue(ok(report));
    const options = useTeamReport() as unknown as Options;
    await expect(options.mutationFn?.({ period: "WEEK" })).resolves.toEqual(report);
    expect(client.POST).toHaveBeenCalledWith("/assistant/team-report", { body: { period: "WEEK" } });
  });

  it("throws an ApiError for a 429", async () => {
    client.POST.mockReturnValue(failed(429, { message: "Your last question is still being answered. Wait for it, then ask again." }));
    const options = useTeamReport() as unknown as Options;
    await expect(options.mutationFn?.({ period: "MONTH" })).rejects.toBeInstanceOf(ApiError);
  });
});
