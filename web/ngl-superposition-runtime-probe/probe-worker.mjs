import { Superposition } from "./vendor/ngl.esm.js";

const CASE_IDS = new Set(["1crn-ca-self", "1crn-ca-rigid-z90-translation"]);
const POINTS = 46;
const MAX_NODES = 512;
const MAX_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u;
const CONTROL_TOLERANCE_INPUT_UNITS = 0.001;

function safeName(value) {
  return typeof value === "string" && MAX_NAME.test(value) ? value : "unclassified";
}
function flatten(points) {
  if (!Array.isArray(points) || points.length !== POINTS) throw new Error("point-count");
  const values = [];
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 3) throw new Error("point-shape");
    for (const value of point) {
      if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 200) throw new Error("point-value");
      values.push(value);
    }
  }
  return new Float32Array(values);
}
function changed(a, b) {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return true;
  return false;
}
function finiteNumbers(value, state, seen, depth) {
  if (state.nodes >= MAX_NODES || depth > 5) return;
  state.nodes += 1;
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      state.finite += 1;
      state.min = Math.min(state.min, value);
      state.max = Math.max(state.max, value);
      if (state.values.length < 16) state.values.push(value);
    } else state.nonFinite += 1;
    return;
  }
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  let items;
  if (ArrayBuffer.isView(value)) {
    const count = Math.min(value.length, MAX_NODES);
    for (let index = 0; index < count; index += 1) finiteNumbers(value[index], state, seen, depth + 1);
    if (value.length > count) state.nodes = MAX_NODES;
    return;
  }
  if (Array.isArray(value)) items = value.slice(0, MAX_NODES);
  else {
    for (const key of ["elements", "data", "values", "m", "mat", "rows", "columns"]) {
      try {
        const child = value[key];
        if (typeof child !== "function" && child !== undefined) finiteNumbers(child, state, seen, depth + 1);
      } catch { state.readError = true; }
      if (state.nodes >= MAX_NODES) break;
    }
    return;
  }
  for (const item of items) finiteNumbers(item, state, seen, depth + 1);
}
function shapeOf(value, depth = 0) {
  if (depth > 4) return [];
  if (ArrayBuffer.isView(value)) return [Math.min(value.length, MAX_NODES)];
  if (!Array.isArray(value)) {
    for (const key of ["elements", "data", "values", "m", "mat", "rows", "columns"]) {
      try { if (Array.isArray(value?.[key]) || ArrayBuffer.isView(value?.[key])) return shapeOf(value[key], depth + 1); } catch { /* unclassified shape */ }
    }
    return [];
  }
  const result = [Math.min(value.length, MAX_NODES)];
  if (value.length && (Array.isArray(value[0]) || ArrayBuffer.isView(value[0]))) {
    const child = shapeOf(value[0], depth + 1);
    const inspected = value.slice(0, MAX_NODES);
    if (inspected.every(item => (Array.isArray(item) || ArrayBuffer.isView(item)) && shapeOf(item, depth + 1).join(",") === child.join(","))) result.push(...child);
  }
  return result;
}
function numericFact(value, includeValues) {
  const state = { nodes: 0, finite: 0, nonFinite: 0, min: Infinity, max: -Infinity, values: [], readError: false };
  finiteNumbers(value, state, new WeakSet(), 0);
  const fact = { type: value === null ? "null" : ArrayBuffer.isView(value) ? safeName(value.constructor?.name) : Array.isArray(value) ? "array" : typeof value,
    shape: shapeOf(value), finiteValueCount: state.finite, nonFiniteValueCount: state.nonFinite,
    minimum: state.finite ? state.min : null, maximum: state.finite ? state.max : null,
    scanTruncated: state.nodes >= MAX_NODES, readError: state.readError };
  if (includeValues && state.finite <= 16 && state.nonFinite === 0) fact.values = state.values;
  return fact;
}
function documentedSurfaceNames(instance) {
  let transformPresent = false;
  try { transformPresent = typeof instance.transform === "function"; } catch { /* safe absence */ }
  const propertyNames = [];
  for (const key of ["R", "W", "coords1t", "coords2t"]) {
    try { if (instance[key] !== undefined) propertyNames.push(key); } catch { /* recorded by propertyFacts */ }
  }
  return { propertyNames, methodNames: transformPresent ? ["transform"] : [] };
}
function residualSummary(actual, expected) {
  if (!actual || actual.length !== expected.length) return { comparable: false, pointCount: POINTS, reason: "result-length-unavailable" };
  let sum2 = 0;
  let maxAbs = 0;
  let finite = 0;
  for (let i = 0; i < actual.length; i += 1) {
    const x = actual[i];
    if (typeof x !== "number" || !Number.isFinite(x)) continue;
    finite += 1;
    const error = Math.abs(x - expected[i]);
    maxAbs = Math.max(maxAbs, error);
    sum2 += error * error;
  }
  if (finite !== actual.length) return { comparable: false, finiteValueCount: finite, totalValueCount: actual.length };
  const rmse = Math.sqrt(sum2 / actual.length);
  return { comparable: true, pointCount: POINTS, maxAbsoluteErrorInputUnits: maxAbs,
    rmsePerCoordinateInputUnits: rmse, toleranceInputUnits: CONTROL_TOLERANCE_INPUT_UNITS, withinTolerance: maxAbs <= CONTROL_TOLERANCE_INPUT_UNITS };
}
function captureProperties(fit) {
  const properties = {};
  for (const name of ["R", "W", "coords1t", "coords2t"]) {
    try {
      const value = fit[name];
      properties[name] = value === undefined ? { present: false } : { present: true, ...numericFact(value, name === "R" || name === "W") };
    } catch { properties[name] = { present: true, readError: true }; }
  }
  const surface = documentedSurfaceNames(fit);
  return { instancePropertyNames: surface.propertyNames, prototypeMethodNames: surface.methodNames, properties };
}
function runOrientation(referencePoints, movingPoints, firstName, secondName, transformName, transformInput, expectedNear, expectedFar) {
  const first = flatten(firstName === "reference" ? referencePoints : movingPoints);
  const second = flatten(secondName === "reference" ? referencePoints : movingPoints);
  const firstBefore = first.slice();
  const secondBefore = second.slice();
  const fit = new Superposition(first, second);
  const properties = captureProperties(fit);
  const constructorMutation = { firstInputChanged: changed(first, firstBefore), secondInputChanged: changed(second, secondBefore) };
  const target = flatten(transformInput === "reference" ? referencePoints : movingPoints);
  const targetBefore = target.slice();
  let returnValue;
  try { returnValue = fit.transform(target); } catch { throw new Error("upstream-transform-error"); }
  const near = flatten(expectedNear);
  const far = flatten(expectedFar);
  const returnFact = returnValue === undefined ? { type: "undefined" }
    : returnValue === null ? { type: "null" }
    : ArrayBuffer.isView(returnValue) ? { type: safeName(returnValue.constructor?.name), shape: [returnValue.length] }
    : { type: typeof returnValue };
  return { constructorOrder: firstName + "-then-" + secondName, transformedInput: transformName,
    constructorMutation, constructorInputsChangedAfterTransform: { first: changed(first, firstBefore), second: changed(second, secondBefore) },
    transformInputChanged: changed(target, targetBefore), transformReturn: returnFact,
    residualToExpectedAlignedControl: residualSummary(target, near), residualToOriginalInputControl: residualSummary(target, far),
    propertiesBeforeTransform: properties, propertiesAfterTransform: captureProperties(fit).properties };
}
function processCase(message) {
  const id = message?.caseId;
  if (!CASE_IDS.has(id)) return { status: "unknown-case-id" };
  const reference = message.reference;
  const moving = message.moving;
  if (!Array.isArray(reference) || !Array.isArray(moving) || reference.length !== POINTS || moving.length !== POINTS) return { status: "input-shape-unavailable" };
  const orientations = [];
  try {
    orientations.push(runOrientation(reference, moving, "reference", "moving", "moving", "moving", reference, moving));
    orientations.push(runOrientation(reference, moving, "moving", "reference", "reference", "reference", moving, reference));
  } catch {
    return { status: "upstream-api-call-failed", orientationCount: orientations.length, observations: orientations,
      rawErrorIncluded: false, solverQualified: false, routeAdmitted: false };
  }
  const matched = orientations.some(item => item.residualToExpectedAlignedControl.comparable
    && item.residualToExpectedAlignedControl.withinTolerance);
  return { status: matched ? "upstream-api-called-control-match-observed-but-unqualified" : "upstream-api-called-control-mismatch-or-no-mutation",
    orientationCount: orientations.length, observations: orientations,
    solverQualified: false, routeAdmitted: false };
}
self.onmessage = event => {
  const id = event.data?.caseId;
  try { self.postMessage({ caseId: id, result: processCase(event.data) }); }
  catch { self.postMessage({ caseId: id, result: { status: "worker-boundary-failed", rawErrorIncluded: false,
      solverQualified: false, routeAdmitted: false } }); }
};
