import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAGE = path.join(ROOT, ".runtime", "ngl-superposition-runtime-probe");
const REPORT_PATH = path.join(STAGE, "report.json");
const FIXTURE_PATH = path.join(ROOT, "tests", "fixtures", "molstar-tmalign-runtime-fixtures.json");
const PACKAGE_URL = "https://registry.npmjs.org/ngl/-/ngl-2.5.0.tgz";
const PACKAGE_SRI = "sha512-7pvmhCxBTBb9dxMVrqDMR4Lb2ijrXFckokM0z16vZ0pO36x+j5wV8fGJJQSAK4hpQEzpawk+BHu0bJAFSkXOCA==";
const PACKAGE_SHA256 = "8e33d924686449a1b8619d43346d813cac8b4dd33267dc3178d198f91179610c";
const ENTRY_BYTES = 813395;
const ENTRY_SHA256 = "104a8bec1747789aff1fc82aa06df6a9d262d1951700f6cb3c9929a40f3ef0c6";
const LICENSE_BYTES = 1083;
const LICENSE_SHA256 = "72883774990bc4687d410aafac767cacea8a3eb78fe2c0c7f67d937f77db7add";
const FIXTURE_BYTES = 22683;
const FIXTURE_SHA256 = "b76d1b73f45ad2f8c2ea7d0d949657fba98a0048ebd874f3cff94dfb485f635c";
const LOCK_BYTES = 65322;
const LOCK_SHA256 = "ed9d520ec934ea12bd618313ef6609f727e1e19aeed5ff0ea9620109851af121";
const PLAYWRIGHT_VERSION = "1.65.1";
const PLAYWRIGHT_SRI = "sha512-vJ1FuoOrNwOKHUIVEvSt3jT1L+wjjDpwhwIstKtfvTh8XIG4FG4bIFuvNdMxi81LGfAhUgUZleVFaOLY4RIUUw==";
const PLAYWRIGHT_CORE_SRI = "sha512-hqPpz7blSMPxWVdoeE1yiBSzXsKiVOd2k+kjCvmUywD2GPO2Dd9HfcWnq9NN0GHbNZDFgZ9JfBFr+X5/BLo0qw==";
const WORKFLOW_PATH = ".github/workflows/ngl-superposition-runtime-probe.yml";
const PAGE_PREFIX = "/ngl-superposition-runtime-probe";
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_REPORT_BYTES = 256 * 1024;
const PAGE_TIMEOUT_MS = 75_000;
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
let server;
let browser;
let context;
let page;
let stageReport;
let hostedGatePassed = false;
const serverStats = { localRequestCount: 0, rejectedLocalRequestCount: 0, externalRequestCount: 0 };
const report = { schema: "crystaldeveloper.ngl-superposition-runtime-browser-probe.v1", state: "starting",
  sourceCommit: null, package: { name: "ngl", version: "2.5.0", tarballURL: PACKAGE_URL, expectedSRI: PACKAGE_SRI,
    archiveSha256: PACKAGE_SHA256, entryBytes: ENTRY_BYTES, entrySha256: ENTRY_SHA256 },
  fixture: null, license: null, staticEvidence: null, browser: null,
  csp: { policy: CSP, scriptUnsafeEval: false, scriptUnsafeInline: false, violationCount: 0, violations: [] },
  route: { localRequestCount: 0, rejectedLocalRequestCount: 0, externalRequestCount: 0 },
  controlToleranceInputUnits: 0.001, lowLevelReturnSchemaDocumented: false,
  runtimeObserved: false, runtimeQualified: false,
  scientificQualified: false, solverQualified: false, routeAdmitted: false,
  rawCoordinatesIncluded: false, rawPackageCodeIncluded: false, failureCode: null };

