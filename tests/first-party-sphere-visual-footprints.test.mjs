import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { spherePaletteFootprintMetrics } from '../scripts/dataviewer-band-metrics.mjs';

const width = 72, height = 48, background = [16, 26, 39];
const palette = { blue: [86, 169, 232], warm: [224, 122, 105] };
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}
function png(pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const scanlines = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) pixels.copy(scanlines, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))]);
}
function frame() {
  const pixels = Buffer.alloc(width * height * 3);
  for (let offset = 0; offset < pixels.length; offset += 3) pixels.set(background, offset);
  return pixels;
}
function paint(pixels, x, y, rgb, opacity = 0.24) {
  const offset = (y * width + x) * 3;
  for (let channel = 0; channel < 3; channel++) pixels[offset + channel] = Math.round(background[channel] * (1 - opacity) + rgb[channel] * opacity);
}
function disk(pixels, centerX, centerY, radius, rgb) {
  for (let y = Math.max(0, centerY - radius); y < Math.min(height, centerY + radius + 1); y++) {
    for (let x = Math.max(0, centerX - radius); x < Math.min(width, centerX + radius + 1); x++) {
      if ((x - centerX) ** 2 + (y - centerY) ** 2 <= radius ** 2) paint(pixels, x, y, rgb);
    }
  }
}
function metrics(pixels) { return spherePaletteFootprintMetrics(png(pixels)); }
function group(result, name) { return result.groups.find(item => item.name === name); }

test('sphere palette footprint metrics describe sparse, clipped, and contaminating shapes without qualifying them', async t => {
  await t.test('blank frame has no palette candidates', () => {
    const result = metrics(frame());
    assert.equal(group(result, 'blue').candidatePixels, 0);
    assert.equal(group(result, 'red').candidatePixels, 0);
    assert.equal(result.confidence, 'heuristic-unvalidated');
  });
  await t.test('one absent sphere remains distinguishable by palette group', () => {
    const pixels = frame(); disk(pixels, 20, 24, 7, palette.blue);
    const result = metrics(pixels);
    assert.ok(group(result, 'blue').candidatePixels > 0);
    assert.equal(group(result, 'red').candidatePixels, 0);
  });
  await t.test('clipped color mask exposes an edge-touching component', () => {
    const pixels = frame(); disk(pixels, 1, 24, 8, palette.blue);
    const component = group(metrics(pixels), 'blue').largestComponents[0];
    assert.ok(component.area > 0);
    assert.equal(component.touchesEdge, true);
    assert.equal(component.interiorMarginPx, 0);
  });
  await t.test('thin label-like palette patch is measurable as elongated', () => {
    const pixels = frame();
    for (let x = 18; x < 52; x++) paint(pixels, x, 24, palette.warm);
    const component = group(metrics(pixels), 'red').largestComponents[0];
    assert.ok(component);
    assert.ok(component.aspectRatio > 5);
    assert.ok(component.occupancy > 0.9);
  });
  await t.test('two sparse separated palette groups have independent interior bounds', () => {
    const pixels = frame(); disk(pixels, 17, 24, 7, palette.blue); disk(pixels, 53, 24, 7, palette.warm);
    const result = metrics(pixels), blue = group(result, 'blue'), red = group(result, 'red');
    assert.ok(blue.candidatePixels > 0 && red.candidatePixels > 0);
    assert.equal(blue.largestComponents.length, 1);
    assert.equal(red.largestComponents.length, 1);
    assert.ok(blue.largestComponents[0].interiorMarginPx > 0);
    assert.ok(red.largestComponents[0].interiorMarginPx > 0);
    assert.ok(blue.bounds.maxX < red.bounds.minX);
  });
  await t.test('neutral text-like pixels do not become palette footprints', () => {
    const pixels = frame();
    for (let x = 14; x < 58; x++) {
      const offset = (12 * width + x) * 3;
      pixels.set([245, 245, 245], offset);
    }
    const result = metrics(pixels);
    assert.equal(group(result, 'blue').candidatePixels, 0);
    assert.equal(group(result, 'red').candidatePixels, 0);
  });
  await t.test('faint neutral text-like pixels are reported as ambiguous palette candidates', () => {
    const pixels = frame();
    for (let x = 14; x < 58; x++) {
      const offset = (12 * width + x) * 3;
      pixels.set([30, 40, 52], offset);
    }
    const result = metrics(pixels);
    assert.ok(group(result, 'blue').candidatePixels > 0);
    assert.ok(group(result, 'red').candidatePixels > 0);
    assert.ok(result.ambiguousPalettePixels > 0);
    assert.ok(result.limitations.some(value => value.includes('not separate objects')));
  });
  await t.test('a palette color that equals the background yields finite empty metrics', () => {
    for (const rgb of [palette.blue, palette.warm]) {
      const pixels = frame();
      for (let offset = 0; offset < pixels.length; offset += 3) pixels.set(rgb, offset);
      const result = metrics(pixels), matching = group(result, rgb === palette.blue ? 'blue' : 'red');
      assert.deepEqual(result.backgroundRgb, rgb);
      assert.equal(matching.degenerateColorRay, true);
      assert.equal(matching.candidatePixels, 0);
      assert.equal(matching.componentCount, 0);
      assert.equal(matching.bounds, null);
      assert.ok(Number.isFinite(result.ambiguousPalettePixels));
    }
  });
});
