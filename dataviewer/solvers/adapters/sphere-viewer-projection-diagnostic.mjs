const MAX_DIAGNOSTIC_SPHERES = 8;
const LIMITATIONS = Object.freeze([
  'modelToScreen telemetry contains XY page coordinates only.',
  'Front-of-camera and near/far clipping semantics are not verified.',
  'Projected bounds are diagnostics, not evidence that an object rendered or a pass criterion.',
]);

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function safeRead(read) {
  try { return { ok: true, value: read() }; }
  catch { return { ok: false, value: null }; }
}

function projectedPoint(viewer, point) {
  const read = safeRead(() => viewer.modelToScreen({ x: point[0], y: point[1], z: point[2] }));
  if (!read.ok || !read.value || Array.isArray(read.value) || typeof read.value !== 'object') return null;
  const x = finite(read.value.x), y = finite(read.value.y);
  return x === null || y === null ? null : { x, y };
}

function corners(center, radius) {
  const result = [];
  for (let mask = 0; mask < 8; mask++) {
    result.push(center.map((coordinate, axis) => coordinate + ((mask >> axis) & 1 ? radius : -radius)));
  }
  return result;
}

function pointInside(point, rect) {
  if (!point || !rect) return null;
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function projectedBounds(points) {
  if (points.some(point => !point)) return null;
  return {
    minX: Math.min(...points.map(point => point.x)),
    minY: Math.min(...points.map(point => point.y)),
    maxX: Math.max(...points.map(point => point.x)),
    maxY: Math.max(...points.map(point => point.y)),
  };
}

function cameraTelemetry(viewer, methods) {
  const viewRead = methods.getView ? safeRead(() => viewer.getView()) : { ok: false, value: null };
  const view = viewRead.ok && Array.isArray(viewRead.value) && viewRead.value.length <= 16
    ? viewRead.value.map(finite) : null;
  const slabRead = methods.getSlab ? safeRead(() => viewer.getSlab()) : { ok: false, value: null };
  const slab = slabRead.ok && slabRead.value && typeof slabRead.value === 'object' ? {
    near: finite(slabRead.value.near), far: finite(slabRead.value.far),
  } : null;
  const distanceRead = methods.getPerceivedDistance ? safeRead(() => viewer.getPerceivedDistance()) : { ok: false, value: null };
  return {
    view: { available: methods.getView, succeeded: viewRead.ok && Array.isArray(viewRead.value), values: view,
      finite: Array.isArray(viewRead.value) && viewRead.value.length <= 16 && viewRead.value.every(value => finite(value) !== null) },
    slab: { available: methods.getSlab, succeeded: slabRead.ok && Boolean(slab), values: slab,
      finite: Boolean(slab && slab.near !== null && slab.far !== null) },
    perceivedDistance: { available: methods.getPerceivedDistance, succeeded: distanceRead.ok,
      value: distanceRead.ok ? finite(distanceRead.value) : null,
      finite: distanceRead.ok && finite(distanceRead.value) !== null },
  };
}

export function collectSphereProjectionDiagnostic(viewer, geometry, pageScroll = {}) {
  const methods = {
    getCanvas: typeof viewer?.getCanvas === 'function',
    modelToScreen: typeof viewer?.modelToScreen === 'function',
    getView: typeof viewer?.getView === 'function',
    getSlab: typeof viewer?.getSlab === 'function',
    getPerceivedDistance: typeof viewer?.getPerceivedDistance === 'function',
  };
  const camera = cameraTelemetry(viewer, methods);
  const base = { schema: 'crystaldeveloper.viewer-projection-diagnostic.v1',
    methodAvailability: methods, camera, canvas: null, spheres: [], limitations: LIMITATIONS };
  if (!geometry || !Array.isArray(geometry.centersAngstrom) || !Array.isArray(geometry.expandedRadiiAngstrom)) {
    return { ...base, status: 'not-applicable', reason: 'sphere-geometry-unavailable' };
  }
  if (geometry.centersAngstrom.length !== geometry.expandedRadiiAngstrom.length
    || geometry.centersAngstrom.length === 0) {
    return { ...base, status: 'unavailable', reason: 'sphere-geometry-invalid' };
  }
  if (geometry.centersAngstrom.length > MAX_DIAGNOSTIC_SPHERES) {
    return { ...base, status: 'limited', reason: 'sphere-count-cap', sphereCount: geometry.centersAngstrom.length,
      maximumReportedSpheres: MAX_DIAGNOSTIC_SPHERES };
  }

  const canvasRead = methods.getCanvas ? safeRead(() => viewer.getCanvas()) : { ok: false, value: null };
  const canvas = canvasRead.value;
  const rectRead = canvasRead.ok && typeof canvas?.getBoundingClientRect === 'function'
    ? safeRead(() => canvas.getBoundingClientRect()) : { ok: false, value: null };
  const rect = rectRead.value;
  const rectValues = rectRead.ok && rect ? {
    left: finite(rect.left), top: finite(rect.top), right: finite(rect.right), bottom: finite(rect.bottom),
    width: finite(rect.width), height: finite(rect.height),
  } : null;
  const scrollX = finite(pageScroll.x), scrollY = finite(pageScroll.y);
  const pageRect = rectValues && Object.values(rectValues).every(value => value !== null) && scrollX !== null && scrollY !== null
    ? { left: rectValues.left + scrollX, top: rectValues.top + scrollY, right: rectValues.right + scrollX,
      bottom: rectValues.bottom + scrollY, width: rectValues.width, height: rectValues.height }
    : null;
  base.canvas = {
    available: methods.getCanvas, succeeded: canvasRead.ok && Boolean(canvas),
    cssViewportRect: rectValues, pageRect, bufferWidth: finite(canvas?.width), bufferHeight: finite(canvas?.height),
    scrollX, scrollY,
  };
  if (!methods.modelToScreen || !pageRect) {
    return { ...base, status: 'unavailable', reason: !methods.modelToScreen ? 'modelToScreen-unavailable' : 'canvas-rect-unavailable' };
  }

  let incomplete = false;
  for (let index = 0; index < geometry.centersAngstrom.length; index++) {
    const center = geometry.centersAngstrom[index];
    const radius = finite(geometry.expandedRadiiAngstrom[index]);
    if (!Array.isArray(center) || center.length !== 3 || center.some(value => finite(value) === null)
      || radius === null || radius < 0) {
      incomplete = true;
      base.spheres.push({ index, status: 'invalid-geometry', centerAngstrom: null, expandedRadiusAngstrom: radius,
        centerProjectedXY: null, aabbProjectedCornersXY: [], projectedAabbBoundsPage: null, centerInsidePageRect: null,
        allAabbCornersInsidePageRect: null });
      continue;
    }
    const corners3d = corners(center, radius);
    const centerProjectedXY = projectedPoint(viewer, center);
    const aabbProjectedCornersXY = corners3d.map(point => projectedPoint(viewer, point));
    const points = [centerProjectedXY, ...aabbProjectedCornersXY];
    if (points.some(point => !point)) incomplete = true;
    base.spheres.push({ index, status: points.every(Boolean) ? 'projected' : 'partial', centerAngstrom: [...center],
      expandedRadiusAngstrom: radius, centerProjectedXY, aabbProjectedCornersXY,
      projectedAabbBoundsPage: projectedBounds(aabbProjectedCornersXY),
      centerInsidePageRect: pointInside(centerProjectedXY, pageRect),
      allAabbCornersInsidePageRect: aabbProjectedCornersXY.every(Boolean)
        ? aabbProjectedCornersXY.every(point => pointInside(point, pageRect)) : null });
  }
  return { ...base, status: incomplete ? 'partial' : 'projected', reason: incomplete ? 'one-or-more-points-unavailable' : null };
}
