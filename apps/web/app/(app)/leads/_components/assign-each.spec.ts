import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { assignEach } from "./assign-each";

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

  it("stops at a network error", async () => {
    const offline = new TypeError("Failed to fetch");
    await expect(
      assignEach(["A", "B"], async () => {
        throw offline;
      }),
    ).rejects.toBe(offline);
  });
});
