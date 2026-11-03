import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api/errors";
import { INTERVIEWS, useInterviews } from "./interviews";

const mocks = vi.hoisted(() => {
  const keepPreviousData = Symbol("keepPreviousData");
  return {
    keepPreviousData,
    useQuery: vi.fn((options: unknown) => options),
    api: { GET: vi.fn(), POST: vi.fn() },
  };
});
vi.mock("@tanstack/react-query", () => ({ keepPreviousData: mocks.keepPreviousData, useQuery: mocks.useQuery }));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));

type QueryOptions = {
  queryKey: readonly unknown[];
  queryFn: () => Promise<unknown>;
  placeholderData?: unknown;
  enabled: boolean;
};

const response = (status: number, body?: unknown) => ({ data: body, error: body, response: new Response(null, { status }) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useInterviews", () => {
  it("keys the query on the slug, the filter and the page", () => {
    const options = useInterviews("TODAY", 2, 25) as unknown as QueryOptions;
    expect(INTERVIEWS).toBe("interviews");
    expect(options.queryKey).toEqual([INTERVIEWS, "list", { when: "TODAY", page: 2, pageSize: 25 }]);
    expect(options.placeholderData).toBe(mocks.keepPreviousData);
    expect(options.enabled).toBe(true);
  });

  it("passes enabled through", () => {
    const options = useInterviews("UPCOMING", 1, 10, false) as unknown as QueryOptions;
    expect(options.enabled).toBe(false);
  });

  it("fetches the page and returns its data", async () => {
    const page = { items: [], page: 1, pageSize: 25, total: 0 };
    mocks.api.GET.mockResolvedValue(response(200, page));
    const options = useInterviews("PAST", 1, 25) as unknown as QueryOptions;
    await expect(options.queryFn()).resolves.toEqual(page);
    expect(mocks.api.GET).toHaveBeenCalledWith("/interviews", { params: { query: { when: "PAST", page: 1, pageSize: 25 } } });
  });

  it("throws an ApiError when the API refuses", async () => {
    mocks.api.GET.mockResolvedValue(response(403, { message: "No access." }));
    const options = useInterviews("TODAY", 1, 25) as unknown as QueryOptions;
    const error = await options.queryFn().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, messages: ["No access."] });
  });
});
