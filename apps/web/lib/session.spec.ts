import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api/errors";
import { SESSION_KEY, useCurrentUser, useLogin, useLogout, useSession } from "./session";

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
const user = { id: "u-1", name: "Deepa", email: "deepa@example.com", role: "MANAGER", reportsToId: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { location: { replace: mocks.replace } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSession", () => {
  it("reads the signed-in user under the auth key", async () => {
    const options = useSession() as unknown as QueryOptions;
    expect(options.queryKey).toEqual(SESSION_KEY);
    mocks.api.GET.mockResolvedValue(ok(user));
    await expect(options.queryFn()).resolves.toEqual(user);
    expect(mocks.api.GET).toHaveBeenCalledWith("/auth/me");
  });

  it("rejects with an ApiError when there is no session", async () => {
    mocks.api.GET.mockResolvedValue({ error: { message: "Not signed in." }, response: new Response(null, { status: 401 }) });
    const options = useSession() as unknown as QueryOptions;
    const error = await options.queryFn().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401 });
  });
});

describe("useCurrentUser", () => {
  it("returns the user once the session is known", () => {
    mocks.useQuery.mockReturnValueOnce({ data: user });
    expect(useCurrentUser()).toEqual(user);
  });

  it("throws when it is used outside SessionGate, before the user is known", () => {
    mocks.useQuery.mockReturnValueOnce({ data: undefined });
    expect(() => useCurrentUser()).toThrow("useCurrentUser must be used inside SessionGate.");
  });
});

describe("useLogin", () => {
  it("posts the credentials to the login route", async () => {
    const options = useLogin() as unknown as MutationOptions<{ email: string; password: string }>;
    mocks.api.POST.mockResolvedValue(ok(user));
    await expect(options.mutationFn({ email: "deepa@example.com", password: "pw" })).resolves.toEqual(user);
    expect(mocks.api.POST).toHaveBeenCalledWith("/auth/login", { body: { email: "deepa@example.com", password: "pw" } });
  });

  it("drops cached queries and stores the new user as the session", () => {
    const options = useLogin() as unknown as MutationOptions<{ email: string; password: string }>;
    options.onSuccess?.(user);
    expect(mocks.cacheClear).toHaveBeenCalledTimes(1);
    expect(mocks.setQueryData).toHaveBeenCalledWith(SESSION_KEY, user);
  });
});

describe("useLogout", () => {
  it("posts the logout and sends the browser to the sign-in page", async () => {
    const options = useLogout() as unknown as MutationOptions<void>;
    mocks.api.POST.mockResolvedValue(ok(undefined));
    await options.mutationFn();
    expect(mocks.api.POST).toHaveBeenCalledWith("/auth/logout");

    options.onSuccess?.(undefined);
    expect(mocks.replace).toHaveBeenCalledWith("/login");
  });

  it("shows the error when logout fails", () => {
    const options = useLogout() as unknown as MutationOptions<void>;
    options.onError?.(new ApiError(500, ["Logout failed."]));
    expect(mocks.toastError).toHaveBeenCalledWith("Logout failed.");
    options.onError?.(new Error("internal"));
    expect(mocks.toastError).toHaveBeenLastCalledWith("Something went wrong. Try again.");
  });
});
