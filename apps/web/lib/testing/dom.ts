/**
 * jsdom lacks a few browser APIs that Radix UI (Select, Dialog) calls. Component specs import this
 * once; it only adds what is missing. Specs run with `// @vitest-environment jsdom` (T-762).
 */
export function installDomPolyfills(): void {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
