import { TMAlign } from "../vendor/molstar/lib/mol-math/linear-algebra/3d/tm-align.js";
import { Vec3 } from "../vendor/molstar/lib/mol-math/linear-algebra/3d/vec3.js";

const CASE_IDS = new Set(["1crn-ca-self", "1crn-ca-rigid-z90-translation"]);
const POINT_LIMIT = 64;
const ARRAY_LIMIT = 64;
const FIELD_LIMIT = 32;
const DEPTH_LIMIT = 6;
const NODE_LIMIT = 512;
const SCORE_TOLERANCE = 1e-5;
const CONTROL_TOLERANCE = 1e-4;

function requireProbe(condition, code) {
  if (!condition) throw new Error(code);
}

function ownData(object, key) {
  if ((typeof object !== "object" && typeof object !== "function") || object === null) return { present: false };
  try {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor) return { present: false };
    if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) return { present: true, accessor: true };
    return { present: true, accessor: false, value: descriptor.value };
  } catch {
    return { present: true, accessor: true };
  }
}

function finitePoints(points) {
  return Array.isArray(points) && points.length >= 3 && points.length <= POINT_LIMIT
    && points.every(point => Array.isArray(point) && point.length === 3
      && point.every(value => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 200));
}

function makePositions(points) {
  const positions = TMAlign.Positions.empty(points.length);
  requireProbe(positions && positions.x && positions.y && positions.z, "positions_api_shape");
  requireProbe(positions.x.length === points.length && positions.y.length === points.length && positions.z.length === points.length,
    "positions_api_length");
  for (let i = 0; i < points.length; i += 1) {
    positions.x[i] = points[i][0];
    positions.y[i] = points[i][1];
    positions.z[i] = points[i][2];
  }
  return positions;
}

function project(value, state = { nodes: 0, seen: new WeakSet() }, depth = 0) {
  state.nodes += 1;
  if (state.nodes > NODE_LIMIT) return { kind: "node-budget-truncated" };
  if (value === null) return { kind: "null" };
  const type = typeof value;
  if (type === "number") return Number.isFinite(value) ? { kind: "number", value } : { kind: "non-finite-number" };
  if (type === "string") return { kind: "redacted-string", characterCount: value.length };
  if (type === "boolean") return { kind: "boolean", value };
  if (type === "undefined") return { kind: "undefined" };
  if (type === "function") return { kind: "function" };
  if (type === "bigint") return { kind: "bigint" };
  if (type === "symbol") return { kind: "symbol" };
  if (depth >= DEPTH_LIMIT) return { kind: "depth-truncated" };
  if (state.seen.has(value)) return { kind: "cycle" };
  state.seen.add(value);
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const n = Math.min(value.length, ARRAY_LIMIT);
    const values = [];
    for (let i = 0; i < n; i += 1) values.push(project(value[i], state, depth + 1));
    return { kind: "typed-array", length: value.length, values, truncated: value.length > n };
  }
  if (Array.isArray(value)) {
    const n = Math.min(value.length, ARRAY_LIMIT);
    const values = [];
    for (let i = 0; i < n; i += 1) values.push(project(value[i], state, depth + 1));
    return { kind: "array", length: value.length, values, truncated: value.length > n };
  }
  try {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const names = Object.keys(descriptors).sort();
    const fields = Object.create(null);
    let redactedFieldCount = 0;
    const selected = names.slice(0, FIELD_LIMIT);
    for (const name of selected) {
      const descriptor = descriptors[name];
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) || ["__proto__", "prototype", "constructor"].includes(name)) {
        redactedFieldCount += 1;
      } else if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        fields[name] = { kind: "accessor-not-read" };
      } else {
        fields[name] = project(descriptor.value, state, depth + 1);
      }
    }
    redactedFieldCount += Math.max(0, names.length - selected.length);
    return { kind: "object", fields, redactedFieldCount };
  } catch {
    return { kind: "object-projection-unavailable" };
  }
}

function scalarCheck(object, key, expected, tolerance = 0) {
  const field = ownData(object, key);
  if (!field.present) return { status: "not-observed" };
  if (field.accessor) return { status: "accessor-not-read" };
  if (typeof field.value !== "number" || !Number.isFinite(field.value)) return { status: "wrong-type-or-nonfinite" };
  return { status: Math.abs(field.value - expected) <= tolerance ? "matches-analytical-control" : "differs-from-analytical-control", value: field.value };
}

function alignmentCheck(object, key, expectedLength) {
  const field = ownData(object, key);
  if (!field.present) return { status: "not-observed" };
  if (field.accessor) return { status: "accessor-not-read" };
  const value = field.value;
  const numericArray = Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
  if (!numericArray || value.length !== expectedLength) return { status: "wrong-array-shape" };
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== "number" || !Number.isInteger(value[i]) || value[i] !== i) return { status: "differs-from-identity-control" };
  }
  return { status: "matches-identity-control", length: value.length };
}

