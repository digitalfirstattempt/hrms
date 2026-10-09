import { describe, expect, it } from "vitest";
import { ApiError, errorMessage, unwrap } from "./errors";

const FALLBACK = "Something went wrong. Try again.";
const NETWORK = "Can't reach the server. Check your connection and try again.";

/** The shape `openapi-fetch` resolves with. */
function result<T>(status: number, body: { data?: T; error?: unknown } = {}) {
  return Promise.resolve({ ...body, response: new Response(null, { status }) });
}

async function caught(call: Promise<unknown>): Promise<ApiError> {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
  return error;
}

describe("ApiError", () => {
  it("keeps the status and each sentence, and joins them as its message", () => {
    const error = new ApiError(400, ["Name is required.", "Email is invalid."]);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ApiError");
    expect(error.status).toBe(400);
    expect(error.messages).toEqual(["Name is required.", "Email is invalid."]);
    expect(error.message).toBe("Name is required. Email is invalid.");
  });
});

describe("unwrap", () => {
  it("returns the data of a successful call", async () => {
    await expect(unwrap(result(200, { data: { id: "1", name: "Deepa" } }))).resolves.toEqual({ id: "1", name: "Deepa" });
  });

  it("returns undefined for a successful call with no body", async () => {
    await expect(unwrap(result(204))).resolves.toBeUndefined();
  });

  it("throws the API's single message", async () => {
    const error = await caught(unwrap(result(404, { error: { statusCode: 404, message: "Client not found.", error: "Not Found" } })));
    expect(error.status).toBe(404);
    expect(error.messages).toEqual(["Client not found."]);
  });

  it("throws every validation sentence", async () => {
    const error = await caught(unwrap(result(400, { error: { statusCode: 400, message: ["Name is required.", "Email is invalid."] } })));
    expect(error.status).toBe(400);
    expect(error.messages).toEqual(["Name is required.", "Email is invalid."]);
  });

  it("falls back to a plain message for a body it does not understand", async () => {
    for (const body of [undefined, null, "Bad Gateway", { statusCode: 500 }, { message: 42 }, { message: ["ok", 1] }]) {
      const error = await caught(unwrap(result(502, { error: body })));
      expect(error.status).toBe(502);
      expect(error.messages).toEqual([FALLBACK]);
    }
  });

  it("throws on a failed status even when data is present", async () => {
    const error = await caught(unwrap(result(500, { data: { id: "1" }, error: { message: "Boom." } })));
    expect(error.messages).toEqual(["Boom."]);
  });
});

describe("errorMessage", () => {
  it("gives the API's sentences for an ApiError", () => {
    expect(errorMessage(new ApiError(400, ["Name is required.", "Email is invalid."]))).toBe("Name is required. Email is invalid.");
  });

  it("gives the network message for a failed fetch", () => {
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe(NETWORK);
  });

  it("gives the fallback for anything else", () => {
    for (const error of [new Error("internal detail"), "oops", undefined, null, { message: "x" }]) {
      expect(errorMessage(error)).toBe(FALLBACK);
    }
  });
});
