import { validateFirstPartySignedTorsionGeometryInput } from './first-party-signed-torsion-geometry-contract.mjs';

// Scientific convention verified against H. Essen, A Guide to Evclid, section 3.1,
// pp. 20-22: https://www.mech.kth.se/~hanno/EvclidGuideNew.pdf#page=28
// Positive rotation follows the right-hand rule around p1 -> p2; range (-pi, pi].
// Projecting both terminal arms removes axial components; atan2(u dot (v cross w),
// v dot w) implements that signed angle. Our cross-product order is equivalent.
// Verified 2026-12-07; the frozen examples test this bounded geometric convention.

const MIN_ARM = 0.001;
const METRIC_TEMPLATES = Object.freeze([
  Object.freeze({ suffix: 'angle in radians', units: 'rad' }),
  Object.freeze({ suffix: 'angle in degrees', units: 'degrees' }),
  Object.freeze({ suffix: 'sine', units: 'dimensionless' }),
  Object.freeze({ suffix: 'cosine', units: 'dimensionless' }),
]);

function subtract(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function scale(a, factor) { return [a[0] * factor, a[1] * factor, a[2] * factor]; }
function norm(a) { return Math.hypot(a[0], a[1], a[2]); }
function projectedArm(vector, axis) { return subtract(vector, scale(axis, dot(vector, axis))); }
function requireArm(vector, description) {
  const length = norm(vector);
  if (!Number.isFinite(length) || length < MIN_ARM) throw new RangeError(`${description} must be at least ${MIN_ARM} Angstrom.`);
  return length;
}

function signedDihedral(points, tuple) {
  const [i0, i1, i2, i3] = tuple;
  const p0 = points[i0], p1 = points[i1], p2 = points[i2], p3 = points[i3];
  const central = subtract(p2, p1);
  const centralLength = requireArm(central, 'Central torsion arm');
  const u = scale(central, 1 / centralLength);
  const left = subtract(p0, p1);
  const right = subtract(p3, p2);
  requireArm(left, 'First terminal torsion arm');
  requireArm(right, 'Second terminal torsion arm');
  const v = projectedArm(left, u);
  const w = projectedArm(right, u);
  requireArm(v, 'First projected terminal arm');
  requireArm(w, 'Second projected terminal arm');
  const x = dot(v, w);
  const y = dot(cross(u, v), w);
  let angle = Math.atan2(y, x);
  if (angle <= -Math.PI) angle = Math.PI;
  if (Object.is(angle, -0)) angle = 0;
  return angle;
}

export function calculateFirstPartySignedTorsionGeometry(value) {
  const input = validateFirstPartySignedTorsionGeometryInput(value);
  const metrics = [];
  for (let query = 0; query < input.torsions.length; query++) {
    const angle = signedDihedral(input.coordinatesAngstrom, input.torsions[query]);
    const values = [angle, angle * (180 / Math.PI), Math.sin(angle), Math.cos(angle)];
    for (let metric = 0; metric < METRIC_TEMPLATES.length; metric++) {
      const template = METRIC_TEMPLATES[metric];
      const number = Object.is(values[metric], -0) ? 0 : values[metric];
      if (!Number.isFinite(number)) throw new RangeError('Torsion calculation produced a non-finite metric.');
      metrics.push({ label: `Torsion ${query + 1} ${template.suffix}`, value: number, units: template.units });
    }
  }

  const center = [0, 0, 0];
  for (const point of input.coordinatesAngstrom) {
    center[0] += point[0] / input.coordinatesAngstrom.length;
    center[1] += point[1] / input.coordinatesAngstrom.length;
    center[2] += point[2] / input.coordinatesAngstrom.length;
  }
  const centered = input.coordinatesAngstrom.map(point => point.map((value, axis) => {
    const result = value - center[axis];
    if (!Number.isFinite(result)) throw new RangeError('Centered display coordinates are non-finite.');
    return Object.is(result, -0) ? 0 : result;
  }));
  return {
    schema: 1,
    summary: 'Signed dihedral geometry from supplied points; no atom identity, connectivity, energy, force, chemical chirality, or biological interpretation.',
    metrics,
    structure: null,
    network: {
      label: 'Supplied point geometry (centered)',
      nodeCoordinatesAngstrom: centered,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: null,
      nodeValueMeaning: '',
      edgeMeaning: 'No connectivity supplied or inferred.',
      coordinatesMeaning: 'Arithmetic-mean-centered copy of the caller-supplied Angstrom coordinates; metric calculation uses the original supplied coordinates.',
    },
    provenance: {
      engine: 'Original supplied-point signed-dihedral geometry; not a molecular engine.',
      model: 'Four-point geometric projection convention around p1-to-p2; no atom typing or inferred bonds.',
      units: 'Input coordinates Angstrom; outputs radians, degrees, and dimensionless sine/cosine.',
    },
  };
}
