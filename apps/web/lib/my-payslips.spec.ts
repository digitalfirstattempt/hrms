import { beforeEach, describe, expect, it, vi } from "vitest";
import { MY_PAYSLIPS_KEY, useMyPayslipsOpen } from "./my-payslips";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn((options: unknown) => options),
  api: { GET: vi.fn(), POST: vi.fn() },
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: mocks.useQuery }));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));

type QueryOptions = { queryKey: readonly unknown[]; queryFn: () => Promise<unknown>; enabled: boolean };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useMyPayslipsOpen", () => {
  it("keys the status under the payslips slug and is enabled by default", () => {
    const options = useMyPayslipsOpen() as unknown as QueryOptions;
    expect(MY_PAYSLIPS_KEY).toBe("my-payslips");
    expect(options.queryKey).toEqual([MY_PAYSLIPS_KEY, "status"]);
    expect(options.enabled).toBe(true);
  });

  it("can be disabled for a role with no self-service entry", () => {
    const options = useMyPayslipsOpen(false) as unknown as QueryOptions;
    expect(options.enabled).toBe(false);
  });

  it("returns the status from the API", async () => {
    mocks.api.GET.mockResolvedValue({ data: { open: true }, response: new Response(null, { status: 200 }) });
    const options = useMyPayslipsOpen() as unknown as QueryOptions;
    await expect(options.queryFn()).resolves.toEqual({ open: true });
    expect(mocks.api.GET).toHaveBeenCalledWith("/my-payslips/status");
  });
});
