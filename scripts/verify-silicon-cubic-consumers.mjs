import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as vm from 'node:vm';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { inspectNativeSiliconCubicReference } from '../packages/sdk/src/silicon-cubic-native.mjs';
import { dispatchSiliconCubicAgent } from '../packages/sdk/src/silicon-cubic-agent.mjs';
import { inspectSiliconCubicReference } from '../packages/chains/src/silicon-cubic-service.ts';
import {
  compareSiliconTransportReproduction,
  siliconTransportReproductionMethod,
  siliconTransportReferenceSHA256,
  siliconTransportReferenceUrl,
  siliconTransportRetainedPackId,
  siliconTransportRetainedStructureId,
  siliconTransportRetainedStructureShardSHA256,
  siliconTransportRetainedStructureSnapshotSHA256
} from '../packages/data/src/silicon-transport-reproduction.ts';
import { dispatchSiliconTransportAgent } from '../packages/sdk/src/silicon-transport-agent.mjs';
import { sha256Text } from '../packages/chains/src/sha256.ts';



const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const vmOrigin = 'https://owned-workbench.invalid';

async function linkEmittedEntryGraph(routes) {
  const context = vm.createContext({});
  const modules = new Map(), jsonModules = new Map();
  const routeGroup = route => route === '/apps/web/owned-workbench/entry.mjs' ? 'ENTRY' :
    route.includes('silicon-cubic') || route.includes('cubic-directional') ? 'SILICON' :
    route.includes('silicon-transport') || route.includes('jv1002-transport') || route.endsWith('/data/pack.js') ? 'TRANSPORT' : 'OTHER';
  const getModule = route => {
    if (modules.has(route)) return modules.get(route);
    if (jsonModules.has(route)) return jsonModules.get(route);
    const bytes = routes.get(route);
    if (!bytes) throw Object.assign(new Error(), { code: 'STATIC_IMPORT_MISSING_' + routeGroup(route) });
    if (route.endsWith('.json')) {
      try { JSON.parse(bytes.toString('utf8')); }
      catch { throw Object.assign(new Error(), { code: 'STATIC_JSON_SYNTAX_' + routeGroup(route) }); }
      const synthetic = new vm.SyntheticModule(['default'], () => {}, { context, identifier: vmOrigin + route });
      jsonModules.set(route, synthetic);
      return synthetic;
    }
    if (!/\.(mjs|js)$/.test(route)) throw Object.assign(new Error(), { code: 'STATIC_IMPORT_MISSING_' + routeGroup(route) });
    let module;
    try { module = new vm.SourceTextModule(bytes.toString('utf8'), { context, identifier: vmOrigin + route }); }
    catch { throw Object.assign(new Error(), { code: 'STATIC_MODULE_SYNTAX_' + routeGroup(route) }); }
    modules.set(route, module);
    return module;
  };
  const entry = getModule('/apps/web/owned-workbench/entry.mjs');
  const resolveImport = (specifier, referencingModule) => {
    let target;
    try { target = new URL(specifier, referencingModule.identifier); }
    catch { throw Object.assign(new Error(), { code: 'STATIC_IMPORT_EXTERNAL_' + routeGroup(referencingModule.identifier.slice(vmOrigin.length)) }); }
    if (target.origin !== vmOrigin) throw Object.assign(new Error(), { code: 'STATIC_IMPORT_EXTERNAL_' + routeGroup(referencingModule.identifier.slice(vmOrigin.length)) });
    return getModule(target.pathname);
  };
  await entry.link(resolveImport);
  return modules.size;
}
const profilePath = 'solver-pipeline/hosted-silicon-cubic-consumers/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-silicon-cubic-fixture.mjs';
const bootProbe = 'apps/web/owned-workbench/hosted-silicon-boot-probe.mjs';
const phases = new Set(['IDENTITY','SOURCE','NATIVE','NATIVE_TRANSPORT_CORE','NATIVE_TRANSPORT_RESULT',
  'NATIVE_TRANSPORT_SCOPE','NATIVE_TRANSPORT_AGENT','NATIVE_TRANSPORT_NEGATIVE','NATIVE_CUBIC_REFERENCE',
  'NATIVE_CUBIC_AGENT','NATIVE_CUBIC_RESULT','NATIVE_CUBIC_GUARDS','BUILD','HOST','ROUTE_ENTRY','ROUTE_SILICON',
  'ROUTE_TRANSPORT','MIME_ENTRY','MIME_SILICON','MIME_TRANSPORT','STATIC_GRAPH_SYNTAX_ENTRY','STATIC_GRAPH_SYNTAX_SILICON',
  'STATIC_GRAPH_SYNTAX_TRANSPORT','STATIC_GRAPH_SYNTAX_OTHER','STATIC_GRAPH_JSON_ENTRY','STATIC_GRAPH_JSON_SILICON',
  'STATIC_GRAPH_JSON_TRANSPORT','STATIC_GRAPH_JSON_OTHER','STATIC_GRAPH_LINK_ENTRY','STATIC_GRAPH_LINK_SILICON',
  'STATIC_GRAPH_LINK_TRANSPORT','STATIC_GRAPH_LINK_OTHER','STATIC_GRAPH_TYPE','STATIC_GRAPH_UNKNOWN','BROWSER','FIXTURE','FIXTURE_BOOT_SYNTAX',
  'FIXTURE_BOOT_MODULE','FIXTURE_BOOT_MODULE_ENTRY','FIXTURE_BOOT_MODULE_SILICON','FIXTURE_BOOT_MODULE_TRANSPORT',
  'FIXTURE_BOOT_MODULE_WORKER','FIXTURE_BOOT_MODULE_OTHER','FIXTURE_BOOT_REFERENCE','FIXTURE_BOOT_TYPE',
  'FIXTURE_BOOT_TDZ','FIXTURE_BOOT_RESOURCE','FIXTURE_BOOT_REJECTION','FIXTURE_BOOT_PANEL','FIXTURE_BOOT_CONTROL',
  'FIXTURE_BOOT_UNKNOWN',
  'FIXTURE_BOOT','FIXTURE_PROJECT_CONTROLS','FIXTURE_DIRECTIONS','FIXTURE_STALE','FIXTURE_CANCEL',
  'FIXTURE_TRANSPORT_SELECTION','FIXTURE_TRANSPORT_RESULT','FIXTURE_TRANSPORT_BINDING','FIXTURE_TRANSPORT_RESET',
  'FIXTURE_UNKNOWN','PARITY','CLEANUP']);
