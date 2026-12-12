const FIXTURE_PATH = "/tests/fixtures/molstar-tmalign-runtime-fixtures.json";
const WORKER_PATH = "/ngl-superposition-runtime-probe/probe-worker.mjs";
const CASE_IDS = ["1crn-ca-self", "1crn-ca-rigid-z90-translation"];
const FIXTURE_BYTES = 22683;
const FIXTURE_SHA256 = "b76d1b73f45ad2f8c2ea7d0d949657fba98a0048ebd874f3cff94dfb485f635c";
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_REPORT_BYTES = 128 * 1024;
const CASE_TIMEOUT_MS = 20000;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const report = { schema: "crystaldeveloper.ngl-superposition-runtime-browser-probe.v1", state: "starting",
  sourceCommit: null, package: { name: "ngl", version: "2.5.0" }, cases: [], fixture: null, license: null,
  browser: null, csp: { policy: CSP, scriptUnsafeEval: false, scriptUnsafeInline: false, violationCount: 0, violations: [] },
  route: { externalRequestCount: 0, rejectedLocalRequestCount: 0, localRequestCount: 0 },
  controlToleranceInputUnits: 0.001, inputUnitBasis: "PDB-derived Angstrom numeric inputs; NGL low-level unit semantics undocumented; residuals use input coordinate units",
  runtimeObserved: false, packageExecutionAttempted: false, packageModuleResponseObserved: false,
  packageCodeExecutionState: "not-attempted", scientificQualified: false, solverQualified: false, routeAdmitted: false,
  rawCoordinatesIncluded: false, rawPackageCodeIncluded: false, failureCode: null };
const validStatus = new Set(["upstream-api-called-control-match-observed-but-unqualified", "upstream-api-called-control-mismatch-or-no-mutation",
  "upstream-api-call-failed", "input-shape-unavailable", "unknown-case-id", "worker-boundary-failed",
  "worker-timeout", "worker-load-or-runtime-error", "worker-response-id-mismatch", "worker-message-error"]);
