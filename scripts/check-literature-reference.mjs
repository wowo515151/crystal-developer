import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : value && typeof value === 'object'
  ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const files = ['literature-pipeline/sources.json', 'literature-pipeline/facts.json', 'literature-pipeline/adopted-pin.json', 'literature-pipeline/build-pack.mjs',
  'literature-pipeline/fixture-public.mjs', 'packages/data/src/literature-reference.ts', 'packages/data/src/catalogue.ts',
  'apps/headless/src/r1-science.ts', 'apps/headless/src/r1-native.ts', 'apps/headless/src/r1-bootstrap.ts',
  'tests/literature-reference/cases.mjs', 'tests/literature-reference/study.ts', 'literature-reference-fixture/vite.config.mjs',
  'scripts/check-literature-reference.mjs', '.github/workflows/literature-reference.yml', 'docs/literature-reference.md',
  'packages/data/published-packs.json', 'apps/web/public/data-packs/index.json', 'packages/contracts/registry.json', 'packages/contracts/generated/manifest.json'];
const report = { schema: 1, task: 'CD-053-literature-reference-integration', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [],
  limitations: ['A literature-specific recipe/phase reference comparison. No experimentally reproduced manufacturing route, quantified yield, chemical purity, capacity or price is claimed.',
    'Reported chamber gas pressure and applied uniaxial pressure remain distinct; dwell, specimen mass and raw density are not converted into elapsed time, charge, yield or complete property applicability.',
    'Reference target/scenario templates issue no executable producer. Partial/missing-data outcomes and empty cost evaluations do not mean zero cost or universal impossibility.',
    'The new immutable pack is a proposal. Both checked-in active pointers and every existing published file remain unchanged until separate parent adoption.',
    'Default synthetic input data/hash remain unchanged. Only explicit study setInputs adds unpriced literature scenarios with declared currency/date assumptions.',
    'Source bytes were acquired and pinned in the separate approved hosted workflow. No raw PDF, compiled program, source map, scientific/project/browser-download body or arbitrary exception text is uploaded here.',
    'Hosted real UI and browser Worker checks are separate from public deployed-origin and resized-browser acceptance. Physical-device checks are not required under the operator-selected scope; no physical-device behavior is claimed.'] };
