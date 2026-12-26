import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { inspectNativeCafesCatalogueField } from '../apps/headless/src/native-cafes-catalogue-derived.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selections = [{ sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 1, indices: [0, 1] }];
const native = [];
for (const selection of selections) native.push(await inspectNativeCafesCatalogueField(selection));
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'cafes-workbench-'));
const nonce = randomBytes(24).toString('hex'), prefix = '/crystal-developer/';
let browser, server, timer, origin, diagnostic = '', result, browserExitObserved = false, serverClosed = false, tempRemoved = false;
let accept, reject;
const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
try {
  const defaultBuild = buildOwnedWorkbench(join(temp, 'default'));
  const fixtureBuild = buildOwnedWorkbench(join(temp, 'fixture'), undefined, { cafes: true });
  const readManifest = build => JSON.parse(readFileSync(join(build.output, 'workbench-build.json'), 'utf8'));
  const cafesFiles = build => readManifest(build).files.filter(f => f.path.startsWith('cafes-catalogue-assets/'));
  check(cafesFiles(defaultBuild).length === 0 && cafesFiles(fixtureBuild).length === 4, 'EXISTING_MODES');
  const built = buildOwnedWorkbench(join(temp, 'build'), undefined, { cafes: 'catalogue' });
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_IDENTITY');
  const manifest = JSON.parse(manifestBytes), routes = new Map();
  for (const item of manifest.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    // The fixture does not serve archived or NiO orbital assets.
    if (!item.path.startsWith('orbital-source-assets/')) routes.set(prefix + item.path, bytes);
  }
  routes.set(prefix + 'workbench-build.json', manifestBytes);
  const fixturePath = 'tests/cafes-field-study-browser-fixture.mjs';
  const fixture = readFileSync(fixturePath);
  routes.set(prefix + fixturePath, fixture);
  const assetPins = {};
  for (const item of manifest.files.filter(item => item.path.startsWith('cafes-catalogue-assets/')))
    assetPins[item.path.slice('cafes-catalogue-assets/'.length)] = item.sha256;
  const reportBytes = readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json');
  const catalogueReport = JSON.parse(reportBytes);
  check(sha(reportBytes) === '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e' &&
    catalogueReport.payloads.length === 100 && Object.keys(assetPins).length === 53 &&
    assetPins['NOTICE.md'] === '1d2218d9c70b257955d8c33dca16aab6ac526eeb83d87c8b730e5d2d26db0eea', 'CAFES_ASSET_SCOPE');
  const pairRoute = i => prefix + 'cafes-catalogue-assets/payloads/pair-' + (i%50) + '.bin';
  let payloadBytes = 0;
  for (let i=0;i<50;i++) {
    const pair = routes.get(pairRoute(i));
    const a = catalogueReport.payloads[i], b = catalogueReport.payloads[i+50];
    check(pair && pair.length === a.gzipBytes+b.gzipBytes && pair.length<=1024*1024 &&
      sha(pair.subarray(0,a.gzipBytes))===a.gzipSHA256 && sha(pair.subarray(a.gzipBytes))===b.gzipSHA256,
      'CAFES_PAYLOAD_PIN');
    payloadBytes += pair.length;
  }
  const outputBytes = manifestBytes.length + manifest.files.reduce((n, f) => n + f.bytes, 0);
  check(payloadBytes === 16983490 && manifest.files.length + 1 <= 512 && outputBytes <= 64 * 1024 * 1024, 'BUILD_BUDGET');
  const missingRoute = pairRoute(99);
  // Withhold the verified pair containing records 50 and 100.
  check(routes.has(missingRoute), 'MISSING_FIXTURE_PRESENT'); routes.delete(missingRoute);
  const html = routes.get(prefix + 'index.html').toString('utf8');
  check(html.split('</body>').length === 2 && html.includes('id="cafes-workbench-panel" hidden'), 'HTML_BINDING');
  const fixtureURL = new URL('./' + fixturePath, 'http://127.0.0.1' + prefix + 'index.html');
  check(routes.has(fixtureURL.pathname) && routes.get(fixtureURL.pathname) === fixture, 'FIXTURE_ROUTE_BINDING');
  routes.set(prefix + 'index.html', Buffer.from(html.replace('</body>',
    '<script type="module" src="./' + fixturePath + '"></script>\n</body>')));
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400); res.end(); return; }
    if (req.method === 'POST' && req.url === '/__cafes-result') {
      if (req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403); res.end(); return; }
      try {
        let body = ''; for await (const chunk of req) { body += chunk; check(body.length < 32768, 'BODY_LIMIT'); }
        const report = JSON.parse(body); res.writeHead(200); res.end(); accept(report);
      } catch { res.writeHead(400); res.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(req.url, origin), bytes = routes.get(url.pathname);
    if (req.method !== 'GET' || !bytes || url.search && !(url.pathname === prefix + 'index.html' && url.search === '?nonce=' + nonce)
      && !(url.pathname === prefix + 'dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1')) {
      res.writeHead(404); res.end(); return;
    }
    const type = url.pathname.endsWith('.html') ? 'text/html' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript' :
      url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(bytes);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + prefix + 'index.html?nonce=' + nonce], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX' : 'BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  check(report.ok, 'BROWSER_FIXTURE_' + (/^[a-z-]{1,30}$/.test(report.phase ?? '') ? report.phase : 'UNKNOWN'));
  const review = report.disclosure;
  check(review.fieldRecords === 1 && review.invalidRecords === 0 && review.revisionCount === 2 &&
    review.otherAuthoredRecords === 0 && review.externalFieldPayloads === 1 && review.distinctFrames === 1 &&
    review.completeness === 'incomplete' && review.inventory === 'unknown' &&
    review.requiredGaps.some(e => e.id === 'entry:events' && e.reason === 'not-retained') &&
    isDeepStrictEqual(review.fieldAttribution, report.record.attribution), 'PACKAGE_DISCLOSURE');
  check(isDeepStrictEqual(report.displayed, native[0]) && isDeepStrictEqual(report.saved, report.displayed) &&
    isDeepStrictEqual(report.record.observation, report.displayed) && report.record.selection.sampleId === selections[0].sampleId &&
    isDeepStrictEqual(report.record.selection.indices, selections[0].indices) &&
    report.opened.executed === false && report.opened.authority === 'none' && report.cancelled &&
    report.staleSelection && report.staleProject && report.tamperRejected && report.inertReads &&
    report.tableParity && report.clearedExport && report.preservedDraft && report.separateInspection, 'STUDY_PARITY');
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, chrome: '158.0.8127.88', buildManifestSHA256: built.manifestSHA256,
    fixtureSHA256: sha(fixture), assetPinsSHA256: sha(Buffer.from(JSON.stringify(assetPins))), existingModesPreserved: true, payloadCount: 100, payloadBytes, outputFiles: manifest.files.length + 1, outputBytes, results: native.map(r => ({ sampleId: r.sampleId, field: r.field,
      derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount })),
    recordSHA256: report.record.sha256, displayedCubeSHA256: report.displayed.derivedCubeSHA256,
    savedAndExportedMatch: true, tableParity: true, inertReopen: true, cancelled: true, staleSelection: true, staleProject: true, tamperRejected: true,
    clearedExport: true, preservedDraft: true, savedSelectionReset: true, separateInspection: true,
    packageReview: { revisions: review.revisionCount, externalFields: review.externalFieldPayloads,
      inventory: review.inventory, completeness: review.completeness, omittedSessionLog: true, noticeChecked: true },
    scope: 'one CAFES field saved and inspected inertly across three opt-in project sessions' };
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const t = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(t); resolve(); }); });
    browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(() => { serverClosed = true; resolve(); })); }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'cafes-workbench-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); tempRemoved = true;
}
check(browserExitObserved && serverClosed && tempRemoved, 'CLEANUP');
console.log('CAFES_STUDY_RESULT=' + JSON.stringify({ ...result, cleanup: { browserExitObserved, serverClosed, tempRemoved } }));
