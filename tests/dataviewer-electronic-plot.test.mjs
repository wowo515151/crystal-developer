import assert from 'node:assert/strict';
import test from 'node:test';
import { bandLines, dosPlotRanges, projectDosPoint } from '../dataviewer/electronic/plot.mjs';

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
