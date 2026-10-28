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
import { useAskAssistant, useAssistantStatus } from "./queries";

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

describe("useAskAssistant", () => {
  const messages = [{ role: "user" as const, text: "How many joinings this month?" }];

  it("posts the whole conversation to /assistant/ask and returns the reply", async () => {
    const reply = { answer: "Two.", lookups: ["pipeline_summary"] };
    client.POST.mockReturnValue(ok(reply));
    const options = useAskAssistant() as unknown as Options;
    await expect(options.mutationFn?.(messages)).resolves.toEqual(reply);
    expect(client.POST).toHaveBeenCalledWith("/assistant/ask", { body: { messages } });
  });

  it("sends nothing but the messages: no user, role or scope", async () => {
    client.POST.mockReturnValue(ok({ answer: "", lookups: [] }));
    const options = useAskAssistant() as unknown as Options;
    await options.mutationFn?.(messages);
    const [, init] = client.POST.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(Object.keys(init.body)).toEqual(["messages"]);
  });

  it.each([
    [503, "The AI assistant is not set up yet. Ask the Owner to add an ANTHROPIC_API_KEY to the server settings."],
    [502, "The AI service did not answer. Try again in a moment."],
  ])("throws an ApiError with the sentence for a %i", async (status, message) => {
    client.POST.mockReturnValue(failed(status, { message }));
    const options = useAskAssistant() as unknown as Options;
    const error = await options.mutationFn?.(messages).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, message });
  });
});
