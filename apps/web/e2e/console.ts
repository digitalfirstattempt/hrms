import type { Page } from "@playwright/test";

/** Collects what a page logs as a console error or throws, so a test can assert the page stayed quiet. */
export function consoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/**
 * The browser logs every 4xx response as a console error ("Failed to load resource: ... status of 400"). A test that
 * provokes one on purpose drops that status with `errors.filter(handled(400))` and still fails on any other error.
 */
export const handled = (status: number) => (message: string) => !message.includes(`status of ${status}`);
