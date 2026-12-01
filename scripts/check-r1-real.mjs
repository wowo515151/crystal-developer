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
const files = ['tests/r1-real/study.ts', 'tests/r1-real/negative-study.ts', 'tests/r1-real/audit.mjs', 'real-workflow-fixture/vite.config.mjs',
  'scripts/check-r1-real.mjs', '.github/workflows/r1-real.yml', 'docs/r1-real.md',
  'apps/headless/src/r1-native.ts', 'apps/headless/src/r1-science.ts', 'apps/headless/src/r1-bootstrap.ts',
  'apps/headless/src/workbench-session.ts', 'apps/headless/src/result-export.ts', 'packages/data/src/catalogue.ts',
  'packages/data/src/query.ts', 'packages/data/src/literature-reference.ts', 'literature-pipeline/facts.json', 'literature-pipeline/adopted-pin.json',
  'packages/data/published-packs.json', 'packages/core/src/properties.ts', 'packages/core/src/structures.ts',
  'packages/core/src/material-flow.ts', 'packages/planner/src/index.ts', 'packages/planner/src/search.ts', 'packages/economics/src/evaluate.ts'];
const report = { schema: 1, task: 'CD-053-real-workflow-subset', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [],
  limitations: ['This is a real source-inspection and negative/partial workflow subset. It does not establish a positive real manufacturing route, independently reproduced experimental phase identification, real price or novel prediction.',
    'The preserved JARVIS subset has source-computed structures and band gaps, unresolved external phase match and uncalibrated uncertainty; strict reviewed-source eligibility is not inferred from schema validation.',
    'Six mined recipes remain composition-only/quarantined. Added literature specimens and desired-target templates are separately reported and do not create executable producers.',
    'A native-only desired target and unknown-cost scenario test absence of supply. They are explicit negative fixtures, never added to the public catalogue or used to issue guest handles.',
    'The application bootstrap retains its existing synthetic input baseline. Guest studies open only the real catalogue; no synthetic scenario or prices are admitted into their native run.',
    'Hosted Chromium, actual UI/controller/compiler/QuickJS Worker and approved pinned dependencies only. Resized-browser and public deployed-origin acceptance remain separate; physical-device checks are not required under the operator-selected scope.',
    'All guest source, compiled code, scientific/project/download bodies and arbitrary failure strings remain inside the hosted process. Only safe outcomes, counts, hashes and source identities are retained.'] };
