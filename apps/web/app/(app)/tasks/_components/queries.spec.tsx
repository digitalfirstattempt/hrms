// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  useArchiveTask,
  useAssignees,
  useCancelMeeting,
  useCreateMeeting,
  useCreateTask,
  useMeetings,
  useTasks,
  useUpdateMeeting,
  useUpdateTask,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("task reads", () => {
  it("asks for one page of tasks with the filters it was given", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 2, pageSize: 20 }));
    const params = { kind: "TASK", view: "CREATED", status: "DONE", q: "cv", page: 2, pageSize: 20 } as const;
    const { result } = renderHook(() => useTasks(params), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/tasks", { params: { query: params } });
  });

  it("surfaces the API sentence when the list fails", async () => {
    api.GET.mockReturnValue(fail(403, "Not allowed."));
    const { result } = renderHook(() => useTasks({ kind: "TASK", view: "ALL", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).messages).toEqual(["Not allowed."]);
  });

  it("drops an empty assignee search from the request", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 100 }));
    const { result } = renderHook(() => useAssignees("", 100), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/tasks/assignees", { params: { query: { q: undefined, pageSize: 100 } } });
  });

  it("sends the assignee search text when there is one", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 100 }));
    const { result } = renderHook(() => useAssignees("Dee", 100), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/tasks/assignees", { params: { query: { q: "Dee", pageSize: 100 } } });
  });

  it("asks for meetings by when", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const { result } = renderHook(() => useMeetings({ when: "PAST", page: 3, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/meetings", { params: { query: { when: "PAST", page: 3, pageSize: 20 } } });
  });
});

describe("task writes", () => {
  it("creates a task and refreshes the Tasks and Follow-ups modules", async () => {
    api.POST.mockReturnValue(ok({ id: "t1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateTask(), { wrapper });
    const body = { title: "Send CVs", notes: null, dueDate: null, assigneeId: "u1", kind: "TASK" } as const;
    await act(() => result.current.mutateAsync(body));
    expect(api.POST).toHaveBeenCalledWith("/tasks", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tasks"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["follow-ups"] });
  });

  it("updates a task by id", async () => {
    api.PATCH.mockReturnValue(ok({ id: "t1" }));
    const { result } = renderHook(() => useUpdateTask(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "t1", body: { status: "DONE" } }));
    expect(api.PATCH).toHaveBeenCalledWith("/tasks/{id}", { params: { path: { id: "t1" } }, body: { status: "DONE" } });
  });

  it("archives a task and throws the API error when it is refused", async () => {
    api.POST.mockReturnValueOnce(ok(null)).mockReturnValueOnce(fail(409, "Already removed."));
    const { result } = renderHook(() => useArchiveTask(), { wrapper });
    await act(() => result.current.mutateAsync("t1"));
    expect(api.POST).toHaveBeenCalledWith("/tasks/{id}/archive", { params: { path: { id: "t1" } } });
    await expect(act(() => result.current.mutateAsync("t1"))).rejects.toThrow("Already removed.");
  });
});

describe("meeting writes", () => {
  it("creates, updates and cancels a meeting, refreshing only the meetings", async () => {
    api.POST.mockReturnValue(ok({ id: "m1" }));
    api.PATCH.mockReturnValue(ok({ id: "m1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const create = renderHook(() => useCreateMeeting(), { wrapper });
    const body = { title: "Review", startsAt: "2026-11-20T04:30:00.000Z", endsAt: "2026-11-20T05:00:00.000Z", location: null, notes: null, attendeeIds: ["u2"] };
    await act(() => create.result.current.mutateAsync(body));
    expect(api.POST).toHaveBeenCalledWith("/meetings", { body });
    const update = renderHook(() => useUpdateMeeting(), { wrapper });
    await act(() => update.result.current.mutateAsync({ id: "m1", body: { title: "Review 2" } }));
    expect(api.PATCH).toHaveBeenCalledWith("/meetings/{id}", { params: { path: { id: "m1" } }, body: { title: "Review 2" } });
    const cancel = renderHook(() => useCancelMeeting(), { wrapper });
    await act(() => cancel.result.current.mutateAsync("m1"));
    expect(api.POST).toHaveBeenCalledWith("/meetings/{id}/archive", { params: { path: { id: "m1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tasks", "meetings"] });
    expect(spy).not.toHaveBeenCalledWith({ queryKey: ["follow-ups"] });
  });
});
