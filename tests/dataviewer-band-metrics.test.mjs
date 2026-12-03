import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { bandInkMetrics } from '../scripts/dataviewer-band-metrics.mjs';

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const kind = Buffer.from(type), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([kind, data])));
  return Buffer.concat([length, kind, data, checksum]);
}
function seriesPng(mode) {
  const width = 710, height = 718, rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1) + 1;
    for (let x = 0; x < width; x++) {
      const at = rowStart + x * 3; raw[at] = 16; raw[at + 1] = 28; raw[at + 2] = 42;
      const oldDiagonal = mode === 'compressed' && x === 264 + Math.floor(y * 194 / 565) && y >= 103 && y <= 668 && (y - 103) % 4 === 0;
      const broadSeries = mode === 'readable' && x >= 68 && x <= 667 && y >= 84 && y <= 591 && (x + y) % 4 === 0;
      if (oldDiagonal || broadSeries) { raw[at] = 98; raw[at + 1] = 184; raw[at + 2] = 230; }
    }
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

test('canvas band metrics reject a diagonal-only plot and accept a readable plot area', () => {
  const region = { top: 44, bottom: 670 };
  const compressed = bandInkMetrics(seriesPng('compressed'), region);
  const readable = bandInkMetrics(seriesPng('readable'), region);
  const passes = metrics => metrics.inkPixels > 200 && metrics.coverageX >= 0.35 && metrics.coverageY >= 0.35;
  assert.equal(passes(compressed), false, 'a thin diagonal axis must not count as readable bands');
  assert.equal(passes(readable), true, 'broad band series should cover a readable canvas area');
});
