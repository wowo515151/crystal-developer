import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { inspectNativeCafesCatalogueField } from '../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { findNativeCafesCatalogueFields } from '../packages/sdk/src/cafes-catalogue-derived.mjs';
import { dispatchCafesCatalogueDerivedAgent } from '../packages/sdk/src/cafes-catalogue-derived-agent.mjs';
import { listNativeCafesOrbitalLevels } from '../apps/headless/src/native-cafes-catalogue.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selections = [{ sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 1, indices: [0, 1] },
  { sampleId: 'qm9_000004:frame-000234', field: 'ccsd-density', indices: [0, 1] },
  { sampleId: 'qm9_000184:frame-000226', field: 'rhf-mo', index: 70, indices: [0, 1] },
  { sampleId: 'qm9_000230:frame-000209', field: 'rhf-mo', index: 144, indices: [0, 1] },
  { sampleId: 'qm9_000171:frame-000225', field: 'ccsd-density', indices: [0, 1] },
  { sampleId: 'qm9_000172:frame-000248', field: 'ccsd-density', indices: [0, 1] },
  { sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 24, indices: [0, 1] }];
const tableSourcePins = [
  { sampleId: 'qm9_000003:frame-000322', artifact: 'samples/qm9_000003__frame-000322.json.gz', gzipBytes: 16220,
    gzipSHA256: '6742cde36dcc61e07235db4d1a2262c9a97790e5992a0da9d47cca9c794bb102', rawBytes: 44149,
    rawSHA256: 'b28537c2aead2547f2b79caa680b05bfa3f545a356bddbb9078604264e346117', nmo: 24 },
  { sampleId: 'qm9_000230:frame-000209', artifact: 'samples/qm9_000230__frame-000209.json.gz', gzipBytes: 556385,
    gzipSHA256: '7343b1f052a704c364c4ee4208e713ccaf6c0b695b22be9de8a5d6cd0b501ac2', rawBytes: 1346458,
    rawSHA256: 'e49bec6445c4b8b743fcba91d814baf33a20adb9c6a6ab819827b9017c66dcf4', nmo: 144 }
];
const native = [];
const sampleIndices = [0,1,36,1296];
for (const selection of selections) native.push(await inspectNativeCafesCatalogueField({ ...selection, indices: sampleIndices }));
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
  const fixturePath = 'tests/cafes-catalogue-workbench-browser-fixture.mjs';
  const fixture = readFileSync(fixturePath);
  routes.set(prefix + fixturePath, fixture);
  const assetPins = {};
  for (const item of manifest.files.filter(item => item.path.startsWith('cafes-catalogue-assets/')))
    assetPins[item.path.slice('cafes-catalogue-assets/'.length)] = item.sha256;
  const reportBytes = readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json');
  const catalogueReport = JSON.parse(reportBytes);
  const sourceCatalogue = JSON.parse(readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json'));
  for (const pin of tableSourcePins) {
    const rows = sourceCatalogue.samples.filter(row => row.sample_id === pin.sampleId);
    check(rows.length === 1, 'LEVEL_TABLE_SOURCE_IDENTITY');
    const row = rows[0];
    check(row.status === 'retained' && row.artifact === pin.artifact && row.gzip_bytes === pin.gzipBytes &&
      row.gzip_sha256 === pin.gzipSHA256 && row.raw_json_bytes === pin.rawBytes && row.raw_json_sha256 === pin.rawSHA256 &&
      row.nmo === pin.nmo, 'LEVEL_TABLE_SOURCE_CATALOGUE_PIN');
    const bytes = readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/' + pin.artifact);
    check(bytes.length === pin.gzipBytes && sha(bytes) === pin.gzipSHA256, 'LEVEL_TABLE_SOURCE_GZIP_PIN');
    const raw = gunzipSync(bytes, { maxOutputLength: 6 * 1024 * 1024 });
    check(raw.length === pin.rawBytes && sha(raw) === pin.rawSHA256, 'LEVEL_TABLE_SOURCE_RAW_PIN');
  }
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
  // Restrict failure injection to the loopback fixture after verifying the real build.
  const rejected = new Map([[4,403],[5,503],[6,200]]);
  const failedRoutes = new Map([...rejected].map(([index, code]) =>
    [pairRoute(index), code]));
  let failNextIndex = false;
  const reads = { catalogue: 0, stage: 0, payload: 0 };
  let beforeReload;
  const assetPath = prefix + 'cafes-catalogue-assets/';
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
    if (req.method === 'GET' && url.pathname.startsWith(assetPath)) {
      if (url.pathname === assetPath + 'catalogue.json') reads.catalogue++;
      if (url.pathname === assetPath + 'stage-report.json') reads.stage++;
      if (url.pathname.startsWith(assetPath + 'payloads/')) reads.payload++;
    }
    if (req.method === 'GET' && !url.search && failedRoutes.has(url.pathname)) {
      const code = failedRoutes.get(url.pathname);
      if (code === 200) {
        const altered = Buffer.from(bytes);
        altered[0] ^= 1;
        res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(altered);
      } else { res.writeHead(code); res.end(); }
      return;
    }
    if (req.method === 'GET' && url.pathname === missingRoute) {
      beforeReload = { ...reads };
      failNextIndex = true;
    }
    if (failNextIndex && url.pathname === prefix + 'cafes-catalogue-assets/catalogue.json') {
      res.writeHead(503); res.end(); return;
    }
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
  check(report.ok, 'FIXTURE_' + (['discovery','load','orbital-levels','grid-boundary','rhf-mo','ccsd-density','cancel','payload-diagnostics',
    'missing-fixture','index-reload','failed-index'].includes(report.phase) ? report.phase : 'other'));
  check(beforeReload?.catalogue === 1 && beforeReload.stage === 1 &&
    reads.catalogue === 3 && reads.stage === 3 && reads.payload === beforeReload.payload &&
    reads.payload >= selections.length + 8 && reads.payload <= selections.length + 9, 'PINNED_INDEX_READS');
  const levelCounts = [24,144];
  check(report.levelTables?.length === levelCounts.length, 'LEVEL_TABLE_COUNT');
  check(report.frontierSelections?.length === levelCounts.length, 'FRONTIER_SELECTION_COUNT');
  for (const [i,sampleId] of [selections[0].sampleId,selections[3].sampleId].entries()) {
    const sourcePin = tableSourcePins[i];
    check(sourcePin?.sampleId === sampleId, 'LEVEL_TABLE_SOURCE_BINDING');
    const asset = catalogueReport.payloads.find(row=>row.sampleId===sampleId);
    const bytes = readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/'+asset.artifact);
    check(sha(bytes)===asset.gzipSHA256,'LEVEL_TABLE_SOURCE');
    const raw = gunzipSync(bytes,{maxOutputLength:6*1024*1024});
    check(sha(raw)===asset.rawSHA256,'LEVEL_TABLE_DECODE');
    const expectedRows = JSON.parse(raw).molecularOrbitals.map(mo=>
      [mo.sourceIndex,mo.energyHartree ?? 'unknown',mo.sourceOccupation ?? 'unknown'].join(' · '));
    check(expectedRows.length===levelCounts[i] &&
      isDeepStrictEqual(report.levelTables[i],{sampleId,rowsSHA256:sha(JSON.stringify(expectedRows))}),'LEVEL_TABLE_PARITY');
    const nativeLevels = await listNativeCafesOrbitalLevels(sampleId);
    const nativeRows = nativeLevels.rows.map(row=>
      [row.index,row.energyHartree ?? 'unknown',row.occupation ?? 'unknown'].join(' · '));
    check(nativeLevels.sampleId === sampleId && nativeLevels.rows.length === levelCounts[i] &&
      isDeepStrictEqual(nativeRows, expectedRows), 'LEVEL_TABLE_NATIVE_ROW_PARITY');
    check(nativeLevels.frontierGroups.status === 'available' && isDeepStrictEqual(report.frontierSelections[i], {
      sampleId, occupied: nativeLevels.frontierGroups.occupied.indices, empty: nativeLevels.frontierGroups.empty.indices
    }), 'FRONTIER_GROUP_PARITY');
  }
  const indexRows = JSON.parse(readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json')).samples
    .filter(row => row.status === 'retained');
  check(report.coordinates?.length === native.length, 'SAMPLE_TABLE_COUNT');
  for (const [n, field] of native.entries()) {
    const [,ny,nz] = field.dimensions;
    const displayed = report.coordinates[n];
    check(displayed.length === sampleIndices.length && field.coordinateUnits === 'angstrom', 'SAMPLE_UNITS');
    for (const [position, [grid, point]] of displayed.entries()) {
      const [i,j,k] = grid.split(', ').map(Number);
      check([i,j,k].every((v,d) => Number.isInteger(v) && v >= 0 && v < field.dimensions[d]) &&
        (i * ny + j) * nz + k === sampleIndices[position] && (position !== 3 || i > 0), 'GRID_ORDER');
      const xyz = point.split(', ').map(Number);
      check(xyz.length === 3 && xyz.every((v,d) => Math.abs(v - (field.origin[d] +
        i * field.axes[0][d] + j * field.axes[1][d] + k * field.axes[2][d])) <= 5.01e-7), 'CARTESIAN_POSITION');
    }
  }
  check(report.ok && report.compatible === indexRows.filter(row => row.nmo >= 25).length, 'INDEX_FILTER');
  const find = query => dispatchCafesCatalogueDerivedAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'field-search', method: 'cafes.catalogue.derived.find', arguments: [query] })).then(JSON.parse);
  const queries = [
    { text: '', field: 'rhf-mo', index: 25 },
    { text: ' H2O ', field: 'rhf-mo', index: 24 },
    { text: 'frame-000322', field: 'rhf-mo', index: 25 },
    { text: 'h2o', field: 'ccsd-density' }
  ];
  for (const [i, query] of queries.entries()) {
    const selected = await findNativeCafesCatalogueFields(query);
    const reply = await find(query);
    check(reply.ok && isDeepStrictEqual(selected, reply.value) && selected.total === 100 &&
      selected.availability === 'metadata-only' && selected.matched === (i ? 1 : 100) &&
      selected.compatible.length === [report.compatible,1,0,1][i], 'DISCOVERY_PARITY');
  }
  for (const query of [{ text: '', field: 'rhf-mo', index: 0 }, { text: '', field: 'ccsd-density', index: 1 },
    { ...queries[0], url: 'https://example.invalid/' }, { ...queries[0], text: 'a'.repeat(65) }]) {
    const reply = await find(query);
    check(!reply.ok && reply.error.code === 'VALIDATION_FAILED', 'DISCOVERY_REJECTION');
  }
  check(report.cancelled && report.unavailable && report.staleIndexCleared &&
    isDeepStrictEqual(report.failures, [403,503,'digest',404]) && isDeepStrictEqual(report.results, native), 'BROWSER_NATIVE_PARITY');
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, chrome: '158.0.8127.88', buildManifestSHA256: built.manifestSHA256,
    fixtureSHA256: sha(fixture), assetPinsSHA256: sha(Buffer.from(JSON.stringify(assetPins))), existingModesPreserved: true, payloadCount: 100, payloadBytes, outputFiles: manifest.files.length + 1, outputBytes, results: native.map(r => ({ sampleId: r.sampleId, field: r.field,
      orbital: r.sourceOrbitalIndex, frame: r.source.geometryFrameSHA256,
      derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount })), cancelled: true, unavailable: true,
    discovery: { sampleCount: indexRows.length, supportsMO25: report.compatible, formula: 'H2O', maxWaterMO: 24,
      staleDisplayCleared: true, densityIndependent: true, sdkAgentMatches: queries.length, invalidQueriesRejected: 4,
      levelCounts, orbitalTableParity: true },
    diagnosticFixtures: { missing: true, accessDenied: true, hostUnavailable: true,
      changedPayload: true, failedReloadClearsCatalogue: true },
    distinctFrames: new Set(native.map(item => item.sampleId)).size, sameFormulaDistinctFrames: true,
    beforeReload, reads, verifiedIndexReuse: true, failedRefreshInvalidated: true,
    sampleIndices, checkedCoordinates: native.length * sampleIndices.length, coordinateUnits: 'angstrom',
    scope: 'opt-in retained catalogue, 4 orbital and 3 density displays on 6 frames with isolated failure fixtures' };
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
console.log('CAFES_WORKBENCH_RESULT=' + JSON.stringify({ ...result, cleanup: { browserExitObserved, serverClosed, tempRemoved } }));
