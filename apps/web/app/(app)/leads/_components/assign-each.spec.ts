import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { AssignStoppedError, assignEach, assignStopped } from "./assign-each";

describe("assignEach", () => {
  it("assigns every item in order", async () => {
    const assignOne = vi.fn(async (name: string) => `${name} assigned`);
    await expect(assignEach(["A", "B", "C"], assignOne)).resolves.toEqual({ assigned: ["A assigned", "B assigned", "C assigned"], refused: [] });
    expect(assignOne.mock.calls.map(([name]) => name)).toEqual(["A", "B", "C"]);
  });

  it("names each refused item with the API's sentence and still assigns the rest", async () => {
    const refusals: Record<string, ApiError> = {
      B: new ApiError(409, ["A candidate with this phone already exists."]),
      C: new ApiError(400, ["This requirement is not open."]),
      D: new ApiError(404, ["This lead was not found."]),
    };
    const outcome = await assignEach(["A", "B", "C", "D", "E"], async (name) => {
      if (refusals[name]) throw refusals[name];
      return name;
    });
    expect(outcome.assigned).toEqual(["A", "E"]);
    expect(outcome.refused).toEqual([
      { item: "B", message: "A candidate with this phone already exists." },
      { item: "C", message: "This requirement is not open." },
      { item: "D", message: "This lead was not found." },
    ]);
  });

  it.each([401, 403, 500])("stops at a %i, which would refuse every lead", async (status) => {
    const assignOne = vi.fn(async (name: string) => {
      if (name === "B") throw new ApiError(status, ["Stop."]);
      return name;
    });
    await expect(assignEach(["A", "B", "C"], assignOne)).rejects.toMatchObject({ status });
    expect(assignOne).toHaveBeenCalledTimes(2);
  });

  it("stops at a network error with a plain sentence and status 0", async () => {
    const error = await assignEach(["A", "B"], async () => {
      throw new TypeError("Failed to fetch");
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AssignStoppedError);
    expect(error).toMatchObject({ status: 0, message: "Can't reach the server. Check your connection and try again." });
  });

  it("attaches what was done before a stop, and says how many went through", async () => {
    const error = await assignEach(["A", "B", "C", "D", "E"], async (name) => {
      if (name === "B") throw new ApiError(409, ["Already in the pipeline."]);
      if (name === "D") throw new ApiError(500, ["Server error."]);
      return `${name} assigned`;
    }).catch((e: unknown) => e);
    const stopped = assignStopped<string>(error);
    expect(stopped?.outcome).toEqual({ assigned: ["A assigned", "C assigned"], refused: [{ item: "B", message: "Already in the pipeline." }] });
    expect(stopped?.remaining).toEqual(["D", "E"]);
    expect(stopped?.status).toBe(500);
    expect(stopped?.message).toBe("2 of 5 assigned. Server error.");
  });

  it("keeps the cause's code, so a session check still sees the shift rule", async () => {
    const error = await assignEach(["A"], async () => {
      throw new ApiError(403, ["Outside your shift."], "OUTSIDE_SHIFT");
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: "OUTSIDE_SHIFT", message: "Outside your shift." });
  });

  it("is not an AssignStoppedError for any other error", () => {
    expect(assignStopped(new Error("x"))).toBeNull();
  });
});
