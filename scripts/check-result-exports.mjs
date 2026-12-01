import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['apps/headless/src/result-export.ts', 'apps/web/src/result-exports.tsx', 'apps/web/src/result-exports.css',
  'apps/web/src/main.tsx', 'apps/headless/src/workbench-session.ts', 'apps/headless/src/workbench-automation.ts',
  'apps/headless/src/automation.ts', 'apps/headless/src/automation-profile.mjs', 'packages/exports/src/csv.ts',
  'tests/exports/result-export.test.mjs', 'tests/exports/csv.test.mjs', 'scripts/check-result-exports.mjs',
  'docs/result-exports.md', '.github/workflows/result-exports.yml', 'interface-fixture/vite.config.mjs',
  'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json'];
const report = { schema: 1, task: 'CD-051', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [],
  limitations: ['Hosted real UI candidate; public production activation and physical-device verification remain separate.',
    'All exercised source/input/run/export/import interactions use visible UI and JSON console controls. Teardown alone accesses the owned session.',
    'Source/input/artifact/project/download/CSV bodies remain inside the hosted process and are never uploaded. Receipts contain counts, hashes and outcome metadata only.',
    'CSV is explicitly escaped presentation data. Authoritative JSON and project snapshots remain unmodified. Published packs are exact references, not embedded offline replay dependencies.',
    'Dependency-free formatter tests use labeled validator stubs. This workflow also applies actual generated contracts to the real native UI/controller/Worker.'] };
