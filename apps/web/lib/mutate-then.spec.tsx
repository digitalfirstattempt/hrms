// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mutateThen } from "./mutate-then";

afterEach(cleanup);

describe("mutateThen (T-2507)", () => {
  it("confirms a write that hides its own button", async () => {
    let draft = true;
    const done = vi.fn();
    function Approve() {
      const client = useQueryClient();
      const approve = useMutation({
        mutationFn: async (id: string) => {
          draft = false;
          return id;
        },
        onSuccess: () => client.invalidateQueries({ queryKey: ["record"] }),
      });
      return <button onClick={() => void mutateThen(approve, "r1", { onSuccess: done })}>Approve</button>;
    }
    function Page() {
      const { data } = useQuery({ queryKey: ["record"], queryFn: async () => ({ draft }) });
      return data?.draft ? <Approve /> : <p>{data ? "Approved" : "Loading"}</p>;
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByText("Approved");
    await waitFor(() => expect(done).toHaveBeenCalledWith("r1"));
  });

  it("calls onError and not onSuccess when the write is refused", async () => {
    const refused = new Error("refused");
    const onSuccess = vi.fn();
    const onError = vi.fn();
    await mutateThen({ mutateAsync: () => Promise.reject(refused) }, undefined, { onSuccess, onError });
    expect(onError).toHaveBeenCalledWith(refused);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("leaves a refusal without onError to the mutation's own error", async () => {
    await expect(mutateThen({ mutateAsync: () => Promise.reject(new Error("refused")) }, undefined, { onSuccess: vi.fn() })).resolves.toBeUndefined();
  });
});
