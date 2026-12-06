import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectLammpsRuntimeImportClosure } from './lammps-runtime-import-closure.mjs';
import { sourceMetadata } from './inspect-lammps-async-transport.mjs';
import { expectedFloat32InputSeparation, positionsFromSnapshot } from '../solver-pipeline/lammps-runtime/site/position-transport.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = relative => readFileSync(path.join(root, relative), 'utf8');
const workflow = read('.github/workflows/lammps-browser-pilot.yml');
const manifest = JSON.parse(read('solver-pipeline/lammps-runtime/package.json'));
const lock = JSON.parse(read('solver-pipeline/lammps-runtime/package-lock.json'));
const rootLock = JSON.parse(read('package-lock.json'));
const stager = read('scripts/stage-lammps-browser-pilot.mjs');
const closurePolicy = read('scripts/lammps-runtime-import-closure.mjs');
const checker = read('scripts/check-lammps-browser-pilot.mjs');
const inspector = read('scripts/inspect-lammps-async-transport.mjs');
const page = read('solver-pipeline/lammps-runtime/site/index.html');
const pilot = read('solver-pipeline/lammps-runtime/site/pilot.mjs');

test('private LAMMPS runtime is exact pinned package with one direct dependency', () => {
  assert.equal(manifest.name, '@crystal/lammps-browser-pilot');
  assert.equal(manifest.private, true);
  assert.deepEqual(manifest.dependencies, { 'lammps.js': '1.6.2' });
  assert.equal(manifest.scripts, undefined);
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(Object.keys(lock.packages).length, 2);
  assert.equal(lock.packages['node_modules/lammps.js'].resolved, 'https://registry.npmjs.org/lammps.js/-/lammps.js-1.6.2.tgz');
  assert.equal(lock.packages['node_modules/lammps.js'].integrity,
    'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==');
  assert.equal(rootLock.packages['node_modules/3dmol'].version, '3.0.0');
  assert.equal(rootLock.packages['node_modules/3dmol'].integrity,
    'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==');
});

