"use client";

import qrcode from "qrcode-generator";

/**
 * A QR code drawn in the browser as one inline SVG (T-866a, D-920). The text never leaves the page: no image service, no network call.
 * Always black on a white tile, so the code stays scannable in dark mode (a scanner needs dark on light).
 * Error correction level M. Draws nothing when the text is too long for a QR code.
 */
export function QrCode({ value, label, className }: { value: string; label: string; className?: string }) {
  let path = "";
  let size = 0;
  try {
    const qr = qrcode(0, "M");
    qr.addData(value, "Byte");
    qr.make();
    size = qr.getModuleCount();
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (qr.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`;
      }
    }
  } catch {
    return null;
  }
  const quiet = 4;
  const box = size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="mfa-qr"
      viewBox={`${-quiet} ${-quiet} ${box} ${box}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect x={-quiet} y={-quiet} width={box} height={box} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
