import { describe, expect, it } from "vitest";
import { ApiError, errorMessage, fieldMessage, isForbidden, isNotFound, isOutsideShift, unplacedMessages, unwrap } from "./errors";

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

  it("treats an empty message list like a missing message, so an alert is never blank", async () => {
    const error = await caught(unwrap(result(400, { error: { statusCode: 400, message: [], fields: {} } })));
    expect(error.messages).toEqual([FALLBACK]);
    expect(error.message).toBe(FALLBACK);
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

describe("validation fields", () => {
  const body = {
    statusCode: 400,
    message: ["Enter the name.", "Enter a valid email address.", "The email is too long."],
    error: "Bad Request",
    fields: { name: ["Enter the name."], email: ["Enter a valid email address.", "The email is too long."] },
  };

  it("unwrap keeps the API's fields on the error", async () => {
    const error = await caught(unwrap(result(400, { error: body })));
    expect(error.messages).toEqual(body.message);
    expect(error.fields).toEqual(body.fields);
  });

  it("ignores a fields value that is not a map of sentences", async () => {
    const error = await caught(unwrap(result(400, { error: { message: ["Bad."], fields: { name: [1] } } })));
    expect(error.fields).toEqual({});
    const other = await caught(unwrap(result(400, { error: { message: ["Bad."], fields: "no" } })));
    expect(other.fields).toEqual({});
  });

  it("fieldMessage joins one field's sentences, and is null for none or a non-API error", async () => {
    const error = await caught(unwrap(result(400, { error: body })));
    expect(fieldMessage(error, "email")).toBe("Enter a valid email address. The email is too long.");
    expect(fieldMessage(error, "phone")).toBeNull();
    expect(fieldMessage(new TypeError("x"), "email")).toBeNull();
  });

  it("unplacedMessages drops what a shown field already shows and keeps the rest", async () => {
    const error = await caught(unwrap(result(400, { error: body })));
    expect(unplacedMessages(error, new Set(["name", "email"]))).toEqual([]);
    expect(unplacedMessages(error, new Set(["name"]))).toEqual(["Enter a valid email address.", "The email is too long."]);
    expect(unplacedMessages(error, new Set())).toEqual(body.message);
  });

  it("unplacedMessages keeps a sentence with no field, and a plain error's text", async () => {
    const conflict = await caught(unwrap(result(409, { error: { message: "Already exists." } })));
    expect(unplacedMessages(conflict, new Set(["name"]))).toEqual(["Already exists."]);
    expect(unplacedMessages(new TypeError("x"), new Set())).toEqual([NETWORK]);
  });
});

describe("isNotFound (T-2386c)", () => {
  it("is true only for an ApiError with status 404", () => {
    expect(isNotFound(new ApiError(404, ["Draft not found."]))).toBe(true);
    expect(isNotFound(new ApiError(400, ["Validation failed (uuid is expected)"]))).toBe(false);
    expect(isNotFound(new ApiError(403, ["Forbidden"]))).toBe(false);
    expect(isNotFound(new Error("404"))).toBe(false);
    expect(isNotFound(null)).toBe(false);
  });
});

describe("isForbidden and isOutsideShift", () => {
  it("is true for a 403 and false for the shift rule or other statuses", () => {
    expect(isForbidden(new ApiError(403, ["No."]))).toBe(true);
    expect(isForbidden(new ApiError(403, ["Outside your shift."], "OUTSIDE_SHIFT"))).toBe(false);
    expect(isForbidden(new ApiError(404, ["No."]))).toBe(false);
    expect(isForbidden(new Error("x"))).toBe(false);
  });

  it("checks isOutsideShift accurately", () => {
    expect(isOutsideShift(new ApiError(403, ["Outside your shift."], "OUTSIDE_SHIFT"))).toBe(true);
    expect(isOutsideShift(new ApiError(403, ["Forbidden."]))).toBe(false);
    expect(isOutsideShift(new Error("Outside shift"))).toBe(false);
  });

  it("handles non-string code and missing code in body", async () => {
    const errNumberCode = await caught(unwrap(result(400, { error: { message: "Bad", code: 123 } })));
    expect(errNumberCode.code).toBeUndefined();
    const errStringCode = await caught(unwrap(result(400, { error: { message: "Bad", code: "TEST_CODE" } })));
    expect(errStringCode.code).toBe("TEST_CODE");
  });
});

describe("isOutsideShift", () => {
  it("is true for OUTSIDE_SHIFT and ON_LEAVE (T-2330)", () => {
    expect(isOutsideShift(new ApiError(403, ["On leave."], "ON_LEAVE"))).toBe(true);
    expect(isForbidden(new ApiError(403, ["On leave."], "ON_LEAVE"))).toBe(false);
    expect(isOutsideShift(new ApiError(403, ["Outside your shift."], "OUTSIDE_SHIFT"))).toBe(true);
    expect(isOutsideShift(new ApiError(403, ["No."]))).toBe(false);
    expect(isOutsideShift(new ApiError(403, ["Other code."], "OTHER_CODE"))).toBe(false);
    expect(isOutsideShift(new Error("x"))).toBe(false);
  });
});

describe("body parsing edge cases", () => {
  it("ignores non-string code and null fields", async () => {
    const error = await caught(unwrap(result(400, { error: { message: "Error", code: 1234, fields: null } })));
    expect(error.code).toBeUndefined();
    expect(error.fields).toEqual({});
  });
});
