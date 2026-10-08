import createClient, { type Middleware } from "openapi-fetch";
import type { paths } from "./schema";

const baseUrl = process.env.NEXT_PUBLIC_API_URL;
if (!baseUrl) throw new Error("NEXT_PUBLIC_API_URL is not set. Copy .env.example to .env.");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// The API rejects writes without this header (D-006). GETs skip it so they need no CORS preflight.
const requestedWith: Middleware = {
  onRequest({ request }) {
    if (!SAFE_METHODS.has(request.method)) request.headers.set("X-Requested-With", "fetch");
    return request;
  },
};

/** The only API client. Types come from `schema.ts`, generated from the API's OpenAPI document. */
export const api = createClient<paths>({ baseUrl, credentials: "include" });
api.use(requestedWith);
