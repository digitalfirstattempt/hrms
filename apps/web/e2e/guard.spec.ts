import { describe, expect, it } from "vitest";
import { assertLoopbackApi } from "./guard";

describe("assertLoopbackApi", () => {
  it.each([
    "http://localhost:4100/api/v1",
    "http://127.0.0.1:4100/api/v1",
    "http://[::1]:4100/api/v1",
    "http://api.localhost:4100/api/v1",
    "http://LOCALHOST:4100/api/v1",
  ])("allows %s", (url) => {
    expect(() => assertLoopbackApi(url, {})).not.toThrow();
  });

  it.each([
    "https://api.example.com/api/v1",
    "http://10.0.0.5:4100/api/v1",
    "http://localhost.example.com/api/v1",
    "http://evil-localhost.com/api/v1",
    "not a url",
    "",
  ])("refuses %j", (url) => {
    expect(() => assertLoopbackApi(url, {})).toThrow("only runs against a local API");
  });

  it("allows a remote API only with SEED_ALLOW_REMOTE=1", () => {
    expect(() => assertLoopbackApi("https://api.example.com/api/v1", { SEED_ALLOW_REMOTE: "1" })).not.toThrow();
    expect(() => assertLoopbackApi("https://api.example.com/api/v1", { SEED_ALLOW_REMOTE: "true" })).toThrow();
  });
});