test('workflow is gated, read-only, hosted Ubuntu 24.04 and uploads bounded evidence only', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.match(workflow, /github\.repository == 'wowo515151\/crystal-developer'/u);
  assert.match(workflow, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /permissions:\s+contents: read/u);
  assert.match(workflow, /node-version: '24\.22\.3'/u);
  assert.match(workflow, /npm ci --ignore-scripts --no-audit --no-fund/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /inspect_callback_transport:[\s\S]*type: boolean/u);
  assert.match(workflow, /INSPECT_CALLBACK_TRANSPORT: \$\{\{ inputs\.inspect_callback_transport \}\}/u);
  assert.match(workflow, /Inspect pinned callback transport without evaluating acquired code/u);
  assert.match(workflow, /inputs\.inspect_callback_transport != true/u);
  assert.match(workflow, /Install existing browser harness dependencies without hooks\n\s+if: inputs\.inspect_callback_transport != true/u);
  assert.match(workflow, /Stage the private same-origin serial runtime and notices\n\s+if: inputs\.inspect_callback_transport != true/u);
  assert.doesNotMatch(workflow, /pages\/deploy|deploy-pages|contents: write/u);
  assert.match(workflow, /lammps-lj-pair\.json/u);
  assert.match(workflow, /lammps-lj-pair\.png/u);
  const artifactStep = workflow.split('name: Retain bounded JSON and PNG evidence only')[1] ?? '';
  assert.doesNotMatch(artifactStep, /node_modules|\/site\//u);
  assert.match(artifactStep, /evidence\/lammps-lj-pair\.json/u);
  assert.match(artifactStep, /evidence\/images\/lammps-lj-pair\.png/u);
  assert.match(artifactStep, /lammps-callback-transport-\$\{\{ github\.run_id \}\}/u);
  assert.doesNotMatch(artifactStep, /node_modules|\.source|\/site\//u);
});

test('stager checks hosted identity before it copies the smallest locked assets', () => {
  assert.ok(stager.indexOf('assertHostedEnvironment();') < stager.indexOf('writeFileSync(destination, bytes'));
  assert.match(closurePolicy, /entries = \['client\.js', 'worker\.js', 'cpp\/lammps\.js'\]/u);
  assert.match(stager, /expectedViewerIntegrity/u);
  assert.match(stager, /is licensed under a BSD-3-Clause license/iu);
  assert.match(stager, /assert\.ok\(!existsSync\(site\), 'private pilot site directory must not pre-exist'/u);
  assert.doesNotMatch(stager, /assert\.ok\(!existsSync\(siteParent\)/u);
  assert.match(stager, /inspectLammpsRuntimeImportClosure/u);
  assert.match(closurePolicy, /explicitly selects serial/u);
  assert.match(closurePolicy, /node-builtin', platform: 'node-only'/u);
  assert.match(closurePolicy, /unknown dynamic LAMMPS variant\/browser asset is refused/u);
  assert.match(closurePolicy, /unselected LAMMPS variant is a static import/u);
  assert.match(stager, /lammps-runtime-imports\.json/u);
  assert.match(stager, /GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/u);
  assert.match(stager, /MIT metadata conflict recorded/u);
});

test('bounded import closure follows nested client and worker helpers and selects only serial runtime', () => {
  const sources = new Map([
    ['client.js', `import { start } from './worker-client.js';\nconst nodeOnly = () => import('node:module');\nconst serial = () => import('./cpp/lammps.js');\nconst kokkos = () => import('./cpp/lammps-kokkos.js');\nconst atomify = () => import('./cpp/lammps-atomify.js');\n`],
    ['worker.js', `import './worker-client.js';\n`],
    ['worker-client.js', `import { dispatch } from './helpers/dispatch.js';\n`],
    ['helpers/dispatch.js', `export const dispatch = () => {};\n`],
    ['cpp/lammps.js', `export const serial = true;\n`],
  ].map(([name, text]) => [name, Buffer.from(text)]));
  const readPaths = [];
  const closure = inspectLammpsRuntimeImportClosure({
    readModule(name) {
      readPaths.push(name);
      assert.ok(sources.has(name), `unexpected package module requested: ${name}`);
      return sources.get(name);
    },
  });
  assert.deepEqual(new Set(closure.files.map(file => file.path)), new Set([
    'engine/client.js', 'engine/worker.js', 'engine/worker-client.js', 'engine/helpers/dispatch.js', 'engine/cpp/lammps.js',
  ]));
  assert.ok(readPaths.includes('worker-client.js'));
  assert.ok(closure.staticEdges.some(edge => edge.from === 'worker-client.js' && edge.resolved === 'helpers/dispatch.js'));
  assert.deepEqual(closure.dynamicImports.filter(edge => edge.kind === 'browser-variant').map(edge => [edge.resolved, edge.selected]), [
    ['cpp/lammps.js', true], ['cpp/lammps-kokkos.js', false], ['cpp/lammps-atomify.js', false],
  ]);
  assert.deepEqual(closure.dynamicImports.filter(edge => edge.kind === 'node-builtin').map(edge => [edge.specifier, edge.platform, edge.selected]), [
    ['node:module', 'node-only', false],
  ]);
  assert.ok(!readPaths.some(name => /kokkos|atomify/iu.test(name)));
});

test('import closure rejects missing, traversing, bare static, and unknown relative dynamic assets', () => {
  const make = client => new Map([
    ['client.js', Buffer.from(client)],
    ['worker.js', Buffer.from('export {};')],
    ['cpp/lammps.js', Buffer.from('export {};')],
  ]);
  const inspect = sources => inspectLammpsRuntimeImportClosure({ readModule: name => sources.get(name) ?? Buffer.alloc(0) });
  assert.throws(() => inspect(make(`import './missing.js';`)), /missing\/empty pinned LAMMPS module/u);
  assert.throws(() => inspect(make(`import '../outside.js';`)), /stay inside pinned dist/u);
  assert.throws(() => inspect(make(`import 'bare-package';`)), /package-relative/u);
  assert.throws(() => inspect(make(`const optional = () => import('./unlisted.js');`)), /unknown dynamic LAMMPS variant/u);
});

test('pilot UI uses JSON-only bounded parameters, generated commands and same-origin worker CSP', () => {
  assert.match(page, /default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:/u);
  assert.match(page, /connect-src 'self'/u);
  assert.doesNotMatch(page, /https?:\/\//u);
  assert.match(pilot, /Object\.keys\(value\)\.length !== allowed\.length/u);
  assert.match(pilot, /maxIterations > 5000/u);
  assert.match(pilot, /new Worker\(new URL\('\.\/engine\/worker\.js'/u);
  assert.match(pilot, /LammpsClient\.create\([\s\S]*\{ worker, variant: 'serial' \}\)/u);
  assert.match(pilot, /runScriptAsync/u);
  assert.match(pilot, /thermo_style custom step pe c_cpe/u);
  assert.match(pilot, /computeScalars: \['cpe'\]/u);
  assert.match(pilot, /engineScript\(request, 'run 4'\)/u);
  assert.match(pilot, /return \[\s*'units lj'/u, 'each run has a fresh client, so the generated script must not clear away the installed callback fix');
  assert.match(page, /#viewer\{position:relative;box-sizing:border-box;width:100%;max-width:100%;height:420px;overflow:hidden/u);
  assert.match(checker, /assertViewerPanelLayout\(layout\)/u);
  assert.match(checker, /viewer-canvas-contained-in-panel/u);
  assert.match(pilot, /snapshotKeys=/u);
  assert.match(pilot, /computeScalarKeys=/u);
  assert.match(pilot, /stopRun\(\)/u);
  assert.match(pilot, /Worker-mode create\(\) resolves readiness/u);
  assert.doesNotMatch(pilot, /token\.client\.start\(\)/u);
  assert.equal((pilot.match(/await token\.client\.syncParticles\(\{ copy: true \}\)/gu) ?? []).length, 2);
  assert.match(stager, /'position-transport\.mjs'/u);
  assert.match(pilot, /coordinateTransport/u);
  assert.match(pilot, /expectedFloat32InputSeparation/u);
  assert.match(pilot, /window\.LammpsPilot/u);
  assert.doesNotMatch(pilot, /eval\s*\(|new Function\s*\(/u);
  assert.doesNotMatch(pilot, /fetch\s*\(|XMLHttpRequest/u);
});

test('exported coordinate oracle follows Float32 transport for non-binary inputs', () => {
  for (const distance of [1.4, 1.37]) {
    const rounded = [Math.fround(4), Math.fround(5), Math.fround(5),
      Math.fround(4 + distance), Math.fround(5), Math.fround(5)];
    const snapshot = { count: 2, positions: new Float32Array(rounded) };
    const decoded = positionsFromSnapshot(snapshot);
    const measured = Math.hypot(...decoded.coordinates[0].map((value, index) => value - decoded.coordinates[1][index]));
    const expected = Math.hypot(rounded[0] - rounded[3], rounded[1] - rounded[4], rounded[2] - rounded[5]);
    assert.equal(decoded.transport.constructor, 'Float32Array');
    assert.equal(decoded.transport.bytesPerElement, 4);
    assert.equal(expectedFloat32InputSeparation(distance), expected);
    assert.ok(Math.abs(measured - expected) <= 1e-10);
    assert.notEqual(expected, distance, 'fixture must exercise transport rounding');
  }
  assert.throws(() => positionsFromSnapshot({ count: 2, positions: new Float64Array(6) }), /Float64Array.*expected Float32Array/u);
});

test('checker binds analytic pair equation and allows only the finite JSON/PNG artifact names', () => {
  assert.match(checker, /expectedInitialEnergy/u);
  assert.match(checker, /expectedMinimumSeparation/u);
  assert.match(checker, /human-script-energy-and-coordinate-parity/u);
  assert.match(checker, /changed-json-input-reaches-engine/u);
  assert.match(checker, /bounded-worker-cancel-stops-long-run/u);
  assert.match(checker, /same-origin-3dmol-geometry-rendered/u);
  assert.match(checker, /sceneInkMetrics/u);
  assert.match(checker, /worker-client\.js/u);
  assert.match(checker, /runtimeInventory\.stagedModules/u);
  assert.match(checker, /known Node built-ins may be recorded/u);
  assert.match(checker, /unselected KOKKOS\/Atomify variants must never load/u);
  const mainSection = checker.slice(checker.indexOf('async function main()'));
  assert.ok(mainSection.indexOf('validateHostedIdentity({ preflight })') < mainSection.indexOf('mkdirSync(evidenceDir, { recursive: true })'));
  assert.match(checker, /lammps-lj-pair\.png/u);
  assert.match(checker, /docs\.lammps\.org\/pair_lj\.html/u);
  assert.match(checker, /no production deployment or public distribution acceptance/iu);
});

test('callback transport inspection is pinned, inert, bounded, and emits metadata only', () => {
  assert.match(inspector, /lammps\.js@1\.6\.2/u);
  assert.match(inspector, /c6e5499716c87ba688d60e9b90edbc49d5fb748c/u);
  assert.match(inspector, /dist\/worker-client\.js/u);
  assert.match(inspector, /dist\/worker\.js/u);
  assert.match(inspector, /dist\/input-script\.js/u);
  assert.match(inspector, /executedUpstreamSource: false/u);
  assert.match(inspector, /evaluatedUpstreamSource: false/u);
  assert.match(inspector, /maxFileBytes = 1024 \* 1024/u);
  assert.match(inspector, /maxTotalBytes = 4 \* 1024 \* 1024/u);
  assert.doesNotMatch(inspector, /\beval\s*\(|new Function\s*\(|\bfetch\s*\(|child_process|execFile|spawn\(/u);
  assert.match(inspector, /postMessageObjectFields/u);
  assert.match(inspector, /runScriptAsyncBodyMarkersInFirstOccurrenceOrder/u);
  assert.match(inspector, /writeFileSync\(reportPath/u);
  const synthetic = sourceMetadata(`
    async runScriptAsync(script, callback, options = { every: 1, computeScalars: [] }) {
      const fixedCommand = 'clear';
      this.registerStepCallback(callback);
      this.worker.postMessage({ type: 'RUN_SCRIPT', id: requestId, script, options });
      return this.runScript(script);
    }
    function registerStepCallback(callback) { return callback; }
    function receive(event) { const data = event.data; return data.type; }
  `);
  assert.deepEqual(synthetic.signatures.runScriptAsync, ['script,callback,options']);
  assert.deepEqual(synthetic.recognizedOptionKeys.sort(), ['computeScalars', 'every']);
  assert.deepEqual(synthetic.postMessageObjectFields, ['type', 'id', 'script', 'options']);
  assert.deepEqual(synthetic.inboundMessageFields, ['type']);
  assert.deepEqual(synthetic.literalMessageTypes, ['RUN_SCRIPT']);
  assert.deepEqual(synthetic.runScriptAsyncBodyMarkersInFirstOccurrenceOrder.slice(0, 4), ['clear', 'callback', 'postMessage', 'script']);
  assert.deepEqual(synthetic.runScriptAsyncCallNameSequence, ['this.registerStepCallback', 'worker.postMessage', 'this.runScript']);
  assert.deepEqual(synthetic.staticallyVisibleCallbackInstallerMethodNames, ['registerStepCallback']);
  assert.deepEqual(synthetic.fixedCommandVerbs, ['clear']);
  assert.equal(synthetic.heuristic, true);
  assert.equal(synthetic.truncatedOrUnknown.noRunScriptAsyncBodyFound, false);
});
