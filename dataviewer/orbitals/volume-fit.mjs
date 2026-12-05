function finiteVector(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function pointBounds(points) {
  if (!Array.isArray(points) || !points.length || points.some(point => !finiteVector(point))) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (let axis = 0; axis < 3; axis++) {
    min[axis] = Math.min(min[axis], point[axis]);
    max[axis] = Math.max(max[axis], point[axis]);
  }
  return { min, max };
}

export function atomVolumeBounds(atoms, minimumZoomToDistance = 5) {
  const points = (Array.isArray(atoms) ? atoms : []).map(atom => [Number(atom?.x), Number(atom?.y), Number(atom?.z)]);
  const bounds = pointBounds(points);
  if (!bounds) return null;
  const center = [0, 1, 2].map(axis => (bounds.min[axis] + bounds.max[axis]) / 2);
  const atomRadius = Math.max(0, ...points.map(point => Math.hypot(...point.map((value, axis) => value - center[axis]))));
  return { ...bounds, fitRadius: Math.max(Number.isFinite(minimumZoomToDistance) && minimumZoomToDistance > 0 ? minimumZoomToDistance : 5, atomRadius) };
}

export function mergeVolumeBounds(...bounds) {
  const usable = bounds.filter(bound => finiteVector(bound?.min) && finiteVector(bound?.max));
  if (!usable.length) return null;
  return {
    min: [0, 1, 2].map(axis => Math.min(...usable.map(bound => bound.min[axis]))),
    max: [0, 1, 2].map(axis => Math.max(...usable.map(bound => bound.max[axis]))),
  };
}

export function fullGridVolumeBounds(grid) {
  const dims = grid?.dimensions;
  if (!Array.isArray(dims) || dims.length !== 3 || dims.some(value => !Number.isSafeInteger(value) || value < 1)
    || !finiteVector(grid?.origin) || !Array.isArray(grid?.axes) || grid.axes.length !== 3 || grid.axes.some(axis => !finiteVector(axis))) {
    throw new TypeError('Camera fitting requires a valid affine volume grid.');
  }
  const corners = [];
  for (let mask = 0; mask < 8; mask++) {
    const index = [0, 1, 2].map(axis => (mask & (1 << axis)) ? dims[axis] - 1 : 0);
    corners.push([0, 1, 2].map(component => grid.origin[component]
      + index.reduce((sum, coordinate, axis) => sum + coordinate * grid.axes[axis][component], 0)));
  }
  return pointBounds(corners);
}

/** Bounds the voxels that can contribute to the current visible threshold. Grid units must already be renderer coordinates. */
export function visibleVolumeBounds(grid, values, { mode, isovalue, signed = false, cellPadding = 1 } = {}) {
  const dims = grid?.dimensions;
  if (!Array.isArray(dims) || dims.length !== 3 || dims.some(value => !Number.isSafeInteger(value) || value < 1)
    || !finiteVector(grid?.origin) || !Array.isArray(grid?.axes) || grid.axes.length !== 3 || grid.axes.some(axis => !finiteVector(axis))) {
    throw new TypeError('Camera fitting requires a valid affine volume grid.');
  }
  const voxelCount = dims.reduce((product, value) => product * value, 1);
  if (!values || values.length !== voxelCount || !Number.isFinite(isovalue) || isovalue <= 0
    || !Number.isSafeInteger(cellPadding) || cellPadding < 0 || !['cloud', 'phase', 'density', 'probability'].includes(mode)) {
    throw new TypeError('Camera fitting requires the displayed scalar field, mode, and positive contour.');
  }
  let minValue = Infinity, maxValue = -Infinity;
  for (const value of values) { if (!Number.isFinite(value)) throw new TypeError('Camera fitting values must be finite.'); minValue = Math.min(minValue, value); maxValue = Math.max(maxValue, value); }
  const cloudRamp = mode === 'cloud' ? Math.min(isovalue * 0.02, Math.max(Number.EPSILON, (maxValue - minValue) * 0.01)) : 0;
  const cutoff = mode === 'cloud' ? isovalue - cloudRamp : isovalue;
  const useSigned = mode === 'phase' || (mode === 'cloud' && signed);
  let minIndex = [Infinity, Infinity, Infinity];
  let maxIndex = [-Infinity, -Infinity, -Infinity];
  let visibleVoxelCount = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const contributes = useSigned ? Math.abs(value) >= cutoff : value >= cutoff;
    if (!contributes) continue;
    const x = Math.floor(i / (dims[1] * dims[2]));
    const y = Math.floor((i - x * dims[1] * dims[2]) / dims[2]);
    const z = i - x * dims[1] * dims[2] - y * dims[2];
    if (x < minIndex[0]) minIndex[0] = x;
    if (y < minIndex[1]) minIndex[1] = y;
    if (z < minIndex[2]) minIndex[2] = z;
    if (x > maxIndex[0]) maxIndex[0] = x;
    if (y > maxIndex[1]) maxIndex[1] = y;
    if (z > maxIndex[2]) maxIndex[2] = z;
    visibleVoxelCount++;
  }
  if (!visibleVoxelCount) return null;
  minIndex = minIndex.map((value, axis) => Math.max(0, value - cellPadding));
  maxIndex = maxIndex.map((value, axis) => Math.min(dims[axis] - 1, value + cellPadding));
  const corners = [];
  for (let mask = 0; mask < 8; mask++) {
    const index = [0, 1, 2].map(axis => (mask & (1 << axis)) ? maxIndex[axis] : minIndex[axis]);
    corners.push([0, 1, 2].map(component => grid.origin[component]
      + index.reduce((sum, coordinate, axis) => sum + coordinate * grid.axes[axis][component], 0)));
  }
  return Object.freeze({ ...pointBounds(corners), indexMin: Object.freeze(minIndex), indexMax: Object.freeze(maxIndex),
    visibleVoxelCount, cutoff, cellPadding });
}

