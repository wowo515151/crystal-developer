import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { bandInkMetrics, sceneInkMetrics } from '../scripts/dataviewer-band-metrics.mjs';
import { RENDER_IMAGE_BUDGET_NAMES, recordRenderImage } from '../scripts/render-image-budget.mjs';
import './first-party-sphere-visual-footprints.test.mjs';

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

function scenePng(mode) {
  const width = 200, height = 200, rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1) + 1;
    for (let x = 0; x < width; x++) {
      const at = rowStart + x * 3; raw[at] = 17; raw[at + 1] = 29; raw[at + 2] = 44;
      const overlayOnly = mode === 'overlay-only' && x >= 15 && x <= 185 && y >= 6 && y <= 32;
      const visibleAtom = mode === 'atom-scene' && ((x - 84) ** 2 + (y - 100) ** 2 <= 16 ** 2 || (x - 116) ** 2 + (y - 100) ** 2 <= 16 ** 2);
      if (overlayOnly) { raw[at] = 220; raw[at + 1] = 170; raw[at + 2] = 80; }
      if (visibleAtom) { raw[at] = 218; raw[at + 1] = 60; raw[at + 2] = 46; }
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

test('retained-scene metrics require central model pixels and ignore a top overlay on a solid canvas', () => {
  const empty = sceneInkMetrics(scenePng('empty'));
  const overlayOnly = sceneInkMetrics(scenePng('overlay-only'));
  const atomScene = sceneInkMetrics(scenePng('atom-scene'));
  assert.equal(empty.sceneInkPixels, 0, 'solid background alone is not a rendered model');
  assert.equal(overlayOnly.sceneInkPixels, 0, 'a HUD/error overlay outside the plot region is not model evidence');
  assert.ok(atomScene.dominantBackgroundPixels > atomScene.width * atomScene.height * 0.5);
  assert.ok(atomScene.sceneInkPixels > 100, 'visible central atom pixels count as a nonblank renderer frame');
});

test('hosted image evidence budget covers seven normal and four conditional diagnostics exactly once', () => {
  const normal = ['zno-pubchem-2d-visible.png', 'zno-mc3d-crystal-3d-visible.png', 'nomad-disordered-before.png',
    'nomad-disordered-after-masked.png', 'nomad-disordered-visible.png', 'nio-projector-cloud-field-only.png', 'mobile-results-375.png'];
  const beforeDisorder = ['zno-pubchem-2d-visible.png', 'zno-mc3d-crystal-3d-visible.png'];
  const afterDisorder = ['nio-projector-cloud-field-only.png', 'mobile-results-375.png'];
  const firstUnsupported = ['nomad-disordered-before.png', 'nomad-disordered-after-masked.png', 'nomad-disordered-visible.png'];
  const conditionalDiagnostics = ['camera-reset-before.png', 'camera-reset-after.png', 'nio-camera-reset-before.png', 'nio-camera-reset-after.png'];
  assert.equal(RENDER_IMAGE_BUDGET_NAMES.length, 11);
  assert.deepEqual(new Set(RENDER_IMAGE_BUDGET_NAMES), new Set([...normal, ...conditionalDiagnostics]));
  const images = [];
  for (const name of beforeDisorder) recordRenderImage(images, name, { bytes: 128, sha256: 'a'.repeat(64) });
  let unsupportedCaptured = false;
  for (const _id of ['first-disordered-entry', 'second-disordered-entry']) {
    if (!unsupportedCaptured) {
      for (const name of firstUnsupported) recordRenderImage(images, name, { bytes: 128, sha256: 'b'.repeat(64) });
      unsupportedCaptured = true;
    }
  }
  for (const name of afterDisorder) recordRenderImage(images, name, { bytes: 128, sha256: 'c'.repeat(64) });
  assert.throws(() => recordRenderImage(images, 'nomad-disordered-before.png', { bytes: 128, sha256: 'c'.repeat(64) }), /duplicate/u);
  for (const name of conditionalDiagnostics) recordRenderImage(images, name, { bytes: 128, sha256: 'd'.repeat(64) });
  assert.equal(images.length, 11);
  assert.throws(() => recordRenderImage(images, 'unbudgeted.png', { bytes: 128, sha256: 'e'.repeat(64) }), /unbudgeted/u);
  assert.throws(() => recordRenderImage(images, 'mobile-results-375.png', { bytes: 128, sha256: 'e'.repeat(64) }), /duplicate/u);
});
