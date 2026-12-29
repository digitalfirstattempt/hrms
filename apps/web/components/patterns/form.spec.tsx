// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Form } from "./form";

afterEach(cleanup);

/** A create form as the app writes them: the button is disabled only once React has re-rendered. */
function CreateForm({ save, onPrevented }: { save: () => Promise<unknown>; onPrevented?: (prevented: boolean) => void }) {
  const create = useMutation({ mutationFn: save });
  return (
    <div onSubmit={(event) => onPrevented?.(event.defaultPrevented)}>
      <Form
        aria-label="Create"
        error={create.error}
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <button type="submit" disabled={create.isPending}>
          Save
        </button>
        {create.isError && <p>failed</p>}
        {create.isSuccess && <p>saved</p>}
      </Form>
    </div>
  );
}

const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const form = () => screen.getByRole("form", { name: "Create" });

describe("Form", () => {
  it("stops the browser's own submit when the handler does not", () => {
    const onSubmit = vi.fn();
    show(<Form aria-label="Create" error={null} onSubmit={onSubmit} />);
    // `fireEvent` answers false when the event's default was prevented.
    expect(fireEvent.submit(form())).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("Form: a second submit while the first is in flight (T-2507)", () => {
  it("sends one request for a double click before the button is disabled, and never lets the browser navigate", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const save = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    const prevented = vi.fn();
    show(<CreateForm save={save} onPrevented={prevented} />);
    act(() => {
      fireEvent.submit(form());
      fireEvent.submit(form());
    });
    expect(prevented.mock.calls).toEqual([[true], [true]]);
    await waitFor(() => expect(save).toHaveBeenCalled());
    act(() => finish(null));
    expect(await screen.findByText("saved")).toBeTruthy();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("lets the user submit again after an error", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(null);
    show(<CreateForm save={save} />);
    fireEvent.submit(form());
    expect(await screen.findByText("failed")).toBeTruthy();
    fireEvent.submit(form());
    expect(await screen.findByText("saved")).toBeTruthy();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("lets the user submit again after a success, and right after a submit that sent nothing", async () => {
    const save = vi.fn().mockResolvedValue(null);
    show(<CreateForm save={save} />);
    fireEvent.submit(form());
    expect(await screen.findByText("saved")).toBeTruthy();
    fireEvent.submit(form());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));

    cleanup();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    show(<Form aria-label="Create" error={null} onSubmit={onSubmit} />);
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("works with no query client", () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(<Form aria-label="Create" error={null} onSubmit={onSubmit} />);
    fireEvent.submit(form());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