let phase = 'IDENTITY';

async function main() {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
    process.env.ImageVersion === '20261129.29.1', 'HOSTED_IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
    'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
  const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
  for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
  const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
    .every(item => pins.has(item.path)) && pins.has(fixture) && pins.has(bootProbe), 'BUILD_INPUT_CLOSURE');
  const fixedBuildInputs = [
    'electronic-pipeline/fixtures/baseline-728871/library.json',
    'electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz'
  ];
  check(fixedBuildInputs.every(path => pins.has(path)), 'FIXED_BUILD_INPUT_CLOSURE');
  phase = 'NATIVE_TRANSPORT_CORE';
  const native = [];
  const selectedRetainedRecord = {
    structureId: siliconTransportRetainedStructureId, originalRecord: 'JVASP-1002',
    sourceSnapshotSHA256: siliconTransportRetainedStructureSnapshotSHA256, packId: siliconTransportRetainedPackId,
    structureShardSHA256: siliconTransportRetainedStructureShardSHA256, siteCount: 2
  };
  const sourceBinding = { record: 'JVASP-1002', sourceURL: siliconTransportReferenceUrl,
    responseBodySHA256: siliconTransportReferenceSHA256 };
  const independentInput = { record: 'JVASP-1002', carrierType: 'n-type', temperatureK: 600, dopingCmMinus3: '1e20',
    sourceResponseBodySHA256: siliconTransportReferenceSHA256, diagonalMicroVPerK: ['-220.00','-225.00','-224.00'] };
  const request = { selectedRetainedRecord, sourceBinding, independentInput };
  const transport = await compareSiliconTransportReproduction(request, sha256Text);
  phase = 'NATIVE_TRANSPORT_RESULT';
  check(transport.kind === 'silicon-transport-same-source-reproduction-comparison' &&
    transport.sourceResponseBodySHA256 === siliconTransportReferenceSHA256 &&
    JSON.stringify(transport.signedDeltasMicroVPerK) === JSON.stringify([
      { column: 'xx', independentMinusSource: '4.030000' },
      { column: 'yy', independentMinusSource: '-0.970000' },
      { column: 'zz', independentMinusSource: '0.030000' }
    ]), 'TRANSPORT_RESULT');
  phase = 'NATIVE_TRANSPORT_SCOPE';
  check(transport.interpretation ===
    'Computed same-source documentary deltas only; no acceptance threshold or independent validation.', 'TRANSPORT_SCOPE');
  phase = 'NATIVE_TRANSPORT_AGENT';
  const transportCommand = { protocolVersion: 1, requestId: 'silicon-transport:si',
    method: siliconTransportReproductionMethod, arguments: [request] };
  const transportAgent = JSON.parse(await dispatchSiliconTransportAgent(JSON.stringify(transportCommand)));
  check(transportAgent.ok && transportAgent.requestId === transportCommand.requestId &&
    JSON.stringify(transportAgent.value) === JSON.stringify(transport), 'TRANSPORT_AGENT_PARITY');
  phase = 'NATIVE_TRANSPORT_NEGATIVE';
  const failureCases = [
    ['selection-record', { ...request, selectedRetainedRecord: { ...selectedRetainedRecord, originalRecord: 'JVASP-25' } }, 'RECORD_MISMATCH'],
    ['input-record', { ...request, independentInput: { ...independentInput, record: 'JVASP-25' } }, 'RECORD_MISMATCH'],
    ['carrier', { ...request, independentInput: { ...independentInput, carrierType: 'p-type' } }, 'CONDITION_MISMATCH'],
    ['temperature', { ...request, independentInput: { ...independentInput, temperatureK: 500 } }, 'CONDITION_MISMATCH'],
    ['doping', { ...request, independentInput: { ...independentInput, dopingCmMinus3: '1e19' } }, 'CONDITION_MISMATCH'],
    ['reference-hash-tamper', { ...request, sourceBinding: { ...sourceBinding, responseBodySHA256: '0'.repeat(64) } }, 'SOURCE_HASH_MISMATCH'],
    ['input-hash-tamper', { ...request, independentInput: { ...independentInput, sourceResponseBodySHA256: '0'.repeat(64) } }, 'SOURCE_HASH_MISMATCH']
  ];
  for (const [name, invalid, code] of failureCases) {
    let actual = 'accepted';
    try { await compareSiliconTransportReproduction(invalid, sha256Text); } catch (error) { actual = error.code; }
    check(actual === code, 'TRANSPORT_' + name.toUpperCase());
  }
  const missingHash = { ...request, sourceBinding: { record: 'JVASP-1002', sourceURL: siliconTransportReferenceUrl } };
  let missingHashCode = 'accepted';
  try { await compareSiliconTransportReproduction(missingHash, sha256Text); } catch (error) { missingHashCode = error.code; }
  check(missingHashCode === 'SOURCE_HASH_MISSING', 'TRANSPORT_MISSING_SOURCE_HASH');
  const missingCandidateInput = { ...independentInput };
  delete missingCandidateInput.sourceResponseBodySHA256;
  let missingCandidateHashCode = 'accepted';
  try { await compareSiliconTransportReproduction({ ...request, independentInput: missingCandidateInput }, sha256Text); }
  catch (error) { missingCandidateHashCode = error.code; }
  check(missingCandidateHashCode === 'SOURCE_HASH_MISSING', 'TRANSPORT_MISSING_INPUT_SOURCE_HASH');
  let artifactTamperCode = 'accepted';
  try { await compareSiliconTransportReproduction(request, async () => '0'.repeat(64)); }
  catch (error) { artifactTamperCode = error.code; }
  check(artifactTamperCode === 'SOURCE_CORRUPT', 'TRANSPORT_ARTIFACT_HASH_TAMPER');

  phase = 'NATIVE_CUBIC_REFERENCE';
  for (const direction of ['100','110','111','311']) {
    const value = await inspectNativeSiliconCubicReference({ direction });
    phase = 'NATIVE_CUBIC_AGENT';
    const command = { protocolVersion: 1, requestId: 'silicon:' + direction,
      method: 'materials.siliconCubic.inspect', arguments: [{ direction }] };
    const response = JSON.parse(await dispatchSiliconCubicAgent(JSON.stringify(command)));
    phase = 'NATIVE_CUBIC_RESULT';
    check(response.ok && response.requestId === command.requestId && JSON.stringify(response.value) === JSON.stringify(value), 'AGENT_PARITY');
    check(Math.abs(value.result.differenceGPa) <= 0.500000001 && value.scientificAdmission === false &&
      value.experimentalValidation === false && value.source.temperatureK === null, 'REFERENCE');
    native.push(value);
    phase = 'NATIVE_CUBIC_REFERENCE';
  }
  phase = 'NATIVE_CUBIC_GUARDS';
  const abort = new AbortController(); abort.abort();
  for (const [request, signal] of [[{ direction: '101' }, undefined], [{ direction: '100', extra: true }, undefined], [{ direction: '100' }, abort.signal]]) {
    let rejected = false;
    try { await inspectNativeSiliconCubicReference(request, signal); } catch { rejected = true; }
    check(rejected, 'NATIVE_GUARD');
  }
  let tamper = false;
  try { await inspectSiliconCubicReference('{}', { direction: '100' }); } catch { tamper = true; }
  check(tamper, 'SOURCE_GUARD');
  const bad = JSON.parse(await dispatchSiliconCubicAgent(JSON.stringify({ protocolVersion: 1, requestId: 'bad',
    method: 'materials.siliconCubic.inspect', arguments: [{ direction: '101' }] })));
  check(!bad.ok && bad.error.code === 'VALIDATION_FAILED', 'AGENT_GUARD');

  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'silicon-cubic-'));
  let server, browser, timer, result;
  const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
  try {
    phase = 'BUILD';
    const built = buildOwnedWorkbench(join(temp, 'build'));
    const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
    check(sha(buildBytes) === built.manifestSHA256, 'BUILD_PIN');
    const routes = new Map();
    for (const item of JSON.parse(buildBytes).files) {
      check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
      const bytes = readFileSync(join(built.output, item.path));
      check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
      routes.set('/' + item.path, bytes);
    }
    routes.set('/' + fixture, readFileSync(fixture));
    routes.set('/' + bootProbe, readFileSync(bootProbe));
    const html = routes.get('/index.html').toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    const entryTag = '<script type="module" src="./apps/web/owned-workbench/entry.mjs"></script>';
    check(html.split(entryTag).length === 2, 'HTML_ENTRY');
    const profileIndexes = Object.fromEntries(profile.files.map((row, index) => ['/' + row.path, index]));
    const profileIndexScript = '<script>globalThis.__cdProfileModuleIndexes=Object.freeze(' + JSON.stringify(profileIndexes) + ')</script>\n';
    const probed = html.replace(entryTag, profileIndexScript + '<script type="module" src="/' + bootProbe + '"></script>\n' + entryTag);
    routes.set('/index.html', Buffer.from(probed.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
    phase = 'STATIC_GRAPH_SYNTAX';
    try { await linkEmittedEntryGraph(routes); }
    catch (error) {
      const group = /_(ENTRY|SILICON|TRANSPORT|OTHER)$/.exec(error?.code ?? '')?.[1] ?? 'OTHER';
      if (String(error?.code ?? '').startsWith('STATIC_JSON_SYNTAX_')) phase = 'STATIC_GRAPH_JSON_' + group;
      else if (String(error?.code ?? '').startsWith('STATIC_MODULE_SYNTAX_') || error?.name === 'SyntaxError') phase = 'STATIC_GRAPH_SYNTAX_' + group;
      else if (error?.name === 'TypeError') phase = 'STATIC_GRAPH_TYPE';
      else if (String(error?.code ?? '').startsWith('STATIC_IMPORT_MISSING_') ||
          String(error?.code ?? '').startsWith('STATIC_IMPORT_EXTERNAL_')) phase = 'STATIC_GRAPH_LINK_' + group;
      else phase = 'STATIC_GRAPH_UNKNOWN';
      check(false, 'STATIC_GRAPH');
    }
    const nonce = randomBytes(24).toString('hex');
    let accept, reject, origin;
    const outcome = new Promise((yes, no) => { accept = yes; reject = no; });
    const profileIndexByPath = new Map(profile.files.map((row, index) => ['/' + row.path, index]));
    const retrievalFailures = { committedPath404: 0, firstProfileIndex: -1 };
    phase = 'HOST';
    server = createServer(async (request, response) => {
      if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
      if (request.method === 'POST' && request.url === '/__silicon_cubic_result') {
        if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
          response.writeHead(403); response.end(); return;
        }
        try {
          let body = '';
          for await (const chunk of request) { body += chunk; check(body.length <= 65536, 'BODY_SIZE'); }
          const report = JSON.parse(body);
          if (report.boot && typeof report.boot === 'object') report.boot.retrievalFailures = { ...retrievalFailures };
          response.writeHead(200); response.end(); accept(report);
        } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
        return;
      }
      const url = new URL(request.url, origin), bytes = routes.get(url.pathname);
      const approvedModuleQuery = url.pathname === '/dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1';
      if (request.method !== 'GET' || !bytes || (url.search &&
          !(url.pathname === '/index.html' && url.search === '?nonce=' + nonce) && !approvedModuleQuery)) {
        if (request.method === 'GET' && /\.(mjs|js|json)$/.test(url.pathname)) {
          const index = profileIndexByPath.get(url.pathname);
          if (Number.isInteger(index)) {
            retrievalFailures.committedPath404++;
            if (retrievalFailures.firstProfileIndex < 0) retrievalFailures.firstProfileIndex = index;
          }
        }
        response.writeHead(404); response.end(); return;
      }
      const type = url.pathname.endsWith('.html') ? 'text/html; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' :
        url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
      sendLocalText(response, bytes, type);
    });
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    origin = 'http://127.0.0.1:' + server.address().port;
    const fixedRouteGroups = [
      { routePhase: 'ROUTE_ENTRY', mimePhase: 'MIME_ENTRY', members: [
        ['/index.html', 'text/html'], ['/apps/web/owned-workbench/entry.mjs', 'text/javascript'],
        ['/apps/web/owned-workbench/workbench.css', 'text/css'], ['/apps/web/owned-workbench/hosted-silicon-boot-probe.mjs', 'text/javascript']
      ] },
      { routePhase: 'ROUTE_SILICON', mimePhase: 'MIME_SILICON', members: [
        ['/apps/web/owned-workbench/silicon-cubic-view.mjs', 'text/javascript'],
        ['/packages/chains/src/silicon-cubic-service.js', 'text/javascript'],
        ['/packages/ceramics/src/silicon-cubic-reference.js', 'text/javascript'],
        ['/packages/ceramics/src/cubic-directional.js', 'text/javascript'],
        ['/packages/ceramics/data/silicon-cubic-zhang-2014.json', 'application/json']
      ] },
      { routePhase: 'ROUTE_TRANSPORT', mimePhase: 'MIME_TRANSPORT', members: [
        ['/apps/web/owned-workbench/silicon-transport-reproduction-view.mjs', 'text/javascript'],
        ['/packages/sdk/src/silicon-transport-agent.mjs', 'text/javascript'],
        ['/packages/data/src/silicon-transport-reproduction.js', 'text/javascript'],
        ['/packages/data/src/pack.js', 'text/javascript'], ['/packages/contracts/src/json.js', 'text/javascript'],
        ['/packages/chains/src/sha256.js', 'text/javascript'],
        ['/packages/data/src/documentary-evidence/nist-jv1002-transport-observation-v1.json', 'application/json']
      ] }
    ];
    for (const group of fixedRouteGroups) {
      phase = group.routePhase;
      check(group.members.every(([path]) => routes.has(path)), 'FIXED_ROUTE_TABLE');
    }
    for (const group of fixedRouteGroups) {
      phase = group.mimePhase;
      for (const [path, mime] of group.members) {
        const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
        check(response.ok && response.headers.get('content-type')?.startsWith(mime), 'FIXED_ROUTE_MIME');
        await response.body?.cancel();
      }
    }
    phase = 'MIME_ENTRY';
    const orbitals = await fetch(origin + '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1',
      { redirect: 'error', signal: AbortSignal.timeout(5000) });
    check(orbitals.ok && orbitals.headers.get('content-type')?.startsWith('text/javascript'), 'FIXED_ROUTE_MIME');
    await orbitals.body?.cancel();
    phase = 'BROWSER';
    browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
      '--disable-component-update','--disable-sync','--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
      { detached: true, stdio: ['ignore','ignore','pipe'] });
    browser.stderr.resume();
    browser.once('error', () => reject(Error('BROWSER_SPAWN')));
    browser.once('exit', () => reject(Error('BROWSER_EXIT')));
    timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
    phase = 'FIXTURE';
    const report = await outcome;
    if (report?.ok !== true) {
      const fixedPhase = {
        BOOT: 'FIXTURE_BOOT', PROJECT_CONTROLS: 'FIXTURE_PROJECT_CONTROLS', DIRECTIONS: 'FIXTURE_DIRECTIONS',
        STALE: 'FIXTURE_STALE', CANCEL: 'FIXTURE_CANCEL', TRANSPORT_SELECTION: 'FIXTURE_TRANSPORT_SELECTION',
        TRANSPORT_RESULT: 'FIXTURE_TRANSPORT_RESULT', TRANSPORT_BINDING: 'FIXTURE_TRANSPORT_BINDING',
        TRANSPORT_RESET: 'FIXTURE_TRANSPORT_RESET'
      }[report?.phase] ?? 'FIXTURE_UNKNOWN';
      let safePhase = fixedPhase;
      if (report?.phase === 'BOOT') {
        const importOutcome = report.boot?.importOutcome;
        const diagnosticOutcomes = new Set(['resolved','syntax','tdz','missing-export','type','module-fetch','other']);
        if (diagnosticOutcomes.has(importOutcome)) {
          const outcomeCode = importOutcome.replace('-', '_').toUpperCase();
          const index = Number.isInteger(report.boot?.importProfileIndex) && report.boot.importProfileIndex >= 0 &&
            report.boot.importProfileIndex < profile.files.length ? report.boot.importProfileIndex : -1;
          const failures = report.boot?.retrievalFailures;
          const count = Number.isInteger(failures?.committedPath404) && failures.committedPath404 >= 0
            ? Math.min(failures.committedPath404, 999) : 0;
          const failedPathIndex = index >= 0 ? index : Number.isInteger(failures?.firstProfileIndex) &&
            failures.firstProfileIndex >= 0 && failures.firstProfileIndex < profile.files.length ? failures.firstProfileIndex : -1;
          safePhase = `FIXTURE_BOOT_IMPORT_${outcomeCode}_P${failedPathIndex < 0 ? 'M1' : failedPathIndex}_R404N${count}`;
        }
        else if (report.boot?.syntaxErrorObserved === true) safePhase = 'FIXTURE_BOOT_SYNTAX';
        else if (report.boot?.tdzObserved === true) safePhase = 'FIXTURE_BOOT_TDZ';
        else if (report.boot?.referenceErrorObserved === true) safePhase = 'FIXTURE_BOOT_REFERENCE';
        else if (report.boot?.typeErrorObserved === true) safePhase = 'FIXTURE_BOOT_TYPE';
        else if (report.boot?.moduleErrorObserved === true) {
          safePhase = {
            entry: 'FIXTURE_BOOT_MODULE_ENTRY', silicon: 'FIXTURE_BOOT_MODULE_SILICON',
            transport: 'FIXTURE_BOOT_MODULE_TRANSPORT', worker: 'FIXTURE_BOOT_MODULE_WORKER',
            other: 'FIXTURE_BOOT_MODULE_OTHER'
          }[report.boot?.moduleGroup] ?? 'FIXTURE_BOOT_MODULE_OTHER';
        }
        else if (report.boot?.resourceErrorObserved === true) safePhase = 'FIXTURE_BOOT_RESOURCE';
        else if (report.boot?.rejectionObserved === true) safePhase = 'FIXTURE_BOOT_REJECTION';
        else if (report.boot?.panelPresent !== true) safePhase = 'FIXTURE_BOOT_PANEL';
        else if (report.boot?.inspectPresent !== true) safePhase = 'FIXTURE_BOOT_CONTROL';
        else safePhase = 'FIXTURE_BOOT_UNKNOWN';
      }
      phase = safePhase;
      check(false, 'FIXTURE_REPORT');
    }
    check(report.ok === true && report.checks >= 10 && report.projectControls && report.staleSuppressed && report.cancelled && Array.isArray(report.rows) && report.transportReset === true, 'FIXTURE');
    phase = 'PARITY';
    check(JSON.stringify(report.rows) === JSON.stringify(native), 'BROWSER_NATIVE_PARITY');
    check(JSON.stringify(report.transport) === JSON.stringify(transport), 'TRANSPORT_BROWSER_PARITY');
    result = { sourceCommit: expected, profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256,
      checks: report.checks, directions: native.length, transport: true, buildFiles: built.files };
  } finally {
    clearTimeout(timer);
    if (browser?.pid) {
      try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
      catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
      if (browser.exitCode === null && browser.signalCode === null) await new Promise(done => {
        const limit = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(limit); done(); });
      });
      cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
    }
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(done => { const limit = setTimeout(done, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); done(); }); });
    }
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'silicon-cubic-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
    if (result) phase = 'CLEANUP';
    check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP');
  }
  return result;
}
try {
  const result = await main();
  check(/^[a-f0-9]{40}$/.test(result.sourceCommit) && /^[a-f0-9]{64}$/.test(result.profileSHA256) &&
    /^[a-f0-9]{64}$/.test(result.buildManifestSHA256), 'OUTPUT');
  console.log('SILICON_CUBIC_CONSUMERS_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.directions, result.buildFiles].join(','));
} catch {
  const importDiagnosticPhase = /^FIXTURE_BOOT_IMPORT_(RESOLVED|SYNTAX|TDZ|MISSING_EXPORT|TYPE|MODULE_FETCH|OTHER)_P(?:M1|[0-9]{1,3})_R404N[0-9]{1,3}$/.test(phase);
  console.log('SILICON_CUBIC_CONSUMERS_PHASE_' + (phases.has(phase) || importDiagnosticPhase ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
