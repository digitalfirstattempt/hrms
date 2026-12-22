import { afterAll } from "vitest";

/** Kept from before any spec installs fake timers. */
const realSetTimeout = globalThis.setTimeout;

/**
 * Radix gives focus back one timer after a dialog or menu unmounts. When that was the last test of a file, the timer
 * could run after jsdom was gone and fail the whole run. Each spec file now ends one timer turn later (T-2507c).
 */
afterAll(() => new Promise<void>((resolve) => void realSetTimeout(resolve, 0)));
