export const SPHERE_PROJECTION_NOTICE_MAX_CHARS = 1400;

const METHOD_KEYS = Object.freeze([
  ['getCanvas', 'canvas'],
  ['modelToScreen', 'project'],
  ['getView', 'view'],
  ['getSlab', 'slab'],
  ['getPerceivedDistance', 'distance'],
]);

function numeric(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '?';
  const rounded = Number(value.toPrecision(6));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function rect(value) {
  if (!value || typeof value !== 'object') return '?';
  return [value.left, value.top, value.right, value.bottom, value.width, value.height].map(numeric).join(',');
}

function pair(value) {
  return value && typeof value === 'object' ? [value.x, value.y].map(numeric).join(',') : '?';
}

function bounds(value) {
  if (!value || typeof value !== 'object') return '?';
  return [value.minX, value.minY, value.maxX, value.maxY].map(numeric).join(',');
}

function cameraValues(diagnostic) {
  const camera = diagnostic?.camera;
  const view = camera?.view;
  const slab = camera?.slab;
  const distance = camera?.perceivedDistance;
  const viewValues = view?.available && Array.isArray(view.values) && view.values.length <= 16
    ? view.values.map(numeric).join(',') : '?';
  const slabValues = slab?.available && slab.values && typeof slab.values === 'object'
    ? [slab.values.near, slab.values.far].map(numeric).join(',') : '?';
  const distanceValue = distance?.available ? numeric(distance.value) : '?';
  return `view=${viewValues};slab=${slabValues};distance=${distanceValue}`;
}

function sphereValues(diagnostic) {
  const spheres = diagnostic?.spheres;
  if (!Array.isArray(spheres) || spheres.length !== 2) {
    return `sphereCount=${Array.isArray(spheres) ? spheres.length : '?'};sphereXY=not-two-sphere-case`;
  }
  return spheres.map((sphere, index) =>
    `s${index}.centerXY=${pair(sphere?.centerProjectedXY)};s${index}.aabbXY=${bounds(sphere?.projectedAabbBoundsPage)}`,
  ).join(';');
}

export function formatSphereProjectionNotice(diagnostic) {
  const methods = METHOD_KEYS.map(([key, short]) => `${short}=${diagnostic?.methodAvailability?.[key] === true ? '1' : '0'}`).join(',');
  const canvas = diagnostic?.canvas;
  const summary = [
    'sphere-projection XY diagnostic',
    `status=${diagnostic?.status === 'projected' || diagnostic?.status === 'partial' ? diagnostic.status : 'limited'}`,
    `methods=${methods}`,
    `cssLTRBWH=${rect(canvas?.cssViewportRect)}`,
    `pageLTRBWH=${rect(canvas?.pageRect)}`,
    `bufferWH=${numeric(canvas?.bufferWidth)}x${numeric(canvas?.bufferHeight)}`,
    cameraValues(diagnostic),
    sphereValues(diagnostic),
    'depth/front/near-far/visibility-unverified',
  ].join(';');
  if (summary.length <= SPHERE_PROJECTION_NOTICE_MAX_CHARS) return summary;
  return `sphere-projection summary omitted: ${summary.length} chars exceeds ${SPHERE_PROJECTION_NOTICE_MAX_CHARS}; complete telemetry remains in evidence`;
}

function escapeWorkflowCommandField(value) {
  return String(value).replace(/%/gu, '%25').replace(/\r/gu, '%0D').replace(/\n/gu, '%0A');
}

export function buildSphereProjectionNoticeAnnotation(diagnostic) {
  const summary = formatSphereProjectionNotice(diagnostic);
  if (summary.startsWith('sphere-projection summary omitted:')) {
    return `::warning title=Sphere projection diagnostic bounded::${escapeWorkflowCommandField(summary)}\n`;
  }
  const message = escapeWorkflowCommandField(summary);
  if (message.length > 1800) {
    return '::warning title=Sphere projection diagnostic bounded::summary exceeds escaped annotation limit; complete telemetry remains in evidence\n';
  }
  return `::notice title=Sphere projection telemetry::${message}\n`;
}