const save = () => { mkdirSync('result-export-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('result-export-evidence/report.json', text); };
function pass(name, observation = {}) { report.checks.push({ name, state: 'passed', observation }); save(); }
let phase = 'guards';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  const { default: ts } = await import('typescript'); phase = 'strict';
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(), paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeDiagnostics = [];
  for (const config of [
    { name: 'actual-export-ui', files: ['apps/web/src/main.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-r1-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
  ]) {
    const program = ts.createProgram(config.files, { ...common, types: config.types, lib: config.lib });
    report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(program).map(item => {
      const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
      const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { program: config.name, file, code: item.code, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    }));
  }
  save(); assert.deepEqual(report.typeDiagnostics, []); pass('strict-dom-and-worker-contracts');
  process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = 'r1'; phase = 'actual-ui';
  await withHostedBrowser({ configFile: 'interface-fixture/vite.config.mjs', dist: '.interface-dist-r1', port: 4197,
    report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage();
    const request = page.getByRole('textbox', { name: 'JSON request', exact: true }), response = page.getByRole('textbox', { name: 'JSON response', exact: true });
    let ordinal = 0;
    async function send(method, arguments_ = {}, expectedCode) {
      phase = 'console-' + method; report.phase = phase; save(); const requestId = 'export-proof:' + ++ordinal;
      await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: arguments_ }));
      await page.getByRole('button', { name: 'Run command', exact: true }).click();
      let result;
      for (let attempt = 0; attempt < 3600; attempt++) {
        const text = await response.inputValue(); assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
        if (text) { const candidate = JSON.parse(text); if (candidate.requestId === requestId) { result = candidate; break; } }
        await page.waitForTimeout(25);
      }
      assert.ok(result); assert.equal(result.ok, !expectedCode);
      if (expectedCode) assert.equal(result.error.code, expectedCode);
      return result.value;
    }
    async function readJSON(summary) {
      let offset = 0, text = '', pages = 0, total;
      for (;;) {
        assert.ok(pages++ < 2200);
        const chunk = await send('readArtifact', { runId: summary.runId, artifactId: summary.id, offset, limit: 1000 }), row = chunk.rows[0];
        total ??= chunk.total; assert.equal(chunk.total, total); assert.equal(chunk.offset, offset); assert.equal(row.format, 'json-text');
        assert.equal(row.encoding, 'utf-16'); assert.equal(row.nextOffset, offset + row.text.length); text += row.text;
        assert.ok(Buffer.byteLength(text) <= 2097152); if (!chunk.truncated) { assert.equal(text.length, total); return { value: JSON.parse(text), pages, sha256: sha(text) }; }
        assert.ok(row.nextOffset > offset); offset = row.nextOffset;
      }
    }
    async function file(button) {
      phase = 'download-' + button; report.phase = phase; save();
      const pending = page.waitForEvent('download'); await page.getByRole('button', { name: button, exact: true }).click();
      const downloaded = await pending, filename = await downloaded.path(); assert.ok(filename); assert.ok(statSync(filename).size <= 2097152);
      const bytes = readFileSync(filename); return { name: downloaded.suggestedFilename(), text: bytes.toString('utf8'), bytes: bytes.length, sha256: sha(bytes) };
    }
    async function run(source, label) {
      const before = await send('getSource'), inputs = await send('getInputs');
      const captured = await send('setSource', { expectedRevision: before.revision, source });
      const validation = await send('validate', { sourceRevision: captured.revision, inputRevision: inputs.revision }); assert.equal(validation.accepted, true);
      const queued = await send('submitRun', { sourceRevision: captured.revision, inputRevision: inputs.revision, idempotencyKey: 'exports:' + label, mode: 'visual' });
      let terminal;
      for (let attempt = 0; attempt < 1200; attempt++) { terminal = await send('getRun', { runId: queued.runId }); if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break; await page.waitForTimeout(100); }
      assert.equal(terminal.state, 'succeeded'); assert.equal(terminal.sourceHash, captured.hash); assert.equal(terminal.inputHash, inputs.hash);
      // Run metadata becomes terminal after native project finalization. The
      // visible control also prevents exporting a still-busy submission.
      await page.getByRole('button', { name: 'Download complete run JSON', exact: true }).waitFor();
      return { runId: queued.runId, captured, inputs, artifacts: (await send('listArtifacts', { runId: queued.runId })).artifacts };
    }
    try {
      await page.goto(url + '?mode=standalone'); await page.getByRole('heading', { name: 'Export study evidence', exact: true }).waitFor();
      assert.ok((await send('getCapabilities')).methods.includes('exportResult')); pass('visible-export-and-console-discovery');
      const reference = await run(readFileSync('tests/contracts/r1-reference.ts', 'utf8'), 'reference');
      const sourceFile = JSON.parse((await file('Download source snapshot')).text), inputFile = JSON.parse((await file('Download input snapshot')).text);
      assert.deepEqual(sourceFile, reference.captured); assert.deepEqual(inputFile, reference.inputs); pass('ui-current-source-input-exact-revision-hash', { sourceHash: sourceFile.hash, inputHash: inputFile.hash });
      const runFile = await file('Download complete run JSON'), runBundle = JSON.parse(runFile.text);
      assert.equal(runBundle.format, 'crystal-results'); assert.equal(runBundle.run.runId, reference.runId);
      assert.deepEqual(runBundle.run.source, reference.captured); assert.deepEqual(runBundle.run.input, reference.inputs);
      assert.equal(runBundle.replay.selfContained, false); assert.equal(runBundle.run.emission.bodyIncluded, false);
      assert.equal(runBundle.run.emittedJavaScript, undefined); assert.equal(runBundle.artifacts.length, reference.artifacts.length);
      assert.ok(runBundle.artifacts.some(row => row.summary.kind === 'view')); assert.ok(runBundle.artifacts.some(row => row.format === 'table'));
      for (const item of runBundle.artifacts) assert.deepEqual(item.summary, reference.artifacts.find(row => row.id === item.summary.id));
      pass('ui-complete-reference-run-all-artifacts-views-snapshots-manifest-and-pack-pins', { artifacts: runBundle.artifacts.length, bytes: runFile.bytes, sha256: runFile.sha256 });
      const staged = await send('exportResult', { kind: 'run', runId: reference.runId, format: 'json' }), transferred = await readJSON(staged);
      assert.equal(transferred.value.format, 'crystal-result-text'); assert.equal(transferred.value.sha256, runFile.sha256); assert.equal(transferred.value.bytes, runFile.bytes);
      assert.equal(transferred.value.text, runFile.text); pass('console-and-ui-export-identical-complete-reference-data', { pages: transferred.pages, bytes: runFile.bytes, sha256: runFile.sha256 });
      const portable = await file('Export project'), project = JSON.parse(portable.text);
      const imported = await send('importProject', { data: { format: 'crystal-project-text', version: 1, encoding: 'utf-8', text: portable.text, sha256: portable.sha256, bytes: portable.bytes } });
      assert.equal(imported.executed, false); assert.equal(imported.activeProjectUnchanged, true);
      assert.deepEqual(imported.runHashes, project.runs.map(row => row.hash)); assert.deepEqual(imported.inputHashes, project.revisions.map(row => row.document.input.hash));
      const original = project.runs.find(row => row.runId === reference.runId); assert.deepEqual(original.source, reference.captured); assert.deepEqual(original.input, reference.inputs);
      assert.deepEqual(original.manifest, runBundle.run.manifest); pass('ui-project-export-console-inert-import-preserves-run-input-hashes-and-conditions', { runs: project.runs.length, revisions: project.revisions.length, bytes: portable.bytes, sha256: portable.sha256 });
      const csvSource = 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{await ctx.output.json({name:"csv-proof",value:{rows:Array.from({length:151},(_,i)=>({id:"row:"+i,note:i===150?"=SUM(1)":"plain",money:"-35.0000000000000000000000001",conditions:{temperature:{value:700,unit:"K"},zt:{status:"unknown",reasons:["Synthetic missing specimen"]}}}))}});}\n';
      const csvRun = await run(csvSource, 'csv151'), chosen = csvRun.artifacts.find(row => row.name === 'csv-proof'); assert.ok(chosen);
      await page.getByRole('combobox', { name: 'Artifact to export', exact: true }).selectOption(chosen.id);
      const rawFile = await file('Download artifact evidence JSON'), raw = JSON.parse(rawFile.text);
      assert.equal(raw.artifacts[0].value.rows.length, 151); assert.equal(raw.artifacts[0].value.rows[150].note, '=SUM(1)');
      await page.getByText('CSV column types', { exact: true }).click();
      const columns = [{ field: 'id', label: 'ID', kind: 'text' }, { field: 'note', label: '=Note', kind: 'text' },
        { field: 'money', label: 'Exact money', kind: 'decimal' }, { field: 'conditions', label: 'Conditions and unknowns', kind: 'json' }];
      await page.getByRole('textbox', { name: 'Optional CSV columns JSON', exact: true }).fill(JSON.stringify(columns));
      const csv = await file('Download complete table CSV'), csvMetadata = JSON.parse((await file('Download CSV presentation manifest')).text);
      assert.equal(csvMetadata.rows, 151); assert.equal(csvMetadata.neutralizedTextCells, 1); assert.equal(csvMetadata.neutralizedHeaders, 1);
      assert.ok(csv.text.includes('"\t=SUM(1)"')); assert.ok(csv.text.includes('"-35.0000000000000000000000001"')); assert.ok(csv.text.includes('unknown'));
      assert.equal(raw.artifacts[0].value.rows[150].money, '-35.0000000000000000000000001'); assert.equal(raw.artifacts[0].value.rows[150].conditions.temperature.value, 700);
      const consoleCsv = (await readJSON(await send('exportResult', { kind: 'artifact', runId: csvRun.runId, artifactId: chosen.id, format: 'csv', columns }))).value;
      assert.equal(consoleCsv.text, csv.text); assert.deepEqual(consoleCsv.presentation, csvMetadata);
      pass('ui-and-console-complete151-row-csv-exact-decimals-conditions-unknowns-and-explicit-escaping', { rows: 151, csvBytes: csv.bytes, csvSHA256: csv.sha256, rawSHA256: rawFile.sha256, escapedCells: 1, escapedHeaders: 1 });
      await send('exportResult', { kind: 'artifact', runId: reference.runId, artifactId: chosen.id, format: 'json' }, 'ARTIFACT_NOT_FOUND');
      await send('exportResult', { kind: 'run', runId: csvRun.runId, format: 'csv' }, 'VALIDATION_FAILED');
      const badColumns = [{ field: 'note', label: 'Forged decimal', kind: 'decimal' }];
      await send('exportResult', { kind: 'artifact', runId: csvRun.runId, artifactId: chosen.id, format: 'csv', columns: badColumns }, 'VALIDATION_FAILED');
      const unchanged = JSON.parse((await file('Download artifact evidence JSON')).text); assert.deepEqual(unchanged, raw);
      pass('foreign-run-invalid-format-and-typed-injection-refusal-preserve-raw-results');
    } finally {
      try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
      catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
      await page.close(); save();
    }
  });
  for (const key of ['pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures', 'cleanupFailures', 'hostedCleanupFailures']) assert.deepEqual(report[key] ?? [], []);
  pass('owned-session-browser-cleanup-no-external-requests');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); report.state = 'succeeded'; report.phase = 'complete'; save();
} catch (error) { report.state = 'failed'; report.phase = phase; report.failure = browserErrorMetadata(error); save(); process.exitCode = 1; }
