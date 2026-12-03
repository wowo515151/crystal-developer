import assert from 'node:assert/strict';
import test from 'node:test';
import { bandAxisRanges, bandLines, clampBandTextPosition, dosPlotRanges, drawBandPlot, normalizeBandPoint, projectDosPoint } from '../dataviewer/electronic/plot.mjs';

test('band path segments keep fractional k coordinates and accumulate with explicit breaks', () => {
  const lines = bandLines({ bands: [{ segments: [
    { label: 'Γ-X', kpoints: [[0,0,0],[0.5,0,0]], energies: [[-1],[1]] },
    { label: 'L-Γ', kpoints: [[0.5,0.5,0.5],[0,0,0]], energies: [[2],[0]] },
  ] }] });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].map(point => point.x), [0, 0.5]);
  assert.ok(lines[1][0].x > lines[0].at(-1).x, 'segment two must follow segment one on the cumulative path axis');
  assert.deepEqual(lines[1][0].kpoint, [0.5,0.5,0.5], 'retain the source fractional reciprocal coordinate');
  assert.equal(lines[1][0].segment, 'L-Γ');
});

test('DOS maps density horizontally and energy vertically with matching numeric ranges', () => {
  const ranges = dosPlotRanges([{ energies: [-2, 0, 2], values: [0, 4, 8] }]);
  assert.deepEqual({ emin: ranges.emin, emax: ranges.emax, densityMax: ranges.densityMax }, { emin: -2, emax: 2, densityMax: 8 });
  const point = projectDosPoint(0, 4, ranges, { left: 64, right: 264, top: 20, bottom: 220 });
  assert.deepEqual(point, { x: 164, y: 120 });
});

test('band display normalization gives unlike units readable equal spans and preserves source tick ranges', () => {
  const lines = [[
    { x: 0, y: 0, z: -96.4 },
    { x: 0.25, y: 19, z: -2.3 },
    { x: 6.75, y: 47, z: 8.7 },
  ]];
  const ranges = bandAxisRanges(lines);
  assert.deepEqual(ranges, { kPath: [0, 6.75], bandOrdinal: [1, 48], energy: [-96.4, 8.7] });
  assert.deepEqual(normalizeBandPoint(lines[0][0], ranges), { x: -1, y: -1, z: -1 });
  assert.deepEqual(normalizeBandPoint(lines[0][2], ranges), { x: 1, y: 1, z: 1 });
  assert.deepEqual(normalizeBandPoint({ x: 3.375, y: 23.5, z: -43.85 }, ranges), { x: 0, y: 0, z: 0 },
    'each axis midpoint maps to the same centered display coordinate despite unlike source units');
  assert.deepEqual(ranges.energy, [-96.4, 8.7], 'source energies remain in eV for tick labels; values are not rewritten');
});

test('band axis labels and ticks stay within the canvas while retaining their true labels', () => {
  assert.deepEqual(clampBandTextPosition('k-path distance', 685, 742, 710, 718, 92), { x: 610, y: 708 });
  assert.deepEqual(clampBandTextPosition('0.123', -12, 1, 710, 718, 34), { x: 8, y: 14 });
});

test('band curves are painted before axis text so labels remain readable', () => {
  const calls = [];
  const context = {
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() { calls.push({ type: 'stroke', style: this.strokeStyle }); },
    fillText(text) { calls.push({ type: 'text', text }); },
    measureText(text) { return { width: String(text).length * 6 }; },
  };
  const canvas = { clientWidth: 400, clientHeight: 300, getContext: () => context };
  const prior = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 1;
  try {
    drawBandPlot(canvas, { energyUnits: 'eV', bands: [{ segments: [{
      kpoints: [[0, 0, 0], [0.5, 0, 0], [1, 0, 0]], energies: [[-2], [0], [3]],
    }] }] });
  } finally {
    if (prior === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prior;
  }
  const seriesStroke = Math.max(...calls.map((call, index) => call.type === 'stroke' && ['#62b8e6', '#75d6b6'].includes(call.style) ? index : -1));
  const firstAxisText = calls.findIndex(call => call.type === 'text' && (call.text.startsWith('Energy') || call.text === 'k-path distance'));
  assert.ok(seriesStroke >= 0 && firstAxisText > seriesStroke, 'colored band series must be behind the readable tick and axis labels');
});