function fixedToken(value, allowed, fallback) { return allowed.has(value) ? value : fallback; }
function safeNumber(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }
function cleanFact(value) {
  if (!value || typeof value !== "object") return null;
  const allowedType = typeof value.type === "string" && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u.test(value.type) ? value.type : "unclassified";
  const shape = Array.isArray(value.shape) && value.shape.length <= 5 && value.shape.every(n => Number.isInteger(n) && n >= 0 && n <= 512) ? value.shape : [];
  const out = { type: allowedType, shape, finiteValueCount: Number.isInteger(value.finiteValueCount) && value.finiteValueCount >= 0 ? value.finiteValueCount : 0,
    nonFiniteValueCount: Number.isInteger(value.nonFiniteValueCount) && value.nonFiniteValueCount >= 0 ? value.nonFiniteValueCount : 0,
    minimum: safeNumber(value.minimum), maximum: safeNumber(value.maximum), scanTruncated: value.scanTruncated === true,
    readError: value.readError === true };
  if (Array.isArray(value.values) && value.values.length <= 16 && value.values.every(x => typeof x === "number" && Number.isFinite(x))) out.values = value.values;
  return out;
}
function cleanResidual(value) {
  if (!value || typeof value !== "object") return { comparable: false };
  return { comparable: value.comparable === true, pointCount: value.pointCount === 46 ? 46 : null,
    maxAbsoluteErrorInputUnits: safeNumber(value.maxAbsoluteErrorInputUnits), rmsePerCoordinateInputUnits: safeNumber(value.rmsePerCoordinateInputUnits),
    toleranceInputUnits: safeNumber(value.toleranceInputUnits), withinTolerance: value.withinTolerance === true,
    finiteValueCount: Number.isInteger(value.finiteValueCount) ? value.finiteValueCount : null,
    totalValueCount: Number.isInteger(value.totalValueCount) ? value.totalValueCount : null,
    reason: value.reason === "result-length-unavailable" ? value.reason : null };
}
function cleanObservation(item) {
  const names = value => Array.isArray(value) ? value.filter(x => typeof x === "string" && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u.test(x)).slice(0, 32) : [];
  const cleanProperties = source => {
    const properties = {};
    if (source && typeof source === "object") {
      for (const key of ["R", "W", "coords1t", "coords2t"]) {
        const value = source[key];
        if (value && typeof value === "object") properties[key] = value.present === false ? { present: false }
          : { present: value.present === true, ...(value.present === true ? cleanFact(value) : {}), readError: value.readError === true };
      }
    }
    return properties;
  }
  const order = typeof item?.constructorOrder === "string" && /^(reference|moving)-then-(reference|moving)$/u.test(item.constructorOrder) ? item.constructorOrder : "unclassified";
  const transformedInput = item?.transformedInput === "reference" || item?.transformedInput === "moving" ? item.transformedInput : "unclassified";
  const returnType = typeof item?.transformReturn?.type === "string" && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u.test(item.transformReturn.type) ? item.transformReturn.type : "unclassified";
  return { constructorOrder: order, transformedInput,
    constructorMutation: { firstInputChanged: item?.constructorMutation?.firstInputChanged === true,
      secondInputChanged: item?.constructorMutation?.secondInputChanged === true },
    constructorInputsChangedAfterTransform: { first: item?.constructorInputsChangedAfterTransform?.first === true,
      second: item?.constructorInputsChangedAfterTransform?.second === true },
    transformInputChanged: item?.transformInputChanged === true, transformReturn: { type: returnType },
    residualToExpectedAlignedControl: cleanResidual(item?.residualToExpectedAlignedControl),
    residualToOriginalInputControl: cleanResidual(item?.residualToOriginalInputControl),
    instancePropertyNames: names(item?.instancePropertyNames), prototypeMethodNames: names(item?.prototypeMethodNames),
    propertiesBeforeTransform: cleanProperties(item?.propertiesBeforeTransform),
    propertiesAfterTransform: cleanProperties(item?.propertiesAfterTransform) };
}
function cleanCase(testCase, result) {
  const status = fixedToken(result?.status, validStatus, "worker-response-unclassified");
  const observations = Array.isArray(result?.observations) ? result.observations.slice(0, 2).map(cleanObservation) : [];
  return { id: testCase.id, referencePointCount: 46, movingPointCount: 46, status,
    orientationChecks: Number.isInteger(result?.orientationCount) && result.orientationCount >= 0 && result.orientationCount <= 2 ? result.orientationCount : observations.length,
    observations, moduleResponseObserved: result?.moduleResponseObserved === true,
    rawErrorIncluded: result?.rawErrorIncluded === true, solverQualified: false, routeAdmitted: false };
}
function validateFixture(fixture) {
  if (!fixture || fixture.schema !== "molstar-tmalign-runtime-probe-fixtures/v1"
      || fixture.state !== "candidate-inputs-only-not-runtime-validated" || !Array.isArray(fixture.cases)
      || fixture.cases.length !== 2 || fixture.cases.map(item => item.id).some((id, i) => id !== CASE_IDS[i])) throw new Error("fixture-contract");
  for (const item of fixture.cases) {
    for (const side of ["reference", "moving"]) {
      const points = item[side]?.coordinatesAngstrom;
      if (!Array.isArray(points) || points.length !== 46 || points.some(point => !Array.isArray(point) || point.length !== 3
          || point.some(n => typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 200))) throw new Error("fixture-shape");
    }
  }
  return fixture;
}
function runCase(testCase) {
  return new Promise(resolve => {
    const worker = new Worker(WORKER_PATH, { type: "module", name: "ngl-superposition-control" });
    report.packageExecutionAttempted = true;
    let settled = false;
    const finish = value => { if (settled) return; settled = true; clearTimeout(timer); worker.terminate(); resolve(value); };
    const timer = setTimeout(() => finish({ status: "worker-timeout", rawErrorIncluded: false }), CASE_TIMEOUT_MS);
    worker.onmessage = event => {
      if (!event.data || event.data.caseId !== testCase.id) return finish({ status: "worker-response-id-mismatch" });
      const result = event.data.result && typeof event.data.result === "object"
        ? { ...event.data.result, moduleResponseObserved: true } : { status: "worker-response-unclassified", moduleResponseObserved: true };
      report.packageModuleResponseObserved = true;
      finish(result);
    };
    worker.onerror = () => finish({ status: "worker-load-or-runtime-error", rawErrorIncluded: false });
    worker.onmessageerror = () => finish({ status: "worker-message-error", rawErrorIncluded: false });
    worker.postMessage({ caseId: testCase.id, reference: testCase.reference.coordinatesAngstrom,
      moving: testCase.moving.coordinatesAngstrom });
  });
}
function cspViolation(event) {
  report.csp.violationCount += 1;
  if (report.csp.violations.length >= 16) return;
  const directive = typeof event.violatedDirective === "string" && /^[a-z-]{1,48}$/u.test(event.violatedDirective)
    ? event.violatedDirective : "unclassified";
  const uri = event.blockedURI;
  const blocked = uri === "inline" ? "inline" : uri === "eval" ? "eval" : uri === location.origin ? "same-origin" : "other";
  report.csp.violations.push({ directive, blocked });
}
async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
async function main() {
  addEventListener("securitypolicyviolation", cspViolation);
  const response = await fetch(FIXTURE_PATH, { cache: "no-store", credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error("fixture-http");
  const raw = await response.arrayBuffer();
  if (raw.byteLength > MAX_INPUT_BYTES || raw.byteLength !== FIXTURE_BYTES) throw new Error("fixture-size");
  if (await sha256Hex(raw) !== FIXTURE_SHA256) throw new Error("fixture-pin");
  const fixture = validateFixture(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
  report.fixture = { path: FIXTURE_PATH, bytes: raw.byteLength, sha256: FIXTURE_SHA256,
    caseIds: CASE_IDS.slice(), pointCount: 46, coordinatesIncluded: false,
    unitBasis: report.inputUnitBasis, controlToleranceInputUnits: report.controlToleranceInputUnits };
  for (const testCase of fixture.cases) report.cases.push(cleanCase(testCase, await runCase(testCase)));
  report.runtimeObserved = report.cases.every(item => item.status.startsWith("upstream-api-called-"));
  report.packageCodeExecutionState = report.packageModuleResponseObserved ? "module-response-observed"
    : report.packageExecutionAttempted ? "attempted-result-unobserved" : "not-attempted";
  if (report.csp.violationCount || report.route.externalRequestCount || report.route.rejectedLocalRequestCount) {
    report.state = "probe-failed-security-boundary"; report.failureCode = "csp_or_network_boundary_observed";
  } else if (report.cases.length === 2 && report.cases.every(item => item.status === "upstream-api-called-control-match-observed-but-unqualified")) {
    report.state = "controls-observed-but-unqualified";
  } else if (report.runtimeObserved) {
    report.state = "runtime-observed-control-mismatch-or-incomplete"; report.failureCode = "analytical_control_not_matched";
  } else {
    report.state = "runtime-not-observed-or-api-incompatible"; report.failureCode = "upstream_api_not_observed";
  }
  report.scientificQualified = false; report.solverQualified = false; report.routeAdmitted = false;
  publish();
}
function publish() {
  const encoded = JSON.stringify(report);
  if (new TextEncoder().encode(encoded).length > MAX_REPORT_BYTES) throw new Error("report-size");
  const node = document.querySelector("#report"); const status = document.querySelector("#status");
  if (!node || !status) throw new Error("report-dom");
  node.textContent = encoded; status.textContent = report.state; status.dataset.done = "true";
}
main().catch(() => { report.state = "probe-failed-before-results"; report.failureCode = "owned-browser-boundary-error"; publish(); });
