// QR code as a plain rectangular SVG (black on white, 4-module quiet zone) through the MIT-licensed
// `qrcode-generator` package. Deterministic and self-contained: only <svg>, <title> and <rect> elements, no external
// resources, so it can be inserted into the settings page under its strict CSP.
import type qrcodeGenerator from "qrcode-generator";

const QUIET_ZONE = 4;

const escapeXml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Dark modules as a matrix (true = dark). Error correction level M, smallest version that fits. */
export const qrMatrix = (text: string): boolean[][] => {
  // Loaded on first use (pairing screen) instead of at startup.
  const qrcode = require("qrcode-generator") as typeof qrcodeGenerator;
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const rows: boolean[][] = [];
  for (let row = 0; row < size; row += 1) {
    const line: boolean[] = [];
    for (let col = 0; col < size; col += 1) line.push(qr.isDark(row, col));
    rows.push(line);
  }
  return rows;
};

/** Horizontal runs of dark modules per row become one rectangle each. */
export const renderQrSvg = (text: string, label = "QR"): string => {
  const matrix = qrMatrix(text);
  const size = matrix.length + QUIET_ZONE * 2;
  const rects: string[] = [];
  matrix.forEach((line, row) => {
    let col = 0;
    while (col < line.length) {
      if (!line[col]) { col += 1; continue; }
      const start = col;
      while (col < line.length && line[col]) col += 1;
      rects.push(`<rect x="${start + QUIET_ZONE}" y="${row + QUIET_ZONE}" width="${col - start}" height="1" fill="#000"/>`);
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${escapeXml(label)}"><title>${escapeXml(label)}</title><rect width="${size}" height="${size}" fill="#fff"/>${rects.join("")}</svg>`;
};
