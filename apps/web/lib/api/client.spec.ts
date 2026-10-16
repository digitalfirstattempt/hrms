import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const API_URL = "http://localhost:4100/api/v1";
const ID = "6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e";
const OTHER_ID = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

/**
 * `client.ts` reads `NEXT_PUBLIC_API_URL` and `fetch` when it is imported, so each test stubs both
 * first and imports a fresh copy. The vitest environment is node: there is no DOM, `fetch`,
 * `Request` and `Response` are Node's own.
 */
async function loadClient() {
  const fetchMock = vi.fn((_request: Request) =>
    Promise.resolve(
      new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_API_URL", API_URL);
  vi.resetModules();
  const { api } = await import("./client");
  /** The `Request` the nth call sent to `fetch`. */
  const sent = (call = 0): Request => {
    const request = fetchMock.mock.calls[call]?.[0];
    if (!request) throw new Error("fetch was not called");
    return request;
  };
  return { api, fetchMock, sent };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("api client: X-Requested-With (D-006)", () => {
  it("runs in the node environment these tests assume", () => {
    expect(typeof window).toBe("undefined");
  });

  it("sends it on POST", async () => {
    const { api, sent } = await loadClient();
    await api.POST("/auth/logout");
    expect(sent().method).toBe("POST");
    expect(sent().headers.get("X-Requested-With")).toBe("fetch");
  });

  it("sends it on PATCH", async () => {
    const { api, sent } = await loadClient();
    await api.PATCH("/employees/{id}/salary", {
      params: { path: { id: ID } },
      body: { salaryPaise: 3_500_000 },
    });
    expect(sent().method).toBe("PATCH");
    expect(sent().headers.get("X-Requested-With")).toBe("fetch");
  });

  it("sends it on PUT", async () => {
    const { api, sent } = await loadClient();
    await api.PUT("/company-settings", {
      body: { gstin: "27AAPFU0939F1ZV", state: "Maharashtra" },
    });
    expect(sent().method).toBe("PUT");
    expect(sent().headers.get("X-Requested-With")).toBe("fetch");
  });

  it("sends it on DELETE", async () => {
    const { api, sent } = await loadClient();
    await api.DELETE("/vendors/{id}/requirements/{requirementId}", {
      params: { path: { id: ID, requirementId: OTHER_ID } },
    });
    expect(sent().method).toBe("DELETE");
    expect(sent().headers.get("X-Requested-With")).toBe("fetch");
  });

  it("does not add it to a GET, so a read needs no CORS preflight", async () => {
    const { api, sent } = await loadClient();
    await api.GET("/health");
    expect(sent().method).toBe("GET");
    expect(sent().headers.has("X-Requested-With")).toBe(false);
  });

  it("overwrites a caller-supplied value on a write instead of passing it on", async () => {
    const { api, sent } = await loadClient();
    await api.POST("/auth/logout", { headers: { "X-Requested-With": "something-else" } });
    expect(sent().headers.get("X-Requested-With")).toBe("fetch");
  });
});

describe("api client: setup", () => {
  it("sends the session cookie with every call", async () => {
    const { api, sent } = await loadClient();
    await api.GET("/health");
    await api.POST("/auth/logout");
    expect(sent(0).credentials).toBe("include");
    expect(sent(1).credentials).toBe("include");
  });

  it("calls the API at NEXT_PUBLIC_API_URL", async () => {
    const { api, sent } = await loadClient();
    await api.GET("/health");
    expect(sent().url).toBe(`${API_URL}/health`);
  });

  it("refuses to load when NEXT_PUBLIC_API_URL is not set", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");
    vi.resetModules();
    await expect(import("./client")).rejects.toThrow(
      "NEXT_PUBLIC_API_URL is not set. Copy .env.example to .env.",
    );
  });
});
