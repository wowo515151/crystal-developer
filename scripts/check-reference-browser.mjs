import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
import { assertReleaseBinding } from './release-binding.mjs';
import { hostMethods } from '../apps/headless/src/automation-profile.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const copy = value => JSON.parse(JSON.stringify(value));
const safeCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : 'UNCLASSIFIED';
const files = ['scripts/check-reference-browser.mjs', 'docs/reference-browser.md', '.github/workflows/reference-browser.yml',
  'tests/reference-extension/browser-input.json', 'tests/reference-extension/study.ts', 'apps/web/headless/main.ts',
  'apps/headless/src/automation.ts', 'apps/headless/src/workbench-session.ts', 'apps/headless/src/r1-workbench.ts',
  'apps/headless/src/r1-bootstrap.ts', 'apps/headless/src/r1-native.ts', 'apps/headless/src/r1-runtime.worker.ts',
  'apps/headless/src/project-manifest.ts', 'apps/headless/src/result-export.ts', 'packages/data/src/catalogue.ts',
  'packages/data/src/reference-extension.ts', 'packages/data/src/property-reference.ts', 'packages/data/src/planning-reference-audit.ts',
  'reference-pipeline/adopted-pins.json', 'reference-pipeline/facts.json', 'reference-pipeline/planning-assumptions.json',
  'literature-pipeline/adopted-pin.json', 'literature-pipeline/facts.json',
  'data-packs-fixture/catalogue.ts', 'tests/r1-real/audit.mjs',
  'packages/data/published-packs.json', 'apps/web/public/data-packs/index.json', 'packages/contracts/generated/manifest.json',
  'scripts/build-release.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'scripts/release-modules.mjs', 'package-lock.json'];
const report = {
  schema: 1, kind: 'adopted-reference-actual-browser-worker-public-facade', state: 'running', engine: 'chromium',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), checks: [], cleanupFailures: [],
  limitations: [
    'Chromium baseline on the exact single production-profile candidate dist, served over isolated loopback HTTPS with an ephemeral selfsigned fixture certificate. Not actual Pages/public-PKI, multi-engine, physical-device or deployment acceptance.',
    'Production R1 native flags and HTTPS guard remain unchanged; only this fixture browser context trusts the test certificate.',
    'Scientific requests use the installed public window.crystalDeveloper facade and actual shared compiler/native Worker. No hidden native science hooks, source stubs, mocked broker answers or response interception.',
    'Historical raw observations travel in describe JSON; frozen v1 typed rows stay explicitly unsupported/partial. Nominal audit values remain agent-selected assumptions, not source quantities, accepted production or financial rankability.',
    'Browser scientific/project/source/emission/export bodies are inspected only in hosted memory. Evidence contains closed states/counts/codes/paths/versions/hashes and safe diagnostic positions only.',
  ],
};
let phase = 'hosted-policy';
function save() {
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024);
  mkdirSync('reference-browser-evidence', { recursive: true }); writeFileSync('reference-browser-evidence/report.json', text);
}
function pass(name, observation = {}) { report.checks.push({ name, state: 'passed', observation }); save(); }
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
async function drained(page) {
  const deadline = Date.now() + 10000;
  while (page.workers().length && Date.now() < deadline) await page.waitForTimeout(25);
  assert.equal(page.workers().length, 0);
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.argv.length, 2); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); save();
  phase = 'strict-actual-browser-worker-and-study';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    baseUrl: process.cwd(), paths: { '@crystal/sdk': ['packages/sdk/generated/crystal.d.ts'],
      ...Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) } };
  report.typeDiagnostics = []; report.typeDiagnosticCount = 0;
  for (const config of [
    { name: 'headless-entry', roots: ['apps/web/headless/main.ts'], types: ['vite/client'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-native-worker', roots: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    { name: 'generated-sdk-study', roots: ['tests/reference-extension/study.ts'], types: [], lib: ['lib.es2022.d.ts'] },
  ]) {
    const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram(config.roots, { ...common, types: config.types, lib: config.lib }));
    report.typeDiagnosticCount += diagnostics.length;
    report.typeDiagnostics.push(...diagnostics.slice(0, 64).map(item => {
      const file = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { program: config.name, code: item.code, ...(file && !file.startsWith('../') && /^[A-Za-z0-9_@./+-]{1,512}$/.test(file) ? { file } : {}),
        ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    }));
  }
  save(); assert.equal(report.typeDiagnosticCount, 0); pass('strict-actual-entry-worker-and-generated-study');
  phase = 'single-production-build-and-adopted-source-bindings';
  const build = read('release-evidence/report.json'), releaseBytes = readFileSync('dist/release.json'), inventoryBytes = readFileSync('dist/asset-inventory.json');
  const { release, inventory } = assertReleaseBinding({ releaseBytes, inventoryBytes }, {
    repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, releaseId: build.releaseId,
    releaseSHA256: build.releaseSHA256, inventorySHA256: build.inventorySHA256, lockSHA256: sha(readFileSync('package-lock.json')),
    base: '/crystal-developer/', toolchain: build.toolchain,
  });
  assert.equal(build.state, 'packaged-awaiting-existing-artifact-tests');
  const buildInputsBytes = readFileSync('dist/release-inputs.json'); assert.equal(sha(buildInputsBytes), release.inputs.sha256);
  const buildInputs = JSON.parse(buildInputsBytes); assert.equal(buildInputs.build.builds, 1);
  assert.equal(buildInputs.build.nativeProfile.r1Enabled, true); assert.equal(buildInputs.build.nativeProfile.allowLoopbackTestOrigin, false);
  const moduleBytes = readFileSync('dist/' + release.moduleInventory.path), modules = JSON.parse(moduleBytes);
  assert.equal(sha(moduleBytes), release.moduleInventory.sha256); assert.equal(modules.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(modules.kind, 'production-release-module-inventory'); assert.equal(modules.releaseId, release.releaseId);
  assert.equal(inventory.files.find(file => file.path === release.moduleInventory.path).sha256, sha(moduleBytes));
  const sourceIndexBytes = readFileSync('packages/data/published-packs.json'), sourceIndex = JSON.parse(sourceIndexBytes);
  assert.equal(sha(sourceIndexBytes), sha(readFileSync('dist/data-packs/index.json')));
  const selectedPacks = sourceIndex.packs.map(({ id, version, manifestSHA256 }) => ({ id, version, manifestSHA256 }));
  assert.equal(selectedPacks.length, 2);
  const real = sourceIndex.packs.find(pack => pack.content === 'real'); assert.ok(real);
  const manifestPath = 'data-packs/' + real.basePath + real.manifestPath, manifestBytes = readFileSync('dist/' + manifestPath), manifest = JSON.parse(manifestBytes);
  assert.equal(sha(manifestBytes), real.manifestSHA256); assert.equal(manifest.shards.reduce((sum, shard) => sum + shard.records, 0), 158);
  assert.ok(manifest.sources.some(source => source.id === 'reference:alumina-melting:jres071A038'));
  const rawProperties = manifest.shards.filter(shard => shard.kind === 'properties').flatMap(shard => {
    const bytes = readFileSync('dist/data-packs/' + real.basePath + shard.path); assert.equal(sha(bytes), shard.sha256); return JSON.parse(bytes);
  });
  const historical = rawProperties.find(record => record.id === 'reference:nbs1967:melting:vacuum-tungsten'); assert.ok(historical);
  report.productionBinding = { releaseId: release.releaseId, releaseSHA256: sha(releaseBytes), inventorySHA256: sha(inventoryBytes),
    moduleInventorySHA256: sha(moduleBytes), builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false,
    sourceIndexSHA256: sha(sourceIndexBytes), realManifestSHA256: real.manifestSHA256, realRecords: 158 };
  pass('exact-single-production-dist-and-adopted158-source-index');
  phase = 'actual-chromium-public-facade';
  await withHostedBrowser({ dist: 'dist', port: 4207, existingArtifact: true, secureFixture: true, report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const actual = report.assets.filter(file => file.path !== 'asset-inventory.json').map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((a, b) => a.path.localeCompare(b.path, 'en'));
    assert.deepEqual(actual, inventory.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((a, b) => a.path.localeCompare(b.path, 'en')));
    const page = await context.newPage(), base = new URL(url), receipts = new Map(), captures = [], captureFailures = [], workers = new Set();
    page.setDefaultTimeout(60000);
    page.on('worker', worker => { workers.add(worker.url()); });
    await page.addInitScript(() => { window.__referenceCSP = []; window.addEventListener('securitypolicyviolation', event => window.__referenceCSP.push({ directive: event.effectiveDirective })); });
    page.on('response', response => {
      const address = new URL(response.url());
      if (address.origin !== base.origin || !address.pathname.startsWith(base.pathname)) return;
      const relative = decodeURIComponent(address.pathname.slice(base.pathname.length));
      if (!/\.(?:js|wasm|css|json)$/.test(relative)) return;
      const expected = inventory.files.find(file => file.path === relative); if (!expected) return;
      const capture = (async () => {
        const bytes = await response.body(); assert.equal(response.status(), 200); assert.equal(bytes.length, expected.bytes); assert.equal(sha(bytes), expected.sha256);
        receipts.set(relative, { path: relative, bytes: bytes.length, sha256: sha(bytes) });
      })().catch(error => captureFailures.push(browserErrorMetadata(error)));
      captures.push(capture);
    });
    async function api(method, arguments_ = {}) {
      assert.ok(hostMethods.includes(method)); phase = 'facade-' + method.toLowerCase();
      const result = await page.evaluate(async ({ method, arguments_ }) => {
        try { return { ok: true, value: await window.crystalDeveloper[method](arguments_) }; }
        catch (error) { return { ok: false, code: error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED' }; }
      }, { method, arguments_ });
      if (!result.ok) throw Object.assign(new Error(), { code: safeCode(result.code) });
      return result.value;
    }
    async function jsonArtifact(summary) {
      let text = '', offset = 0, chunks = 0;
      for (;;) {
        const part = await api('readArtifact', { runId: summary.runId, artifactId: summary.id, offset, limit: 1000 });
        const chunk = part.rows[0]; assert.equal(chunk.format, 'json-text'); assert.equal(typeof chunk.text, 'string');
        text += chunk.text; assert.ok(++chunks <= 2200 && Buffer.byteLength(text) <= 2097152);
        if (!part.truncated) return { value: JSON.parse(text), sha256: sha(text), bytes: Buffer.byteLength(text), chunks };
        assert.ok(chunk.nextOffset > offset); offset = chunk.nextOffset;
      }
    }
    try {
      phase = 'headless-facade-ready'; await page.goto(url + 'headless/');
      await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready' && Boolean(window.crystalDeveloper));
      const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
      assert.ok(csp.includes("worker-src 'self'") && csp.includes("connect-src 'self'") && !csp.includes("'unsafe-eval'"));
      const capabilities = await api('getCapabilities');
      for (const method of ['setInputs', 'validate', 'submitRun', 'readArtifact', 'exportResult', 'exportProject', 'importProject']) assert.ok(capabilities.methods.includes(method));
      pass('actual-chromium-native-facade-and-unchanged-csp');
      const initial = await api('getInputs'), next = copy(initial.inputs);
      next.costScenarios['hp1-unpriced'] = read('tests/reference-extension/browser-input.json');
      const input = await api('setInputs', { expectedRevision: initial.revision, inputs: next });
      assert.equal(input.hash, sha(JSON.stringify(next))); assert.deepEqual(input.inputs.costScenarios.baseline, initial.inputs.costScenarios.baseline);
      const study = readFileSync('tests/reference-extension/study.ts', 'utf8'), oldSource = await api('getSource');
      const source = await api('setSource', { expectedRevision: oldSource.revision, source: study }); assert.equal(source.hash, sha(study));
      const validation = await api('validate', { sourceRevision: source.revision, inputRevision: input.revision }); assert.equal(validation.accepted, true);
      const queued = await api('submitRun', { sourceRevision: source.revision, inputRevision: input.revision, idempotencyKey: 'reference-browser:' + process.env.GITHUB_RUN_ID, mode: 'headless' });
      let terminal;
      for (let poll = 0; poll < 2400; poll++) {
        terminal = await api('getRun', { runId: queued.runId });
        if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break;
        await page.waitForTimeout(50);
      }
      report.terminal = { state: terminal.state, code: terminal.terminalReason ? safeCode(terminal.terminalReason.code) : null,
        sourceHash: terminal.sourceHash, inputHash: terminal.inputHash, artifactCount: terminal.artifacts.length };
      save(); assert.equal(terminal.state, 'succeeded'); assert.equal(terminal.sourceHash, source.hash); assert.equal(terminal.inputHash, input.hash);
      assert.equal(terminal.sourceRevision, source.revision); assert.equal(terminal.inputRevision, input.revision);
      pass('public-cas-input-source-validate-submit-actual-worker-terminal');
      const resultSummary = await api('exportResult', { kind: 'run', runId: queued.runId, format: 'json' });
      const staged = await jsonArtifact(resultSummary), transfer = staged.value;
      assert.equal(transfer.format, 'crystal-result-text'); assert.equal(sha(transfer.text), transfer.sha256); assert.equal(Buffer.byteLength(transfer.text), transfer.bytes);
      const exported = JSON.parse(transfer.text), run = exported.run;
      assert.equal(exported.format, 'crystal-results'); assert.equal(run.source.source, study); assert.equal(run.source.hash, source.hash);
      assert.equal(run.input.hash, input.hash); assert.deepEqual(run.input.inputs, input.inputs); assert.equal(run.manifest.inputHash, input.hash);
      assert.deepEqual(run.source, source); assert.deepEqual(run.input, input);
      assert.deepEqual(run.packs, selectedPacks); assert.deepEqual(run.manifest.packs, selectedPacks);
      assert.equal(run.manifest.coverage.catalogues.length, 1); assert.equal(run.manifest.coverage.catalogues[0].manifestSHA256, real.manifestSHA256);
      assert.equal(run.manifest.coverage.coveragePartial, true); assert.equal(run.manifest.coverage.executionPartial, false);
      const artifact = name => { const selected = exported.artifacts.filter(item => item.summary.name === name); assert.equal(selected.length, 1); return selected[0]; };
      const description = artifact('reference-description').value, selection = artifact('reference-selection').value;
      assert.equal(description.propertyReferences.length, 1); assert.equal(description.planningReferenceAudits.length, 1);
      assert.equal(canonical(description.propertyReferences[0].record), canonical(historical));
      assert.equal(canonical(description.propertyReferences[0].reported), canonical(read('reference-pipeline/facts.json').records.find(record => record.id === 'reference:alumina:vacuum-tungsten-melting-1967')));
      assert.equal(canonical(description.propertyReferences[0].source), canonical(historical.provenance.sources[0]));
      assert.deepEqual(description.propertyReferences[0].pressureDerivation.input, { value: '6.5e-5', unit: 'Torr', qualifier: 'approximate' });
      assert.equal(description.propertyReferences[0].reported.reported.temperatureScale, 'IPTS-1948');
      const audit = description.planningReferenceAudits[0];
      const assumptions = read('reference-pipeline/planning-assumptions.json');
      assert.equal(canonical(audit.assumptions), canonical(assumptions)); assert.equal(audit.assumptionsCanonicalSHA256, sha(canonical(assumptions)));
      assert.deepEqual(audit.molarMasses.map(model => model.value), assumptions.molarMasses.map(model => model.value));
      const hpPin = read('literature-pipeline/adopted-pin.json');
      assert.equal(audit.sourceSnapshotSHA256, hpPin.source.sha256); assert.equal(audit.sourceFactsSHA256, hpPin.facts.sha256);
      const sourceRecipe = manifest.shards.filter(shard => shard.kind === 'recipes').flatMap(shard => JSON.parse(readFileSync('dist/data-packs/' + real.basePath + shard.path, 'utf8')))
        .find(record => record.id === 'literature:ma14247674:reference:hp1');
      assert.ok(sourceRecipe); assert.equal(canonical(audit.sourceReported), canonical(sourceRecipe.reported));
      assert.equal(audit.cost.knownSubtotal, '0.912840385'); assert.equal(audit.independent.nominalProductKg, '0.142264077');
      const formed = audit.streams.filter(stream => stream.category === 'formed'); assert.equal(formed.length, 1);
      assert.equal(formed[0].amount.value, '1'); assert.equal(formed[0].mass.value, '142264077/1000000000');
      assert.equal(audit.massBalances.length, 1); assert.equal(audit.massBalances[0].chargedKg, '142264077/1000000000');
      assert.equal(audit.massBalances[0].accountedKg, '142264077/1000000000'); assert.equal(audit.massBalances[0].residualKg, '0');
      assert.ok(audit.cost.actualFlowEvaluations >= 2); assert.equal(audit.cost.financiallyRankable, false);
      for (const key of ['acceptedMassKg', 'batchCost', 'costPerKgAccepted']) assert.equal(audit.cost[key].status, 'unknown');
      assert.equal(audit.cost.categories.length, 14); assert.ok(audit.cost.categories.every(category => category.cost === null));
      for (const key of ['capacity', 'productQuality', 'acceptedQuantity', 'phase', 'form']) assert.equal(audit.processAssessment.checks[key].status, 'unknown');
      assert.ok(audit.withdrawals.every(target => target.withdrawals.length === 0));
      for (const key of ['scenarioHash', 'sourceFlowHash', 'contextHash', 'projectedFlowHash', 'flowResultHash', 'outputHash']) assert.match(audit.cost[key], /^[a-f0-9]{64}$/);
      assert.equal(selection.unknownMaterials, 1); assert.equal(selection.matchedMaterials, 0);
      assert.deepEqual(selection.subjectIds, [historical.subject.id]); assert.equal(selection.propertyCoverage.status, 'partial');
      assert.ok(selection.propertyCoverage.reasons.length > 0); assert.equal(selection.selectedProperties, 0); assert.equal(selection.unknownTypedProperties, 0);
      assert.ok(selection.diagnostics.some(diagnostic => diagnostic.code === 'PROPERTY_WIRE_UNIT_UNSUPPORTED' && diagnostic.evidenceIds.includes(historical.id)));
      assert.equal(artifact('reference-typed-selected').value.length, 0); assert.equal(artifact('reference-typed-unknown').value.length, 0);
      assert.equal(artifact('reference-unknown-subjects').value[0].subject.id, historical.subject.id);
      assert.equal(selection.view.renderStatus, 'not_requested');
      assert.equal(exported.artifacts.find(item => item.summary.id === selection.view.descriptorArtifactId).value.renderStatus, 'not_requested');
      pass('full-raw-source-audit-and-explicit-v1-wire-diagnostic-through-real-worker', { sourceHash: source.hash, inputHash: input.hash,
        manifestSHA256: real.manifestSHA256, resultTransportSHA256: staged.sha256, resultBytes: transfer.bytes, artifacts: exported.artifacts.length });
      const projectSummary = await api('exportProject'), projectExport = await jsonArtifact(projectSummary), envelope = projectExport.value;
      assert.equal(envelope.format, 'crystal-project-text'); assert.equal(sha(envelope.text), envelope.sha256); assert.equal(Buffer.byteLength(envelope.text), envelope.bytes);
      const project = JSON.parse(envelope.text), saved = project.runs.find(item => item.runId === queued.runId); assert.ok(saved);
      assert.equal(saved.source.hash, source.hash); assert.equal(saved.input.hash, input.hash); assert.equal(saved.manifest.inputHash, input.hash);
      assert.deepEqual(saved.source, source); assert.deepEqual(saved.input, input);
      assert.deepEqual(saved.packs, selectedPacks); assert.deepEqual(saved.manifest.packs, selectedPacks);
      assert.equal(sha(saved.emittedJavaScript), saved.manifest.emittedHash); assert.equal(saved.manifest.scenarios.length, 1);
      assert.equal(saved.manifest.scenarios[0].inputHash, sha(JSON.stringify(input.inputs.costScenarios['hp1-unpriced'])));
      assert.equal(saved.manifest.scenarios[0].normalizedHash, selection.scenario.hash);
      const beforeImportWorkers = workers.size, imported = await api('importProject', { data: envelope });
      assert.equal(imported.executed, false); assert.equal(imported.activeProjectUnchanged, true); assert.equal(imported.transferSHA256, envelope.sha256);
      assert.ok(imported.runHashes.includes(saved.hash)); assert.ok(imported.runInputHashes.includes(input.hash));
      assert.equal(workers.size, beforeImportWorkers); assert.equal((await api('getSource')).hash, source.hash);
      assert.equal((await api('getRun', { runId: queued.runId })).state, 'succeeded');
      pass('actual-persisted-scientific-and-project-export-inert-import-full-hash-bindings', {
        projectSHA256: envelope.sha256, projectBytes: envelope.bytes, savedRunHash: saved.hash, emittedHash: saved.manifest.emittedHash, inertImport: true });
      phase = 'owned-session-close'; await page.getByRole('button', { name: 'Close session', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'closed'); await drained(page);
      assert.equal(await page.evaluate(() => window.crystalDeveloper === undefined), true);
      assert.deepEqual(await page.evaluate(() => window.__referenceCSP), []);
      await Promise.all(captures); assert.deepEqual(captureFailures, []); assert.ok(workers.size > 0);
      const loaded = [...receipts.values()].filter(item => item.path.endsWith('.js'));
      const loadedModules = loaded.flatMap(item => {
        const exact = modules.chunks.filter(chunk => chunk.codeSHA256 === item.sha256 && chunk.writtenFiles.some(file => file.path === item.path && file.sha256 === item.sha256));
        assert.ok(exact.length > 0); return exact.flatMap(chunk => chunk.modules);
      });
      const workerProof = [...workers].map(address => {
        const worker = new URL(address); assert.equal(worker.origin, base.origin); assert.ok(worker.pathname.startsWith(base.pathname));
        const relative = decodeURIComponent(worker.pathname.slice(base.pathname.length)), receipt = receipts.get(relative); assert.ok(receipt);
        const matches = modules.chunks.filter(chunk => chunk.codeSHA256 === receipt.sha256 && chunk.writtenFiles.some(file => file.path === relative)); assert.ok(matches.length > 0);
        return { path: relative, sha256: receipt.sha256, runtimeModule: matches.some(chunk => chunk.modules.some(module => module.path === 'apps/headless/src/r1-runtime.worker.ts')) };
      });
      assert.ok(workerProof.some(worker => worker.runtimeModule));
      const packages = [...new Set(loadedModules.map(module => module.packageName).filter(Boolean))].sort();
      assert.deepEqual(packages.filter(name => ['react', 'react-dom', 'scheduler', 'monaco-editor', '3dmol', 'cytoscape', 'chart.js', '@tanstack/react-table'].includes(name)), []);
      assert.ok(loadedModules.every(module => !module.path || !/apps\/web\/src\/(?:main|scientific-views|scientific-table|crystal-view|automation-console)\.tsx$/.test(module.path)));
      assert.ok(receipts.has(manifestPath));
      report.loaded = { workers: workerProof, packages, files: [...receipts.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')) };
      pass('actual-loaded-worker-js-wasm-pack-inventory-and-owned-cleanup', { workersObserved: workers.size, workersRemaining: page.workers().length, loadedFiles: receipts.size });
    } finally {
      if (!page.isClosed()) {
        try { if (await page.evaluate(() => window.crystalDeveloper !== undefined)) { await page.getByRole('button', { name: 'Close session', exact: true }).click(); await drained(page); } }
        catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
        await page.close();
      }
    }
  });
  for (const name of ['pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures', 'cleanupFailures', 'hostedCleanupFailures']) assert.deepEqual(report[name] ?? [], []);
  report.state = 'succeeded'; report.caseCount = report.checks.length;
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save();
console.log(JSON.stringify({ state: report.state, cases: report.checks.length, engine: report.engine, typeDiagnosticCount: report.typeDiagnosticCount ?? null }));