function gate() {
  const env = process.env;
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(env.RUNNER_OS, "Linux");
  assert.equal(env.GITHUB_REPOSITORY, "wowo515151/crystal-developer");
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, "true");
  assert.equal(env.CONFIRM_NGL_RUNTIME_PROBE, "true");
  assert.equal(env.BROWSER_CHANNEL, "chrome");
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
  assert.match(env.GITHUB_SHA || "", /^[a-f0-9]{40}$/u);
  assert.equal(env.GITHUB_WORKFLOW_REF, "wowo515151/crystal-developer/" + WORKFLOW_PATH + "@refs/heads/main");
  const lockBytes = readFixed(path.join(ROOT, "package-lock.json"), 8 * 1024 * 1024);
  assert.equal(lockBytes.length, LOCK_BYTES);
  assert.equal(sha256(lockBytes), LOCK_SHA256);
  const lock = JSON.parse(lockBytes.toString("utf8"));
  assert.equal(lock.packages?.["node_modules/ngl"], undefined);
  assert.equal(lock.packages?.["node_modules/playwright"]?.version, PLAYWRIGHT_VERSION);
  assert.equal(lock.packages?.["node_modules/playwright"]?.integrity, PLAYWRIGHT_SRI);
  assert.equal(lock.packages?.["node_modules/playwright-core"]?.version, PLAYWRIGHT_VERSION);
  assert.equal(lock.packages?.["node_modules/playwright-core"]?.integrity, PLAYWRIGHT_CORE_SRI);
  assert.equal(process.versions.node, "24.22.3");
  report.sourceCommit = env.GITHUB_SHA;
}
function readFixed(file, cap) {
  const info = lstatSync(file);
  assert.ok(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size > 0 && info.size <= cap);
  const bytes = readFileSync(file);
  assert.equal(bytes.length, info.size);
  return bytes;
}
function validateStage() {
  const fixtureBytes = readFixed(FIXTURE_PATH, 64 * 1024);
  assert.equal(fixtureBytes.length, FIXTURE_BYTES);
  assert.equal(sha256(fixtureBytes), FIXTURE_SHA256);
  const fixture = JSON.parse(fixtureBytes.toString("utf8"));
  assert.equal(fixture.schema, "molstar-tmalign-runtime-probe-fixtures/v1");
  assert.equal(fixture.state, "candidate-inputs-only-not-runtime-validated");
  assert.equal(fixture.cases.length, 2);
  stageReport = JSON.parse(readFixed(REPORT_PATH, MAX_REPORT_BYTES).toString("utf8"));
  assert.equal(stageReport.schema, "crystaldeveloper.ngl-superposition-runtime-probe.v1");
  assert.equal(stageReport.state, "exact-ngl-entry-and-license-staged-browser-probe-pending");
  assert.equal(stageReport.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(stageReport.package.name, "ngl");
  assert.equal(stageReport.package.version, "2.5.0");
  assert.equal(stageReport.package.archiveBytes, 4941587);
  assert.equal(stageReport.package.archiveSha256, PACKAGE_SHA256);
  assert.equal(stageReport.package.sriVerifiedBeforeDecompression, true);
  assert.equal(stageReport.package.rawArchivePersisted, false);
  assert.equal(stageReport.package.packageInstalled, false);
  assert.equal(stageReport.entry.path, "dist/ngl.esm.js");
  assert.equal(stageReport.entry.bytes, ENTRY_BYTES);
  assert.equal(stageReport.entry.sha256, ENTRY_SHA256);
  assert.equal(stageReport.license.bytes, LICENSE_BYTES);
  assert.equal(stageReport.license.sha256, LICENSE_SHA256);
  assert.equal(stageReport.license.packageAndBundleLicenseApplicability, "unresolved");
  assert.equal(stageReport.fixture.sha256, FIXTURE_SHA256);
  assert.equal(stageReport.fixture.coordinatesIncluded, false);
  assert.equal(stageReport.staticEvidence.unresolvedStaticEdgesObserved, 1);
  assert.equal(stageReport.staticEvidence.dependencyClosureComplete, false);
  assert.equal(stageReport.packageCodeExecuted, false);
  assert.equal(stageReport.solverQualified, false);
  assert.equal(stageReport.routeAdmitted, false);
  const entry = readFixed(path.join(STAGE, "vendor", "ngl.esm.js"), MAX_FILE_BYTES);
  const license = readFixed(path.join(STAGE, "vendor", "LICENSE"), 16 * 1024);
  assert.equal(entry.length, ENTRY_BYTES); assert.equal(sha256(entry), ENTRY_SHA256);
  assert.equal(license.length, LICENSE_BYTES); assert.equal(sha256(license), LICENSE_SHA256);
  return fixtureBytes;
}
function noCoordinatePayload(value) {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (["coordinatesAngstrom", "reference", "moving"].includes(key)) throw new Error("coordinate-payload-boundary");
    noCoordinatePayload(child);
  }
}
function writeReport(value) {
  const encoded = Buffer.from(JSON.stringify(value), "utf8");
  assert.ok(encoded.length <= MAX_REPORT_BYTES);
  noCoordinatePayload(value);
  const temp = REPORT_PATH + ".browser.tmp";
  writeFileSync(temp, encoded, { flag: "wx" });
  renameSync(temp, REPORT_PATH);
}
function assetMap(fixtureBytes) {
  const web = path.join(ROOT, "web", "ngl-superposition-runtime-probe");
  const paths = new Map([
    [PAGE_PREFIX + "/", [readFixed(path.join(web, "index.html"), 16 * 1024), "text/html; charset=utf-8"]],
    [PAGE_PREFIX + "/index.html", [readFixed(path.join(web, "index.html"), 16 * 1024), "text/html; charset=utf-8"]],
    [PAGE_PREFIX + "/probe.css", [readFixed(path.join(web, "probe.css"), 16 * 1024), "text/css; charset=utf-8"]],
    [PAGE_PREFIX + "/probe-driver.mjs", [readFixed(path.join(web, "probe-driver.mjs"), 128 * 1024), "text/javascript; charset=utf-8"]],
    [PAGE_PREFIX + "/probe-worker.mjs", [readFixed(path.join(web, "probe-worker.mjs"), 64 * 1024), "text/javascript; charset=utf-8"]],
    [PAGE_PREFIX + "/vendor/ngl.esm.js", [readFixed(path.join(STAGE, "vendor", "ngl.esm.js"), MAX_FILE_BYTES), "text/javascript; charset=utf-8"]],
    ["/tests/fixtures/molstar-tmalign-runtime-fixtures.json", [fixtureBytes, "application/json; charset=utf-8"]],
  ]);
  return paths;
}
function startServer(assets) {
  server = createServer((request, response) => {
    serverStats.localRequestCount += 1;
    let url;
    try { url = new URL(request.url || "/", "http://127.0.0.1"); } catch { response.writeHead(400).end(); return; }
    if (request.method !== "GET") { serverStats.rejectedLocalRequestCount += 1; response.writeHead(405).end(); return; }
    if (url.pathname === "/favicon.ico") { response.writeHead(204, { "Cache-Control": "no-store" }).end(); return; }
    const record = assets.get(url.pathname);
    if (!record) { serverStats.rejectedLocalRequestCount += 1; response.writeHead(404, { "Cache-Control": "no-store" }).end(); return; }
    response.writeHead(200, { "Content-Type": record[1], "Content-Security-Policy": CSP,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin" });
    response.end(record[0]);
  });
  return new Promise((resolve, reject) => {
    server.once("error", () => reject(new Error("loopback-server-error")));
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}
function updateFailure(code) {
  const value = { ...(stageReport || {}), schema: "crystaldeveloper.ngl-superposition-runtime-browser-probe.v1",
    state: "browser-probe-failed", failureCode: code, sourceCommit: process.env.GITHUB_SHA || null,
    package: { name: "ngl", version: "2.5.0", tarballURL: PACKAGE_URL, expectedSRI: PACKAGE_SRI },
    runtimeObserved: false, runtimeQualified: false,
    scientificQualified: false, solverQualified: false, routeAdmitted: false,
    rawCoordinatesIncluded: false, rawPackageCodeIncluded: false,
    packageExecutionAttempted: browser !== undefined, packageModuleResponseObserved: false,
    packageCodeExecutionState: browser !== undefined ? "unknown-after-browser-failure" : "not-attempted" };
  try { writeReport(value); } catch { /* artifact upload reports missing/unwritable output */ }
}
async function main() {
  try {
    gate();
  hostedGatePassed = true;
  const fixtureBytes = validateStage();
  const assets = assetMap(fixtureBytes);
  const port = await startServer(assets);
  const origin = "http://127.0.0.1:" + port;
  const { chromium } = await import("playwright");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, javaScriptEnabled: true });
  await context.route("**/*", async route => {
    let url;
    try { url = new URL(route.request().url()); } catch { serverStats.externalRequestCount += 1; await route.abort(); return; }
    if (url.origin !== origin) { serverStats.externalRequestCount += 1; await route.abort(); return; }
    if (!assets.has(url.pathname) && url.pathname !== "/favicon.ico") { await route.continue(); return; }
    await route.continue();
  });
  page = await context.newPage();
  page.on("pageerror", () => { /* counted only; no raw error data is retained */ });
  await page.goto(origin + PAGE_PREFIX + "/", { waitUntil: "load", timeout: PAGE_TIMEOUT_MS });
  await page.waitForFunction(() => document.querySelector("#status")?.dataset.done === "true", null, { timeout: PAGE_TIMEOUT_MS });
  await page.waitForTimeout(100);
  const raw = await page.locator("#report").textContent();
  assert.ok(typeof raw === "string" && Buffer.byteLength(raw, "utf8") <= MAX_REPORT_BYTES);
  const result = JSON.parse(raw);
  assert.equal(result.schema, "crystaldeveloper.ngl-superposition-runtime-browser-probe.v1");
  assert.equal(result.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(result.package.name, "ngl"); assert.equal(result.package.version, "2.5.0");
  assert.equal(result.solverQualified, false); assert.equal(result.routeAdmitted, false);
  result.package.tarballURL = PACKAGE_URL; result.package.expectedSRI = PACKAGE_SRI;
  result.package.archiveSha256 = PACKAGE_SHA256; result.package.entrySha256 = ENTRY_SHA256;
  result.package.entryBytes = ENTRY_BYTES;
  result.license = stageReport.license;
  result.staticEvidence = stageReport.staticEvidence;
  result.browser = { name: "Chrome", version: /^[0-9.]{1,32}$/u.test(browser.version()) ? browser.version() : "unclassified" };
  result.route = { ...serverStats };
  result.runtimeQualified = false;
  result.scientificQualified = false; result.solverQualified = false; result.routeAdmitted = false;
  writeReport(result);
  } catch {
    if (hostedGatePassed) updateFailure("owned_browser_probe_failure");
    process.exitCode = 1;
  } finally {
    try { await page?.close(); } catch {}
    try { await context?.close(); } catch {}
    try { await browser?.close(); } catch {}
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  }
}
main().catch(() => { if (hostedGatePassed) updateFailure("owned_browser_probe_failure"); process.exitCode = 1; });
