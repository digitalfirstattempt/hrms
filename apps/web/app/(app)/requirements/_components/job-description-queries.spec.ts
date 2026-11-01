import { beforeEach, describe, expect, it, vi } from "vitest";

// The hooks are read as the options they pass to TanStack Query, so the calls they make can be checked without React.
const rq = vi.hoisted(() => ({
  useQuery: vi.fn((options: unknown) => options),
  useMutation: vi.fn((options: unknown) => options),
  useQueryClient: vi.fn(),
  keepPreviousData: {},
}));
vi.mock("@tanstack/react-query", () => rq);

const client = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: client }));

import { useDraftJobDescription, useJobDescriptionStatus } from "./queries";

type Options = { queryKey?: unknown[]; enabled?: boolean; queryFn?: () => Promise<unknown>; mutationFn?: (m: unknown) => Promise<unknown> };

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const failed = (status: number, body: unknown) => Promise.resolve({ error: body, response: { ok: false, status } });

beforeEach(() => {
  client.GET.mockReset();
  client.POST.mockReset();
});

describe("useJobDescriptionStatus", () => {
  it("reads GET /assistant/job-description/status under the requirements key", async () => {
    client.GET.mockReturnValue(ok({ enabled: true }));
    const options = useJobDescriptionStatus(true) as unknown as Options;
    expect(options.queryKey?.[0]).toBe("requirements");
    expect(options.enabled).toBe(true);
    await expect(options.queryFn?.()).resolves.toEqual({ enabled: true });
    expect(client.GET).toHaveBeenCalledWith("/assistant/job-description/status");
  });

  it("can be switched off for a role that may not ask for a draft", () => {
    expect((useJobDescriptionStatus(false) as unknown as Options).enabled).toBe(false);
  });
});

describe("useDraftJobDescription", () => {
  const body = { title: "Support executive", skills: "Hindi", experience: null, notes: null };

  it("posts the typed details to /assistant/job-description and returns the draft", async () => {
    client.POST.mockReturnValue(ok({ description: "About the role:" }));
    const options = useDraftJobDescription() as unknown as Options;
    await expect(options.mutationFn?.(body)).resolves.toEqual({ description: "About the role:" });
    expect(client.POST).toHaveBeenCalledWith("/assistant/job-description", { body });
  });

  it("throws the API's sentence for a 503 or a 502", async () => {
    client.POST.mockReturnValue(failed(502, { message: "The AI service did not answer. Try again in a moment." }));
    const options = useDraftJobDescription() as unknown as Options;
    await expect(options.mutationFn?.(body)).rejects.toMatchObject({
      status: 502,
      message: "The AI service did not answer. Try again in a moment.",
    });
  });
});