function coordinateResidual(points, expected, matrix) {
  try {
    let maxAbsoluteCoordinateError = 0;
    let squaredDistance = 0;
    for (let i = 0; i < points.length; i += 1) {
      const out = new Float64Array(3);
      Vec3.transformMat4(out, points[i], matrix);
      let distance2 = 0;
      for (let axis = 0; axis < 3; axis += 1) {
        if (!Number.isFinite(out[axis])) return { status: "transformed-coordinate-nonfinite" };
        const difference = out[axis] - expected[i][axis];
        maxAbsoluteCoordinateError = Math.max(maxAbsoluteCoordinateError, Math.abs(difference));
        distance2 += difference * difference;
      }
      squaredDistance += distance2;
    }
    const rmsCoordinateResidual = Math.sqrt(squaredDistance / points.length);
    const matches = maxAbsoluteCoordinateError <= CONTROL_TOLERANCE && rmsCoordinateResidual <= CONTROL_TOLERANCE;
    return { status: matches ? "matches-known-coordinate-control" : "differs-from-known-coordinate-control",
      maxAbsoluteCoordinateError, rmsCoordinateResidual, pointCount: points.length };
  } catch {
    return { status: "matrix-application-failed" };
  }
}

function matrixControl(object, moving, reference, caseId) {
  const field = ownData(object, "bTransform");
  if (!field.present) return { status: "not-observed" };
  if (field.accessor) return { status: "accessor-not-read" };
  const matrix = field.value;
  const numericArray = Array.isArray(matrix) || (ArrayBuffer.isView(matrix) && !(matrix instanceof DataView));
  if (!numericArray || matrix.length !== 16) return { status: "not-a-16-number-matrix" };
  for (let i = 0; i < 16; i += 1) {
    if (typeof matrix[i] !== "number" || !Number.isFinite(matrix[i])) return { status: "matrix-has-nonfinite-or-nonnumeric-value" };
  }
  if (!Vec3 || typeof Vec3.transformMat4 !== "function") return { status: "Vec3-transformMat4-not-observed" };
  const movingToReference = coordinateResidual(moving, reference, matrix);
  const referenceToMoving = coordinateResidual(reference, moving, matrix);
  const isSelfCase = caseId === "1crn-ca-self";
  const orientationResolved = isSelfCase
    ? movingToReference.status === "matches-known-coordinate-control" && referenceToMoving.status === "matches-known-coordinate-control"
    : movingToReference.status === "matches-known-coordinate-control" && referenceToMoving.status !== "matches-known-coordinate-control";
  return { status: orientationResolved ? "matches-known-coordinate-control" : "differs-from-known-coordinate-control",
    candidateField: "bTransform", movingToReference, referenceToMoving,
    application: "pinned upstream Vec3.transformMat4; storage convention not inferred",
    direction: isSelfCase ? "self control does not discriminate direction" : "empirically resolved only by paired known-transform controls" };
}
function checksFor(raw, request) {
  const count = request.reference.length;
  return {
    tmScoreA: scalarCheck(raw, "tmScoreA", 1, SCORE_TOLERANCE),
    tmScoreB: scalarCheck(raw, "tmScoreB", 1, SCORE_TOLERANCE),
    rmsd: scalarCheck(raw, "rmsd", 0, SCORE_TOLERANCE),
    alignedLength: scalarCheck(raw, "alignedLength", count, 0),
    alignmentA: alignmentCheck(raw, "alignmentA", count),
    alignmentB: alignmentCheck(raw, "alignmentB", count),
    bTransformControl: matrixControl(raw, request.moving, request.reference, request.requestId),
  };
}

self.onmessage = async event => {
  const payload = event && event.data && typeof event.data === "object" ? event.data : Object.create(null);
  const requestId = typeof payload.requestId === "string" && CASE_IDS.has(payload.requestId) ? payload.requestId : "invalid-request";
  try {
    requireProbe(requestId !== "invalid-request", "request_id_rejected");
    requireProbe(finitePoints(payload.reference) && finitePoints(payload.moving), "coordinate_input_rejected");
    const a = makePositions(payload.reference);
    const b = makePositions(payload.moving);
    const raw = await TMAlign.compute({ a, b });
    const projection = project(raw);
    const checks = checksFor(raw, payload);
    const allExpectedFieldsObserved = [checks.tmScoreA, checks.tmScoreB, checks.rmsd, checks.alignedLength,
      checks.alignmentA, checks.alignmentB, checks.bTransformControl].every(item => item.status.startsWith("matches-"));
    self.postMessage({ requestId, state: allExpectedFieldsObserved ? "observed-controls-match-but-unqualified" : "observed-api-shape-incomplete-or-control-mismatch",
      projection, checks, lowLevelReturnSchemaDocumented: false, solverQualified: false, routeAdmitted: false });
  } catch {
    self.postMessage({ requestId, state: "probe-case-failed", failureCode: "owned_worker_or_api_boundary_failure",
      rawExceptionIncluded: false, sourceOrStackIncluded: false, solverQualified: false, routeAdmitted: false });
  }
};