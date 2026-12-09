import { strict as assert } from "node:assert";
import { test } from "node:test";
import { qrMatrix, renderQrSvg } from "./qr-svg.js";

const URI = "monobrowser://pair?v=1&id=00112233445566778899aabbccddeeff&n=Laptop&k=AAAA&s=ABCDEFGHJKMN&p=45123&a=192.168.1.20";

test("QR matrix has the finder patterns in three corners", () => {
  const matrix = qrMatrix(URI);
  const size = matrix.length;
  assert.ok(size >= 21 && (size - 21) % 4 === 0);
  for (const [row, col] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let i = 0; i < 7; i += 1) {
      assert.equal(matrix[row][col + i], true);
      assert.equal(matrix[row + 6][col + i], true);
      assert.equal(matrix[row + i][col], true);
      assert.equal(matrix[row + i][col + 6], true);
    }
    assert.equal(matrix[row + 3][col + 3], true);
    assert.equal(matrix[row + 1][col + 1], false);
  }
});

test("SVG is deterministic and has a 4-module quiet zone", () => {
  const first = renderQrSvg(URI);
  assert.equal(first, renderQrSvg(URI));
  assert.notEqual(first, renderQrSvg(`${URI}x`));
  const size = qrMatrix(URI).length + 8;
  assert.ok(first.includes(`viewBox="0 0 ${size} ${size}"`));
  const xs = [...first.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="1" fill="#000"\/>/g)];
  assert.ok(xs.length > 20);
  for (const match of xs) {
    assert.ok(Number(match[1]) >= 4 && Number(match[1]) + Number(match[3]) <= size - 4);
    assert.ok(Number(match[2]) >= 4 && Number(match[2]) < size - 4);
  }
});

test("SVG contains only rectangles on a white background and no external resources", () => {
  const svg = renderQrSvg(URI, 'QR "code" <x>');
  const tags = new Set([...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((match) => match[1]));
  assert.deepEqual([...tags].sort(), ["rect", "svg", "title"]);
  assert.ok(svg.includes('<rect width="'));
  assert.ok(svg.includes('fill="#fff"'));
  for (const forbidden of ["href", "url(", "<image", "<script", "onload", "style="]) assert.ok(!svg.includes(forbidden), forbidden);
  assert.ok(!svg.includes("<x>"));
  assert.ok(svg.includes("&lt;x&gt;"));
});
