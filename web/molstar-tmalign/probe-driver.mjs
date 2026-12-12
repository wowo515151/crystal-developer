const CASE_IDS = ["1crn-ca-self", "1crn-ca-rigid-z90-translation"];
const MAX_INPUT_BYTES = 64 * 1024;
const EXPECTED_FIXTURE_BYTES = 24056;
const EXPECTED_FIXTURE_SHA256 = "0a80e86647c2cfe927d7904713d9cd769e9f3bebde3f1cba20b3b46e801da9bf";
const MAX_OUTPUT_BYTES = 96 * 1024;
const CASE_TIMEOUT_MS = 15000;
const report = {
  schema: "crystaldeveloper.molstar-tmalign-browser-probe.v1",
  state: "running",
  package: { name: "molstar", version: "5.13.0" },
  cases: [],
  browser: null,
  csp: { scriptUnsafeEval: false, scriptUnsafeInline: false, violationCount: 0, violations: [] },
  route: { externalRequestCount: 0, rejectedLocalRequestCount: 0, extensionlessModuleResolutions: [] },
  lowLevelReturnSchemaDocumented: false,
  solverQualified: false,
  routeAdmitted: false,
  failureCode: null,
};

function fixedToken(value, allowed, fallback = "unclassified") {
  return allowed.includes(value) ? value : fallback;
}

function addCspViolation(event) {
  report.csp.violationCount += 1;
  if (report.csp.violations.length >= 16) return;
  const directive = typeof event.violatedDirective === "string" && /^[a-z-]{1,48}$/.test(event.violatedDirective)
    ? event.violatedDirective : "unclassified";
  const blocked = typeof event.blockedURI === "string"
    ? (event.blockedURI === "inline" ? "inline" : event.blockedURI === "eval" ? "eval" : event.blockedURI.startsWith(location.origin) ? "same-origin" : "external-or-other")
    : "unclassified";
  report.csp.violations.push({ directive, blocked });
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

function validateFixture(fixture) {
  if (!fixture || fixture.schema !== "molstar-tmalign-runtime-probe-fixtures/v1"
      || fixture.state !== "candidate-inputs-only-not-runtime-validated"
      || !Array.isArray(fixture.cases) || fixture.cases.length !== CASE_IDS.length) throw new Error("fixture-contract");
  for (let index = 0; index < CASE_IDS.length; index += 1) {
    const testCase = fixture.cases[index];
    if (testCase.id !== CASE_IDS[index]) throw new Error("fixture-case-id");
    for (const side of ["reference", "moving"]) {
      const points = testCase[side]?.coordinatesAngstrom;
      if (!Array.isArray(points) || points.length !== 46 || points.some(point => !Array.isArray(point) || point.length !== 3
          || point.some(value => typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 200))) throw new Error("fixture-coordinates");
    }
    const expected = testCase.expected;
    if (!expected || expected.lengthA !== 46 || expected.lengthB !== 46 || expected.idealTmScoreA !== 1
        || expected.idealTmScoreB !== 1 || expected.idealAlignedRmsdAngstrom !== 0
        || !Array.isArray(expected.knownIdentityPairsZeroBased) || expected.knownIdentityPairsZeroBased.length !== 46
        || expected.knownIdentityPairsZeroBased.some((pair, i) => !Array.isArray(pair) || pair[0] !== i || pair[1] !== i)
        || typeof expected.interpretation !== "string" || !expected.interpretation.toLowerCase().includes("unverified")) throw new Error("fixture-oracle");
  }
  return fixture;
}

function runWorkerCase(testCase) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/tmalign-worker.mjs", { type: "module" });
    let settled = false;
    const timer = setTimeout(() => finish(new Error("worker-timeout")), CASE_TIMEOUT_MS);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(error);
      else resolve(value);
    }
    worker.onmessage = event => {
      if (!event.data || event.data.requestId !== testCase.id) return finish(new Error("worker-response-id"));
      finish(null, event.data);
    };
    worker.onerror = () => finish(new Error("worker-error"));
    worker.onmessageerror = () => finish(new Error("worker-message-error"));
    worker.postMessage({ requestId: testCase.id,
      reference: testCase.reference.coordinatesAngstrom,
      moving: testCase.moving.coordinatesAngstrom });
  });
}

async function main() {
  addEventListener("securitypolicyviolation", addCspViolation);
  const response = await fetch("/fixture.json", { cache: "no-store", credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error("fixture-http");
  const raw = await response.arrayBuffer();
  if (raw.byteLength > MAX_INPUT_BYTES || raw.byteLength !== EXPECTED_FIXTURE_BYTES) throw new Error("fixture-size");
  if (await sha256Hex(raw) !== EXPECTED_FIXTURE_SHA256) throw new Error("fixture-pin");
  const fixture = validateFixture(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
  for (const testCase of fixture.cases) {
    try {
      const observed = await runWorkerCase(testCase);
      const state = fixedToken(observed.state, ["observed-controls-match-but-unqualified", "observed-api-shape-incomplete-or-control-mismatch", "probe-case-failed"]);
      report.cases.push({ id: testCase.id, referencePointCount: 46, movingPointCount: 46,
        state, projection: observed.projection ?? null, checks: observed.checks ?? null,
        failureCode: fixedToken(observed.failureCode, ["owned_worker_or_api_boundary_failure"], null),
        lowLevelReturnSchemaDocumented: false, solverQualified: false, routeAdmitted: false,
        oracleScope: "analytical-input-control-only-unverified" });
    } catch {
      report.cases.push({ id: testCase.id, referencePointCount: 46, movingPointCount: 46,
        state: "probe-case-failed", failureCode: "worker_timeout_or_boundary_error",
        rawErrorIncluded: false, lowLevelReturnSchemaDocumented: false, solverQualified: false, routeAdmitted: false,
        oracleScope: "analytical-input-control-only-unverified" });
    }
  }
  const allControlsMatch = report.cases.length === 2 && report.cases.every(item => item.state === "observed-controls-match-but-unqualified");
  if (report.csp.violationCount || report.route.externalRequestCount || report.route.rejectedLocalRequestCount) {
    report.state = "probe-failed-security-boundary";
    report.failureCode = "csp_or_network_boundary_observed";
  } else if (allControlsMatch) {
    report.state = "controls-passed-but-unqualified";
  } else {
    report.state = "observed-api-shape-unqualified-or-control-failed";
    report.failureCode = "low_level_api_shape_or_control_unqualified";
  }
  report.solverQualified = false;
  report.routeAdmitted = false;
  const encoded = JSON.stringify(report);
  if (new TextEncoder().encode(encoded).length > MAX_OUTPUT_BYTES) throw new Error("report-size");
  const node = document.querySelector("#report");
  const status = document.querySelector("#status");
  if (!node || !status) throw new Error("report-dom-missing");
  node.textContent = encoded;
  status.textContent = report.state;
  status.dataset.done = "true";
}

main().catch(() => {
  report.state = "probe-failed-before-results";
  report.failureCode = "owned_browser_driver_boundary_error";
  report.solverQualified = false;
  report.routeAdmitted = false;
  const node = document.querySelector("#report");
  const status = document.querySelector("#status");
  if (node && status) {
    node.textContent = JSON.stringify(report);
    status.textContent = report.state;
    status.dataset.done = "true";
  }
});