function save() { mkdirSync('literature-reference-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('literature-reference-evidence/report.json', text); }
function pass(name, observation = {}) { report.checks.push({ name, state: 'passed', observation }); save(); }
let phase = 'guards';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  const { default: ts } = await import('typescript'); phase = 'strict';
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(), paths: { '@crystal/sdk': ['packages/sdk/generated/crystal.d.ts'],
      ...Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) } };
  report.typeDiagnostics = [];
  for (const config of [
    { name: 'actual-ui-and-native-reference', files: ['apps/web/src/main.tsx', 'packages/data/src/literature-reference.ts'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    { name: 'reference-study', files: ['tests/literature-reference/study.ts'], types: [], lib: ['lib.es2022.d.ts'] },
  ]) {
    const program = ts.createProgram(config.files, { ...common, types: config.types, lib: config.lib });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    report.typeDiagnosticCount = (report.typeDiagnosticCount ?? 0) + diagnostics.length;
    report.typeDiagnostics.push(...diagnostics.slice(0, 100).map(item => {
      const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
      const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { program: config.name, file, code: item.code, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    }));
  }
  report.typeDiagnosticsTruncated = report.typeDiagnosticCount > report.typeDiagnostics.length;
  save(); assert.deepEqual(report.typeDiagnostics, []); pass('strict-reference-ui-worker-and-guest-contracts');
  phase = 'build-proposal'; const validators = await import('../packages/contracts/generated/validators.mjs');
  const { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js');
  const { buildLiteraturePack } = await import('../literature-pipeline/build-pack.mjs');
  const { checkLiteratureReferenceCases, literatureScenario } = await import('../tests/literature-reference/cases.mjs');
  report.builderCheckpoints = [];
  const built = await buildLiteraturePack({ validators, Fraction, Decimal, checkpoint: (name, observation = {}) => {
    // Only fixed first-party stage names and bounded state/count/code metadata.
    assert.match(name, /^[a-z0-9-]{1,80}$/); assert.ok(report.builderCheckpoints.length < 48);
    report.builderCheckpoints.push({ name, observation }); save();
  } }); report.packProposal = built.metadata; report.dataFiles = built.dataFiles; save();
  pass('new-immutable-pack-actual-loader-old-shards-and-active-pointers-preserved', built.metadata);
  phase = 'native-reference-cases'; await checkLiteratureReferenceCases(built, { validators, Fraction, Decimal }, pass);
  phase = 'prepare-fixture-public';
  const { prepareLiteratureFixturePublic } = await import('../literature-pipeline/fixture-public.mjs');
  report.fixturePublic = prepareLiteratureFixturePublic(built); save(); phase = 'actual-browser';
  await withHostedBrowser({ configFile: 'literature-reference-fixture/vite.config.mjs', dist: '.literature-reference-dist', port: 4199,
    report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(), request = page.getByRole('textbox', { name: 'JSON request', exact: true }), response = page.getByRole('textbox', { name: 'JSON response', exact: true });
    let ordinal = 0;
    async function send(method, arguments_ = {}) {
      phase = 'console-' + method; report.phase = phase; save(); const requestId = 'literature-ui:' + ++ordinal;
      await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: arguments_ })); await page.getByRole('button', { name: 'Run command', exact: true }).click();
      let result;
      for (let attempt = 0; attempt < 3600; attempt++) { const text = await response.inputValue(); assert.ok(Buffer.byteLength(text) <= 2097152);
        if (text) { const candidate = JSON.parse(text); if (candidate.requestId === requestId) { result = candidate; break; } } await page.waitForTimeout(25); }
      assert.ok(result); if (!result.ok) throw Object.assign(new Error(), { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(result.error?.code ?? '') ? result.error.code : 'INVALID_RESPONSE' });
      return result.value;
    }
    try {
      await page.goto(url + '?mode=standalone'); await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
      const initialInputs = await send('getInputs');
      assert.equal(initialInputs.hash, '14697ac13c302a977cbe6d42d7873b0c5aee23e0f5792a290ade53fa5eac52b1');
      const nextInputs = JSON.parse(JSON.stringify(initialInputs.inputs));
      for (const reference of built.catalogue.referenceStudies()) nextInputs.costScenarios['literature-' + reference.record.sourceLabel.toLowerCase()] = literatureScenario(reference, 'CAD', '2026-12-01');
      const configured = await send('setInputs', { expectedRevision: initialInputs.revision, inputs: nextInputs }); assert.notEqual(configured.hash, initialInputs.hash);
      assert.equal(configured.hash, sha(JSON.stringify(nextInputs)));
      const source = readFileSync('tests/literature-reference/study.ts', 'utf8'), previous = await send('getSource');
      const captured = await send('setSource', { expectedRevision: previous.revision, source });
      const validation = await send('validate', { sourceRevision: captured.revision, inputRevision: configured.revision }); assert.equal(validation.accepted, true);
      const queued = await send('submitRun', { sourceRevision: captured.revision, inputRevision: configured.revision, idempotencyKey: 'literature-ui-reference', mode: 'visual' });
      let terminal;
      for (let attempt = 0; attempt < 1200; attempt++) { terminal = await send('getRun', { runId: queued.runId }); if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break; await page.waitForTimeout(100); }
      const safeCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : 'UNCLASSIFIED';
      const safeDiagnostic = value => ({ code: safeCode(value?.code),
        ...Object.fromEntries(['line', 'column'].filter(key => Number.isSafeInteger(value?.[key]) && value[key] >= 1 && value[key] <= 1000000).map(key => [key, value[key]])) });
      const expectedManifestURLSHA256 = sha(new URL('data-packs/' + built.basePath + 'manifest.json', url).href);
      const oldRealPointer = built.previousIndex.packs.find(value => value.content === 'real');
      const originalManifestURLSHA256 = sha(new URL('data-packs/' + oldRealPointer.basePath + oldRealPointer.manifestPath, url).href);
      report.browserPackBinding = { expectedManifestSHA256: built.pointer.manifestSHA256, expectedManifestURLSHA256,
        candidateManifestRequested: report.responses.some(value => value.urlSHA256 === expectedManifestURLSHA256),
        originalManifestRequested: report.responses.some(value => value.urlSHA256 === originalManifestURLSHA256) };
      report.terminalRun = { state: ['succeeded', 'failed', 'cancelled', 'timed_out', 'queued', 'compiling', 'running'].includes(terminal?.state) ? terminal.state : 'unclassified',
        terminalCode: terminal?.terminalReason ? safeCode(terminal.terminalReason.code) : null,
        diagnostics: Array.isArray(terminal?.diagnostics) ? terminal.diagnostics.slice(0, 64).map(safeDiagnostic) : [],
        diagnosticCount: Array.isArray(terminal?.diagnostics) ? terminal.diagnostics.length : 0 };
      if (terminal?.state !== 'succeeded') {
        const retained = await send('readEvents', { runId: queued.runId, after: 0, limit: 128 });
        report.terminalRun.retainedEvents = { count: Array.isArray(retained.events) ? retained.events.length : 0,
          gap: retained.gap === true, truncated: retained.truncated === true,
          diagnosticCodes: Array.isArray(retained.events) ? retained.events.filter(value => value.type === 'diagnostic').slice(0, 64).map(value => safeDiagnostic(value.payload)) : [] };
      }
      save();
      if (!report.browserPackBinding.candidateManifestRequested || report.browserPackBinding.originalManifestRequested)
        throw Object.assign(new Error(), { code: 'LITERATURE_BROWSER_PACK_MISMATCH' });
      if (terminal?.state !== 'succeeded') throw Object.assign(new Error(), { code: 'LITERATURE_RUN_NOT_SUCCEEDED' });
      assert.equal(terminal.sourceHash, sha(source)); assert.equal(terminal.inputHash, configured.hash);
      const downloadPromise = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download complete run JSON', exact: true }).click();
      const download = await downloadPromise, filename = await download.path(); assert.ok(filename); assert.ok(statSync(filename).size <= 2097152);
      const bytes = readFileSync(filename), exported = JSON.parse(bytes);
      assert.equal(exported.run.runId, queued.runId); assert.equal(exported.run.source.hash, sha(source)); assert.equal(exported.run.input.hash, configured.hash);
      assert.equal(exported.run.manifest.coverage.catalogues.length, 1); assert.equal(exported.run.manifest.coverage.catalogues[0].manifestSHA256, built.pointer.manifestSHA256);
      assert.equal(exported.run.manifest.coverage.nativeComputations.routes, 0); assert.equal(exported.run.manifest.coverage.nativeComputations.evaluations, 0);
      assert.equal(exported.run.manifest.scenarios.length, 2); assert.ok(exported.run.manifest.scenarios.every(value => value.inputPath[1].startsWith('literature-')));
      const artifact = name => { const found = exported.artifacts.filter(value => value.summary.name === name); assert.equal(found.length, 1); return found[0]; };
      for (const reference of built.catalogue.referenceStudies()) {
        const label = reference.record.sourceLabel.toLowerCase(), scope = artifact(label + '-scope').value;
        assert.equal(scope.found, 1); assert.equal(scope.unknownMaterials, 0); assert.equal(scope.selectedProperties, 0); assert.equal(scope.unknownProperties, 1);
        assert.equal(scope.routeCompletion, 'partial'); assert.equal(scope.routes, 0); assert.equal(scope.costEvaluations, 0); assert.equal(scope.unsupportedRoutes, 0);
        const specimens = artifact(label + '-specimens').value; assert.equal(specimens.length, 1); assert.equal(specimens[0].specimenId, reference.record.specimenId);
        const observations = artifact(label + '-density-observations').value; assert.equal(observations.length, 1);
        const expected = built.dataset.properties.find(property => property.id === observations[0].id); assert.ok(expected); assert.equal(canonical(observations[0].record), canonical(expected));
        assert.equal(observations[0].record.conditions.temperature, undefined); assert.equal(observations[0].record.conditions.pressure, undefined);
        const outcomes = artifact(label + '-route-outcomes').value; assert.equal(outcomes.length, 1); assert.equal(outcomes[0].state, 'missing_data'); assert.equal(outcomes[0].completion, 'partial');
        assert.ok(outcomes[0].diagnostics.some(value => value.code === 'LITERATURE_REFERENCE_INCOMPLETE'));
        const unsupported = artifact(label + '-unsupported-targets').value; assert.equal(unsupported[0].state, 'unsupported'); assert.equal(unsupported[0].routeIds.length, 0);
      }
      const description = artifact('literature-reference-description').value; assert.equal(description.literatureReferences.length, 2);
      for (const reference of description.literatureReferences) { assert.equal(reference.evaluation.executableProducer, false); assert.equal(reference.targetTemplate.productSpec.minimumPurity, '0');
        assert.ok(reference.targetTemplate.declaration.includes('no lower-bound purity requirement')); assert.equal(reference.reported.sample.reportedBulkDensity.temperature, null); }
      pass('actual-ui-worker-literature-inspection-explicit-scenarios-partial-plans-and-exact-exports', { references: 2, rawDensityObservations: 2, missingDataOutcomes: 2, unsupportedFormOutcomes: 2,
        sourceHash: sha(source), inputHash: configured.hash, originalDefaultInputHash: initialInputs.hash, exportBytes: bytes.length, exportSHA256: sha(bytes), issuedRealRoutes: 0, issuedRealEvaluations: 0 });
    } finally { try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); } catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); } await page.close(); save(); }
  });
  for (const key of ['pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures', 'cleanupFailures', 'hostedCleanupFailures']) assert.deepEqual(report[key] ?? [], []);
  pass('owned-session-browser-cleanup-no-unexpected-network');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); report.state = 'succeeded'; report.phase = 'proposal-verified-awaiting-parent-adoption'; save();
} catch (error) { report.state = 'failed'; report.phase = phase; report.failure = browserErrorMetadata({ name: error?.name, code: error?.code, operator: error?.operator }); save(); process.exitCode = 1; }
