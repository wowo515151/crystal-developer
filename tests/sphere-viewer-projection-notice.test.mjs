import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildSphereProjectionNoticeAnnotation, formatSphereProjectionNotice, SPHERE_PROJECTION_NOTICE_MAX_CHARS } from '../dataviewer/solvers/adapters/sphere-viewer-projection-notice.mjs';

const fullDiagnostic = () => ({
  status: 'projected',
  methodAvailability: { getCanvas: true, modelToScreen: true, getView: true, getSlab: true, getPerceivedDistance: true },
  canvas: {
    cssViewportRect: { left: 11, top: 13, right: 411, bottom: 313, width: 400, height: 300 },
    pageRect: { left: 17, top: 23, right: 417, bottom: 323, width: 400, height: 300 },
    bufferWidth: 800, bufferHeight: 600,
  },
  camera: {
    view: { available: true, values: [1, 2, 3, 4] },
    slab: { available: true, values: { near: 0.5, far: 2500 } },
    perceivedDistance: { available: true, value: 55 },
  },
  spheres: [
    { centerProjectedXY: { x: 201, y: 151 }, projectedAabbBoundsPage: { minX: 170, minY: 120, maxX: 232, maxY: 182 } },
    { centerProjectedXY: { x: 299, y: 249 }, projectedAabbBoundsPage: { minX: 268, minY: 218, maxX: 330, maxY: 280 } },
  ],
});

test('notice carries both centers, projected corner envelopes, canvas, camera, methods, and limits', () => {
  const text = formatSphereProjectionNotice(fullDiagnostic());
  assert.ok(text.length <= SPHERE_PROJECTION_NOTICE_MAX_CHARS);
  for (const value of ['canvas=1', 'project=1', 'view=1,2,3,4', 'slab=0.5,2500', 'distance=55',
    'cssLTRBWH=11,13,411,313,400,300', 'pageLTRBWH=17,23,417,323,400,300', 'bufferWH=800x600',
    's0.centerXY=201,151', 's0.aabbXY=170,120,232,182', 's1.centerXY=299,249', 's1.aabbXY=268,218,330,280',
    'depth/front/near-far/visibility-unverified']) assert.ok(text.includes(value), value);
});

test('finite extreme values still fit without dropping view or sphere coordinates', () => {
  const diagnostic = fullDiagnostic();
  const high = Number.MAX_VALUE;
  const low = -Number.MAX_VALUE;
  diagnostic.canvas.cssViewportRect = { left: high, top: low, right: high, bottom: low, width: high, height: high };
  diagnostic.canvas.pageRect = { left: low, top: high, right: low, bottom: high, width: high, height: high };
  diagnostic.canvas.bufferWidth = high;
  diagnostic.canvas.bufferHeight = high;
  diagnostic.camera.view.values = Array(16).fill(high);
  diagnostic.camera.slab.values = { near: low, far: high };
  diagnostic.camera.perceivedDistance.value = low;
  for (const sphere of diagnostic.spheres) {
    sphere.centerProjectedXY = { x: high, y: low };
    sphere.projectedAabbBoundsPage = { minX: low, minY: low, maxX: high, maxY: high };
  }
  const text = formatSphereProjectionNotice(diagnostic);
  assert.ok(text.length <= SPHERE_PROJECTION_NOTICE_MAX_CHARS);
  assert.ok(text.includes('view=1.79769e+308')); 
  assert.ok(text.includes('slab=-1.79769e+308,1.79769e+308'));
  assert.ok(text.includes('distance=-1.79769e+308'));
  assert.ok(text.includes('s1.aabbXY=-1.79769e+308,-1.79769e+308,1.79769e+308,1.79769e+308'));
});

test('unavailable or nonfinite values remain explicit and do not throw', () => {
  const diagnostic = { status: 'unavailable', methodAvailability: { getCanvas: false, modelToScreen: false },
    canvas: { cssViewportRect: null, pageRect: null, bufferWidth: Infinity, bufferHeight: NaN },
    camera: { view: { available: false }, slab: { available: false }, perceivedDistance: { available: false } },
    spheres: [{ centerProjectedXY: null, projectedAabbBoundsPage: null }] };
  const text = formatSphereProjectionNotice(diagnostic);
  assert.ok(text.includes('status=limited'));
  assert.ok(text.includes('cssLTRBWH=?;pageLTRBWH=?;bufferWH=?x?'));
  assert.ok(text.includes('view=?;slab=?;distance=?'));
  assert.ok(text.includes('sphereCount=1;sphereXY=not-two-sphere-case'));
});

test('separate workflow notice is escaped, bounded, and never includes injected status text', () => {
  const diagnostic = fullDiagnostic();
  diagnostic.status = '::error\r\n::evil%';
  diagnostic.canvas.cssViewportRect.left = '::evil\r\n%';
  const annotation = buildSphereProjectionNoticeAnnotation(diagnostic);
  assert.ok(annotation.startsWith('::notice title=Sphere projection telemetry::'));
  assert.ok(annotation.includes('cssLTRBWH=?,13,411,313,400,300'));
  assert.ok(!annotation.includes('::evil'));
  assert.ok(!annotation.includes('%0D') && !annotation.includes('%0A') && !annotation.includes('%25'));
  assert.equal((annotation.match(/\n/gu) || []).length, 1);
  assert.ok(annotation.length <= 1800 + '::notice title=Sphere projection telemetry::'.length + 1);
});

test('checker records and notices telemetry before the unqualified extreme-span diagnostic capture', () => {
  const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
  const notice = checker.indexOf('emitSphereProjectionNotice(sphereProjectionTelemetry)');
  const capture = checker.indexOf("captureDiagnostic('first-party-sphere-union-area-max-bounds.png'");
  assert.ok(notice >= 0 && capture > notice);
  assert.ok(checker.includes('evidence.viewerDiagnostics.sphereUnionAreaMaximumBounds = sphereProjectionTelemetry;'));
  assert.ok(checker.includes("check('first-party-sphere-union-area-maximum-bounds-display-diagnostic-unqualified'"));
  assert.ok(checker.includes('assert.ok(item.sceneInk.sceneInkPixels > 5_000, failureMessage);'));
  assert.ok(!checker.includes('viewer-projection-telemetry-recorded'));
  assert.ok(checker.includes('function buildFailureAnnotation(failure, checks)'));
  assert.ok(!checker.includes('failure?.diagnosticNotice'));
});