const save = () => { mkdirSync('r1-real-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('r1-real-evidence/report.json', text); };
const pass = (name, observation = {}) => { report.checks.push({ name, state: 'passed', observation }); save(); };
let phase = 'guards';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  phase = 'strict'; const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(), paths: { '@crystal/sdk': ['packages/sdk/generated/crystal.d.ts'],
      ...Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) } };
  report.typeDiagnostics = [];
  for (const config of [
    { name: 'actual-ui', files: ['apps/web/src/main.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    { name: 'real-studies', files: ['tests/r1-real/study.ts', 'tests/r1-real/negative-study.ts'], types: [], lib: ['lib.es2022.d.ts'] },
  ]) {
    const program = ts.createProgram(config.files, { ...common, types: config.types, lib: config.lib });
    report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(program).map(item => {
      const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
      const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { program: config.name, file, code: item.code, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    }));
  }
  save(); assert.deepEqual(report.typeDiagnostics, []); pass('strict-actual-ui-worker-and-real-study-source');
  phase = 'native-real-audit';
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js');
  const { auditRealPack } = await import('../tests/r1-real/audit.mjs');
  const expected = await auditRealPack({ validators, Fraction, Decimal }, pass);
  report.realPack = { id: expected.published.id, version: expected.published.version, manifestSHA256: expected.published.manifestSHA256, counts: expected.counts, records: expected.total,
    originalCounts: expected.originalCounts, literatureCounts: expected.literatureCounts, literatureReferences: expected.literatureReferences.length };
  save(); phase = 'actual-browser';
  await withHostedBrowser({ configFile: 'real-workflow-fixture/vite.config.mjs', dist: '.real-workflow-dist', port: 4198,
    report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(), request = page.getByRole('textbox', { name: 'JSON request', exact: true }), response = page.getByRole('textbox', { name: 'JSON response', exact: true });
    let sequence = 0;
    async function send(method, arguments_ = {}) {
      phase = 'console-' + method; report.phase = phase; save(); const requestId = 'real-r1:' + ++sequence;
      await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: arguments_ }));
      await page.getByRole('button', { name: 'Run command', exact: true }).click();
      let result;
      for (let attempt = 0; attempt < 3600; attempt++) {
        const text = await response.inputValue(); assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
        if (text) { const value = JSON.parse(text); if (value.requestId === requestId) { result = value; break; } }
        await page.waitForTimeout(25);
      }
      assert.ok(result); if (!result.ok) {
        const error = Object.assign(new Error(), { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(result.error?.code ?? '') ? result.error.code : 'INVALID_RESPONSE' }); throw error;
      }
      return result.value;
    }
    async function run(file) {
      const source = readFileSync(file, 'utf8'), before = await send('getSource'), input = await send('getInputs');
      const snapshot = await send('setSource', { expectedRevision: before.revision, source });
      const validation = await send('validate', { sourceRevision: snapshot.revision, inputRevision: input.revision }); assert.equal(validation.accepted, true);
      const queued = await send('submitRun', { sourceRevision: snapshot.revision, inputRevision: input.revision, idempotencyKey: 'real-r1:' + path.basename(file), mode: 'visual' });
      let terminal;
      for (let attempt = 0; attempt < 1200; attempt++) { terminal = await send('getRun', { runId: queued.runId }); if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break; await page.waitForTimeout(100); }
      if (terminal?.state !== 'succeeded') throw Object.assign(new Error(), { code: 'REAL_RUN_NOT_SUCCEEDED' });
      assert.equal(terminal.sourceHash, sha(source)); assert.equal(terminal.inputHash, input.hash);
      const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download complete run JSON', exact: true }).click();
      const downloaded = await pending, filename = await downloaded.path(); assert.ok(filename); assert.ok(statSync(filename).size <= 2097152);
      const bytes = readFileSync(filename), bundle = JSON.parse(bytes);
      assert.equal(bundle.format, 'crystal-results'); assert.equal(bundle.run.runId, queued.runId); assert.equal(bundle.run.source.hash, sha(source)); assert.equal(bundle.run.input.hash, input.hash);
      assert.equal(bundle.run.manifest.sourceHash, sha(source)); assert.ok(bundle.run.packs.some(pack => pack.id === expected.published.id && pack.version === expected.published.version && pack.manifestSHA256 === expected.published.manifestSHA256));
      assert.equal(bundle.run.manifest.scenarios.length, 0);
      assert.equal(bundle.run.manifest.coverage.catalogues.length, 1);
      assert.equal(bundle.run.manifest.coverage.catalogues[0].manifestSHA256, expected.published.manifestSHA256);
      assert.equal(bundle.run.manifest.coverage.nativeComputations.routes, 0);
      assert.equal(bundle.run.manifest.coverage.nativeComputations.evaluations, 0);
      assert.equal(bundle.run.emission.bodyIncluded, false); assert.equal(bundle.replay.selfContained, false);
      return { bundle, sourceHash: sha(source), inputHash: input.hash, bytes: bytes.length, sha256: sha(bytes) };
    }
    function artifact(bundle, name) { const matches = bundle.artifacts.filter(row => row.summary.name === name); assert.equal(matches.length, 1); return matches[0]; }
    try {
      await page.goto(url + '?mode=standalone'); await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
      const observed = await run('tests/r1-real/study.ts'), bundle = observed.bundle;
      const structureRows = artifact(bundle, 'real-structures').value, phaseRows = artifact(bundle, 'real-phases').value, properties = artifact(bundle, 'real-source-properties').value;
      const unknownPhases = [...expected.phases, ...expected.extensionPhases];
      assert.equal(structureRows.length, expected.structures.length); assert.equal(phaseRows.length, unknownPhases.length); assert.equal(properties.length, expected.properties.length);
      assert.deepEqual(structureRows.map(row => row.id).sort(), expected.structures.map(row => row.id).sort()); assert.deepEqual(phaseRows.map(row => row.id).sort(), unknownPhases.map(row => row.id).sort());
      for (const row of properties) {
        const original = expected.properties.find(record => record.id === row.id); assert.ok(original); assert.equal(canonical(row.record), canonical(original));
        assert.equal(canonical(row.provenance), canonical(original.provenance)); assert.ok(original.provenance.sources.length);
      }
      const scope = artifact(bundle, 'real-source-scope').value;
      assert.equal(scope.structureMatches, 0); assert.equal(scope.structureUnknown, expected.structures.length); assert.equal(scope.propertySelected, 0);
      assert.equal(scope.phaseUnknown, unknownPhases.length); assert.equal(scope.phaseMatches, expected.literatureCounts.phases);
      assert.equal(scope.propertyUnknown, expected.properties.length); assert.equal(scope.materialCoverage.status, 'complete');
      assert.equal(scope.description.manifest.id, expected.published.id); assert.equal(scope.description.manifest.version, expected.published.version);
      assert.equal(scope.description.coverage.manifestSHA256, expected.published.manifestSHA256); assert.equal(scope.description.coverage.content, 'real');
      assert.equal(scope.description.coverage.records, expected.total);
      assert.equal(scope.description.literatureReferences?.length ?? 0, expected.literatureReferences.length);
      assert.equal(scope.description.propertyReferences?.length ?? 0, expected.extensionCounts.properties);
      assert.equal(scope.description.planningReferenceAudits?.length ?? 0, expected.extensionCounts.index);
      const structureArtifacts = bundle.artifacts.filter(row => row.summary.kind === 'structure'); assert.equal(structureArtifacts.length, 1);
      assert.equal(canonical(structureArtifacts[0].value), canonical(expected.structures.find(row => row.id === structureArtifacts[0].value.id)));
      assert.ok(bundle.artifacts.some(row => row.summary.kind === 'view'));
      pass('actual-sdk-worker-real-structure-phase-property-lineage-and-export', { originalStructures: structureRows.length, originalUnknownPhases: expected.phases.length,
        sourceReferenceUnknownPhases: expected.extensionPhases.length, allUnknownPhases: phaseRows.length,
        originalComputedProperties: properties.length, separateLiteraturePhaseMatches: scope.phaseMatches, fullPackRecords: expected.total,
        sourceHash: observed.sourceHash, inputHash: observed.inputHash, exportSHA256: observed.sha256, exportBytes: observed.bytes });
      pass('strict-real-source-evidence-remains-unknown-with-original-computed-values', { selectedProperties: scope.propertySelected, retainedUnknownProperties: scope.propertyUnknown, propertyRecordsSHA256: sha(canonical(properties.map(row => row.record).sort((a, b) => a.id.localeCompare(b.id)))), completeNamedSnapshot: true });
      const negative = await run('tests/r1-real/negative-study.ts'), outcomes = artifact(negative.bundle, 'real-negative-outcomes').value;
      assert.equal(outcomes.limitedMatches, 0); assert.equal(outcomes.limitedUnknown, 1); assert.equal(outcomes.limitedCoverage.status, 'partial');
      assert.ok(outcomes.limitedCoverage.reasons.some(reason => reason.includes('Query stopped: limit')));
      for (const prefix of ['zt', 'optical', 'hotGap']) { assert.equal(outcomes[prefix + 'Matches'], 0); assert.equal(outcomes[prefix + 'Unknown'], expected.structures.length); }
      assert.equal(outcomes.selectedZT, 0); assert.equal(outcomes.retainedZT, 0);
      assert.equal(outcomes.scenarioCode, 'DATA_INCOMPLETE'); assert.equal(outcomes.unsupportedCode, 'VALIDATION_FAILED');
      const unknownZT = artifact(negative.bundle, 'real-zt-unknown').value; assert.equal(unknownZT.length, expected.structures.length);
      assert.ok(unknownZT.every(row => row.properties.zt.status === 'unknown' && row.properties.zt.reasons.length > 0));
      pass('actual-sdk-worker-temperature-domain-limit-and-unsupported-target-outcomes-exported', { partialRows: 1, ztUnknown: outcomes.ztUnknown, opticalUnknown: outcomes.opticalUnknown, hotGapUnknown: outcomes.hotGapUnknown, sourceHash: negative.sourceHash, exportSHA256: negative.sha256, exportBytes: negative.bytes });
      pass('real-only-scenario-refusal-no-synthetic-prices-or-fabricated-route', { scenarioCode: outcomes.scenarioCode, unsupportedCode: outcomes.unsupportedCode, financiallyRankableRealRoutes: 0, executableRealStudies: expected.catalogue.studies().length });
    } finally {
      try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
      catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
      await page.close(); save();
    }
  });
  for (const key of ['pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures', 'cleanupFailures', 'hostedCleanupFailures']) assert.deepEqual(report[key] ?? [], []);
  pass('owned-session-browser-cleanup-no-unexpected-network');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.state = 'succeeded'; report.acceptanceScope = 'verified-real-source-inspection-and-negative-partial-workflows-only'; report.phase = 'complete'; save();
} catch (error) { report.state = 'failed'; report.phase = phase; report.failure = browserErrorMetadata(error); save(); process.exitCode = 1; }
