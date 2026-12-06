import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProbeIdentity } from './identity.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve('ocl-coordinate-reference-evidence');
const PROTOCOL_PATH = path.join(HERE, 'protocol.json');
const CSP = "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
const sha256 = value => createHash('sha256').update(value).digest('hex');
const noFollowRegularFile = filename => {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'expected an ordinary file');
  return readFileSync(filename);
};

function stageRootFor(identity) {
  const temp = path.resolve(process.env.RUNNER_TEMP);
  const root = path.resolve(temp, `ocl-coordinate-reference-${identity.runId}-${identity.attempt}`);
  const relative = path.relative(temp, root);
  assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  return { root, relative };
}

function verifyStage(identity, protocolBytes) {
  const { root, relative } = stageRootFor(identity);
  assert.ok(existsSync(root));
  const reportBytes = noFollowRegularFile(path.join(OUT, 'stage.json'));
  const report = JSON.parse(reportBytes.toString('utf8'));
  assert.equal(report.state, 'staged');
  assert.equal(report.source.repository, identity.repository);
  assert.equal(report.source.commit, identity.commit);
  assert.equal(report.source.runId, identity.runId);
  assert.equal(report.source.attempt, identity.attempt);
  assert.equal(report.stageRootRelativeToRunnerTemp, relative);
  assert.equal(report.protocolSha256, sha256(protocolBytes));
  const packageBytes = noFollowRegularFile(path.join(root, 'assets/solvers/packages.json'));
  assert.equal(sha256(packageBytes), report.packageEvidenceSha256);
  const packageEvidence = JSON.parse(packageBytes.toString('utf8'));
  assert.equal(packageEvidence.sourceCommit, identity.commit);
  assert.equal(packageEvidence.workflowRunId, identity.runId);
  assert.equal(packageEvidence.packages.length, 1);
  const pkg = packageEvidence.packages[0];
  assert.equal(pkg.name, 'openchemlib');
  assert.equal(pkg.version, '9.26.0');
  assert.equal(pkg.license, 'BSD-3-Clause');
  assert.equal(pkg.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
  assert.deepEqual(new Set(pkg.files.map(file => file.publishedPath)), new Set([
    'assets/solvers/openchemlib.js', 'assets/solvers/resources.json', 'assets/solvers/openchemlib-LICENSE.txt',
  ]));
  for (const asset of pkg.files) {
    const bytes = noFollowRegularFile(path.join(root, asset.publishedPath));
    assert.equal(bytes.length, asset.bytes);
    assert.equal(sha256(bytes), asset.sha256);
  }
  return { root, relative, report, packageEvidence, packageEvidenceSha256: sha256(packageBytes) };
}

function makeServer(stageRoot) {
  const files = new Map([
    ['/probe/index.html', path.join(HERE, 'index.html')],
    ['/probe/harness.mjs', path.join(HERE, 'harness.mjs')],
    ['/probe/worker.mjs', path.join(HERE, 'worker.mjs')],
    ['/probe/style.css', path.join(HERE, 'style.css')],
    ['/assets/solvers/openchemlib.js', path.join(stageRoot, 'assets/solvers/openchemlib.js')],
    ['/assets/solvers/resources.json', path.join(stageRoot, 'assets/solvers/resources.json')],
  ]);
  const mime = new Map([
    ['.html', 'text/html; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
  ]);
  return createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    let pathname;
    try { pathname = new URL(request.url, 'http://127.0.0.1').pathname; } catch {
      response.writeHead(400, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (pathname === '/favicon.ico') {
      response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    const filename = files.get(pathname);
    if (!filename) {
      response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    try {
      const bytes = noFollowRegularFile(filename);
      assert.ok(bytes.length <= 16 * 1024 * 1024, 'served file exceeds byte limit');
      response.writeHead(200, {
        'Cache-Control': 'no-store', 'Content-Security-Policy': CSP,
        'Content-Type': mime.get(path.extname(filename)) ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      }).end(bytes);
    } catch {
      response.writeHead(500, { 'Cache-Control': 'no-store' }).end();
    }
  });
}

function validateResult(result, protocol) {
  assert.equal(result?.ok, true, 'fixed probe did not return a numerical result');
  const value = result.result;
  assert.equal(value?.kind, 'openchemlib-fixed-coordinate-mmff94-finite-difference-probe');
  assert.equal(value.engine?.name, 'OpenChemLib-JS');
  assert.equal(value.engine?.version, '9.26.0');
  assert.equal(value.engine?.modelVariant, 'MMFF94');
  assert.equal(value.cases?.length, 2);
  assert.deepEqual(value.cases.map(item => item.id), protocol.fixedCases.map(item => item.id));
  for (let index = 0; index < 2; index++) {
    const observed = value.cases[index];
    const expected = protocol.fixedCases[index];
    assert.deepEqual(observed.atomicNumbers, expected.atomicNumbers);
    assert.deepEqual(observed.atomOrder, expected.atomOrder);
    assert.deepEqual(observed.coordinatesAngstrom, expected.coordinatesAngstrom);
    assert.equal(observed.finiteDifferenceGradients.length, protocol.sampling.stepsAngstrom.length);
    for (let step = 0; step < protocol.sampling.stepsAngstrom.length; step++) {
      assert.equal(observed.finiteDifferenceGradients[step].stepAngstrom, protocol.sampling.stepsAngstrom[step]);
      assert.equal(observed.finiteDifferenceGradients[step].components.length, 9);
      assert.ok(observed.finiteDifferenceGradients[step].components.every(Number.isFinite));
    }
    assert.ok(Number.isFinite(observed.baseEnergy));
    assert.ok(Number.isFinite(observed.translatedEnergy));
    assert.ok(Number.isFinite(observed.rotatedEnergy));
  }
  const checks = value.checks;
  assert.ok(checks?.allEnergiesAndGradientComponentsFinite);
  assert.ok(checks?.stepAgreementPass);
  assert.ok(checks?.translationInvariancePass);
  assert.ok(checks?.rotationInvariancePass);
  assert.ok(checks?.distinctCaseEnergyPass);
  assert.ok(checks?.allPredeclaredChecksPass);
  assert.ok(checks.maxStepGradientDifference <= protocol.predeclaredChecks.maximumGradientComponentDifferenceBetweenSteps);
  assert.ok(checks.maxTranslationEnergyDifference <= protocol.predeclaredChecks.maximumRigidTranslationOrRotationEnergyDifference);
  assert.ok(checks.maxRotationEnergyDifference <= protocol.predeclaredChecks.maximumRigidTranslationOrRotationEnergyDifference);
  assert.ok(checks.absoluteCaseEnergyDifference > protocol.predeclaredChecks.minimumAbsoluteEnergyDifferenceBetweenCases);
  return value;
}

async function main() {
  const identity = readProbeIdentity();
  const protocolBytes = noFollowRegularFile(PROTOCOL_PATH);
  const protocol = JSON.parse(protocolBytes.toString('utf8'));
  assert.equal(protocol.status, 'predeclared-source-only-no-engine-observation');
  const stage = verifyStage(identity, protocolBytes);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const browserVersion = browser.version();
  const server = makeServer(stage.root);
  const requestSummary = { externalBlocked: 0, httpErrors: 0, allowedSameOrigin: 0 };
  const browserSummary = { pageErrors: 0, consoleErrors: 0, pageCspViolations: [] };
  let numericalResult = null;
  let clearCheckPassed = false;
  let failureCategory = null;
  let origin = '';
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    origin = `http://127.0.0.1:${address.port}`;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', async route => {
      let isLocal = false;
      try { isLocal = new URL(route.request().url()).origin === origin; } catch {}
      if (isLocal) {
        requestSummary.allowedSameOrigin++;
        await route.continue();
      } else {
        requestSummary.externalBlocked++;
        await route.abort();
      }
    });
    const page = await context.newPage();
    page.on('pageerror', () => { browserSummary.pageErrors++; });
    page.on('console', message => { if (message.type() === 'error') browserSummary.consoleErrors++; });
    page.on('response', response => { if (response.status() >= 400) requestSummary.httpErrors++; });
    await page.goto(`${origin}/probe/index.html`, { waitUntil: 'load', timeout: 30_000 });
    await page.locator('#run').click({ timeout: 5_000 });
    await page.waitForFunction(() => {
      const text = document.querySelector('#output')?.textContent ?? '';
      return text !== 'No probe output.' && text !== 'Running the fixed two-geometry probe…';
    }, null, { timeout: 70_000 });
    await page.waitForTimeout(250);
    const outputText = await page.locator('#output').textContent();
    assert.ok(typeof outputText === 'string' && outputText.length <= 32 * 1024);
    const browserResult = JSON.parse(outputText);
    numericalResult = browserResult?.ok === true ? browserResult.result ?? null
      : { ok: false, error: /^[a-z0-9-]{1,64}$/u.test(browserResult?.error ?? '') ? browserResult.error : 'probe-failed' };
    numericalResult = validateResult(browserResult, protocol);
    browserSummary.pageCspViolations = await page.evaluate(() => window.__oclProbeCspViolations ?? []);
    assert.equal(browserSummary.pageCspViolations.length, 0);
    assert.equal(requestSummary.externalBlocked, 0);
    assert.equal(requestSummary.httpErrors, 0);
    assert.equal(browserSummary.pageErrors, 0);
    assert.equal(browserSummary.consoleErrors, 0);
    await page.locator('#clear').click();
    clearCheckPassed = (await page.locator('#output').textContent()) === 'No probe output.';
    assert.equal(clearCheckPassed, true);
    await context.close();
  } catch {
    failureCategory = 'hosted-browser-or-predeclared-check-failed';
  } finally {
    await browser.close().catch(() => {});
    if (server.listening) await new Promise(resolve => server.close(() => resolve()));
  }
  const report = {
    schema: 1,
    kind: 'ocl-coordinate-reference-hosted-browser-report',
    state: failureCategory ? 'failed' : 'passed',
    failureCategory,
    source: identity,
    protocolSha256: sha256(protocolBytes),
    executionBoundary: 'standard GitHub-hosted runner only',
    stage: { state: stage.report.state, packageEvidenceSha256: stage.packageEvidenceSha256,
      packageVersion: '9.26.0', packageIntegrity: stage.packageEvidence.packages[0].integrity,
      files: stage.report.files },
    browser: { engine: 'Chrome', channel: 'chrome', version: browserVersion,
      versionStatus: 'observed-at-runtime-not-pinned-by-this-probe', baseOrigin: '127.0.0.1 loopback; port omitted' },
    diagnostics: { ...requestSummary, ...browserSummary },
    clearCheckPassed,
    numericalResult,
    limitations: [
      'Finite-difference gradients are not an analytic derivative API.',
      'Energy and coordinate units inherit the existing project adapter convention; reviewed OpenChemLib JS pages do not document those units.',
      'These fixed synthetic water geometries are not experimental or independent physical truth.',
    ],
  };
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= 128 * 1024, 'report exceeds bounded JSON evidence limit');
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, 'report.json'), bytes, { mode: 0o600 });
  process.stdout.write(JSON.stringify({ state: report.state, protocolSha256: report.protocolSha256,
    packageVersion: report.stage.packageVersion, byteCount: bytes.length }) + '\n');
  if (report.state !== 'passed') process.exitCode = 1;
}

main().catch(() => {
  mkdirSync(OUT, { recursive: true });
  const fallback = { schema: 1, kind: 'ocl-coordinate-reference-hosted-browser-report', state: 'failed',
    failureCategory: 'identity-stage-or-checker-setup-failed' };
  writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(fallback, null, 2) + '\n', { mode: 0o600 });
  process.stderr.write('OCL coordinate reference checker failed closed; see bounded JSON evidence.\n');
  process.exitCode = 1;
});
