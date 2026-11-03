import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api/errors";
import {
  VENDOR_PORTAL,
  VENDOR_SESSION_KEY,
  useChangeVendorPassword,
  useCurrentVendor,
  useVendorLogin,
  useVendorLogout,
  useVendorSession,
} from "./vendor-session";

const mocks = vi.hoisted(() => {
  const cacheClear = vi.fn();
  const setQueryData = vi.fn();
  const queryClient = { getQueryCache: () => ({ clear: cacheClear }), setQueryData };
  return {
    cacheClear,
    setQueryData,
    queryClient,
    replace: vi.fn(),
    toastError: vi.fn(),
    useQuery: vi.fn((options: unknown) => options),
    useMutation: vi.fn((options: unknown) => options),
    useQueryClient: vi.fn(() => queryClient),
    api: { GET: vi.fn(), POST: vi.fn() },
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.useQuery,
  useMutation: mocks.useMutation,
  useQueryClient: mocks.useQueryClient,
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));

type QueryOptions = { queryKey: readonly unknown[]; queryFn: () => Promise<unknown> };
type MutationOptions<Arg> = { mutationFn: (arg: Arg) => Promise<unknown>; onSuccess?: (data: unknown) => unknown; onError?: (e: unknown) => unknown };

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
const vendor = { id: "v-1", name: "Deepa Staffing", email: "vendor@example.com" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { location: { replace: mocks.replace } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("vendor session keys", () => {
  it("keeps the vendor key under the portal slug", () => {
    expect(VENDOR_PORTAL).toBe("vendor-portal");
    expect(VENDOR_SESSION_KEY).toEqual(["vendor-portal", "me"]);
  });
});

describe("useVendorSession", () => {
  it("reads the signed-in vendor", async () => {
    const options = useVendorSession() as unknown as QueryOptions;
    expect(options.queryKey).toEqual(VENDOR_SESSION_KEY);
    mocks.api.GET.mockResolvedValue(ok(vendor));
    await expect(options.queryFn()).resolves.toEqual(vendor);
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-portal/auth/me");
  });
});

describe("useCurrentVendor", () => {
  it("returns the vendor once the session is known", () => {
    mocks.useQuery.mockReturnValueOnce({ data: vendor });
    expect(useCurrentVendor()).toEqual(vendor);
  });

  it("throws when it is used outside VendorGate, before the vendor is known", () => {
    mocks.useQuery.mockReturnValueOnce({ data: undefined });
    expect(() => useCurrentVendor()).toThrow("useCurrentVendor must be used inside VendorGate.");
  });
});

describe("useVendorLogin", () => {
  it("posts the credentials and stores the vendor as the session", async () => {
    const options = useVendorLogin() as unknown as MutationOptions<{ email: string; password: string }>;
    mocks.api.POST.mockResolvedValue(ok(vendor));
    await expect(options.mutationFn({ email: "vendor@example.com", password: "pw" })).resolves.toEqual(vendor);
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/auth/login", { body: { email: "vendor@example.com", password: "pw" } });

    options.onSuccess?.(vendor);
    expect(mocks.cacheClear).toHaveBeenCalledTimes(1);
    expect(mocks.setQueryData).toHaveBeenCalledWith(VENDOR_SESSION_KEY, vendor);
  });
});

describe("useVendorLogout", () => {
  it("posts the logout and sends the vendor to the vendor sign-in", async () => {
    const options = useVendorLogout() as unknown as MutationOptions<void>;
    mocks.api.POST.mockResolvedValue(ok(undefined));
    await options.mutationFn();
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/auth/logout");

    options.onSuccess?.(undefined);
    expect(mocks.replace).toHaveBeenCalledWith("/vendor/login");
  });

  it("shows the error when logout fails", () => {
    const options = useVendorLogout() as unknown as MutationOptions<void>;
    options.onError?.(new ApiError(500, ["Logout failed."]));
    expect(mocks.toastError).toHaveBeenCalledWith("Logout failed.");
  });
});

describe("useChangeVendorPassword", () => {
  it("posts the password change", async () => {
    const options = useChangeVendorPassword() as unknown as MutationOptions<{ currentPassword: string; newPassword: string }>;
    mocks.api.POST.mockResolvedValue(ok(undefined));
    await options.mutationFn({ currentPassword: "old-pw", newPassword: "new-pw" });
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/auth/password", {
      body: { currentPassword: "old-pw", newPassword: "new-pw" },
    });
  });
});