function boundsCenterRadius(bounds) {
  if (!finiteVector(bounds?.min) || !finiteVector(bounds?.max)) return null;
  const center = [0, 1, 2].map(axis => (bounds.min[axis] + bounds.max[axis]) / 2);
  const radius = Math.hypot(...[0, 1, 2].map(axis => (bounds.max[axis] - bounds.min[axis]) / 2));
  return radius > 0 ? { center, radius } : { center, radius: 0.5 };
}

export function volumeBoundsRadius(bounds) { return boundsCenterRadius(bounds)?.radius ?? null; }

/** Fit a bounding sphere while preserving a baseline camera orientation and accounting for portrait aspect. */
export function fitVolumeCameraView({ baseView, baseDistance, referenceBounds, referenceRadius, targetBounds, currentAspect, margin = 1.12 } = {}) {
  if (!Array.isArray(baseView) || baseView.length !== 8 || baseView.some(value => !Number.isFinite(value))
    || !Number.isFinite(baseDistance) || !(baseDistance > 0)
    || !(currentAspect > 0) || !(margin >= 1)) throw new TypeError('Camera fit inputs are invalid.');
  const reference = boundsCenterRadius(referenceBounds);
  const target = boundsCenterRadius(targetBounds);
  if (!reference || !target) throw new TypeError('Camera fit bounds must have finite extent.');
  const fitReferenceRadius = Number.isFinite(referenceRadius) && referenceRadius > 0 ? referenceRadius : reference.radius;
  const view = [...baseView];
  view[0] = target.center[0] === 0 ? 0 : -target.center[0];
  view[1] = target.center[1] === 0 ? 0 : -target.center[1];
  view[2] = target.center[2] === 0 ? 0 : -target.center[2];
  const aspectFactor = Math.max(1, 1 / currentAspect);
  const distance = baseDistance * (target.radius / fitReferenceRadius) * aspectFactor * margin;
  return Object.freeze({ view: Object.freeze(view), distance, center: Object.freeze(target.center), radius: target.radius,
    referenceRadius: fitReferenceRadius, currentAspect, margin });
}
