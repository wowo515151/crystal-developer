import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { publicationFetch } from './publication-fetch.mjs';
import { inspectPrimaryHTML, primaryURL, primaryDOI, runInspectionChecks } from '../detector-pipeline/inspect.mjs';
const files = ['detector-pipeline/source.json', 'detector-pipeline/inspect.mjs', 'detector-pipeline/oracles.py', 'detector-pipeline/oracles.json',
  'tests/detectors/reference.test.ts', 'scripts/check-detector-reference.mjs', 'docs/detector-reference.md', '.github/workflows/detector-reference.yml'];
const dependencies = ['packages/detectors/src/context.ts', 'packages/detectors/src/response.ts', 'packages/detectors/src/noise.ts',
  'packages/spectra/src/series.ts', 'packages/spectra/src/constants.ts', 'packages/contracts/src/json.ts', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/publication-fetch.mjs', 'scripts/workflow-readiness.mjs', 'package-lock.json',
  'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, task: 'CD-061-response-reference-pin-proposal', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], httpRetries: [],
  limitations: ['Proposal only; actual fetched HTML hash is unknown until this run. No source adoption, data-pack change or public model authority.',
    'Only two reported minus-two-volt response points. The minus-one-volt noise and reported0.5Hz bandwidth do not supply context-matched ASD or ENBW.',
    'Native formula checks use separate explicit software-only context declarations. Source temperature, orientation and experimental uncertainty remain unknown.',
    'Display agreement within0.005A/W is distinct from2e-12 relative software arithmetic comparison and unknown experimental uncertainty.',
    'Official primary HTML is inert bounded data held in hosted memory only; no scripts, links, supplementary data or source equations execute.',
    'Only fixed metadata, numeric response comparisons, hashes, counts and safe codes/positions are retained; no HTML, source code, device body or exception stack/message.'] };
let phase = 'hosted-policy';
function save() { mkdirSync('detector-reference-evidence', { recursive: true }); const value = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(value) <= 262144); writeFileSync('detector-reference-evidence/report.json', value); }
function python(args) {
  const result = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 65536, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: result.status, stdoutBytes: Buffer.byteLength(result.stdout ?? ''), stderrBytes: Buffer.byteLength(result.stderr ?? ''), stdoutSHA256: sha(result.stdout ?? ''), stderrSHA256: sha(result.stderr ?? '') };
  save(); assert.equal(result.error, undefined); assert.equal(result.status, 0);
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
  phase = 'strict-native-detector-reference';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['tests/detectors/reference.test.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'),
      file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
      point = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(point ? { line: point.line + 1, column: point.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0);
  phase = 'reviewed-python-image';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_detector_host',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  phase = 'fifty-digit-Decimal-oracles'; python(['detector-pipeline/oracles.py', '--check']);
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); phase = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runInspectionChecks(test); assert.equal(report.checks.length, 6);
  const source = JSON.parse(readFileSync('detector-pipeline/source.json', 'utf8'));
  assert.equal(source.schema, 1); assert.equal(source.url, primaryURL); assert.equal(source.doi, primaryDOI); assert.equal(source.expectedSHA256, null);
  assert.equal(source.license, 'CC BY 4.0'); assert.equal(source.licenseURL, 'https://creativecommons.org/licenses/by/4.0/');
  assert.deepEqual(source.acquisition, { maximumBytes: 4194304, timeoutMs: 30000, redirects: 'error', mediaType: 'text/html', storage: 'hosted-memory-only' });
  phase = 'official-primary-HTML-inspection'; save();
  const response = await publicationFetch(primaryURL, 'liu2023-primary-response-HTML', retry => { report.httpRetries.push(retry); save(); }, {
    fetcher: async (url, options) => {
      // Observe a redirect status without following it or exposing its location.
      const observed = await fetch(url, { ...options, redirect: 'manual' });
      report.primaryTransport = { httpStatus: observed.status, exactURL: observed.url === primaryURL,
        redirectLocationSHA256: observed.headers.has('location') ? sha(observed.headers.get('location')) : null };
      save(); return observed;
    },
  });
  const chunks = []; let reader, bytes = 0, inspected, sourceSHA256;
  try {
    assert.equal(response.url, primaryURL); assert.equal(response.redirected, false);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i);
    const length = response.headers.get('content-length');
    if (length !== null) { assert.match(length, /^[0-9]+$/); assert.ok(Number(length) <= source.acquisition.maximumBytes); }
    assert.ok(response.body); reader = response.body.getReader();
    for (;;) { const next = await reader.read(); if (next.done) break; bytes += next.value.length; assert.ok(bytes <= source.acquisition.maximumBytes); chunks.push(next.value); }
    const opaque = Buffer.concat(chunks, bytes);
    try { sourceSHA256 = sha(opaque); inspected = inspectPrimaryHTML(opaque); }
    finally { opaque.fill(0); }
  } finally {
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    else await response.body?.cancel().catch(() => {});
    for (const chunk of chunks) chunk.fill(0);
  }
  const retrievedAt = new Date().toISOString();
  report.primary = { url: primaryURL, doi: primaryDOI, sha256: sourceSHA256, bytes, retrievedAt,
    representation: 'complete-decoded-HTTP-HTML-entity-bytes-returned-by-Fetch', redirects: false, mediaType: 'text/html', ...inspected.inspection };
  const { sourceLocation, ...expectedFacts } = source.candidate; assert.equal(typeof sourceLocation, 'string'); assert.deepEqual(inspected.facts, expectedFacts);
  const { runDetectorReferenceChecks } = await import('../tests/detectors/reference.test.ts');
  const native = await runDetectorReferenceChecks({ state: 'proposed-not-adopted', sourceSHA256, facts: inspected.facts,
    oracles: JSON.parse(readFileSync('detector-pipeline/oracles.json', 'utf8')) }, test);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 14);
  const proposal = { schema: 1, state: 'proposed-not-adopted', source: report.primary,
    attribution: { authorsAndPublication: source.attribution, title: source.title, sourceURL: primaryURL, doi: primaryDOI,
      changes: 'Two prose-reported response points mapped to numeric fields; conditional SI formula checks only; no figure digitization.' },
    identity: inspected.identity, rights: inspected.rights, facts: inspected.facts, native,
    specificationSHA256: report.sourceHashes['detector-pipeline/source.json'], oracleSHA256: report.sourceHashes['detector-pipeline/oracles.json'],
    sourceRepository: report.sourceRepository, sourceCommit: report.sourceCommit, sourceRef: report.sourceRef,
    workflowRunId: report.workflowRunId, workflowRunAttempt: report.workflowRunAttempt,
    adoption: 'Parent must review exact byte/source bindings and rights before adopting any reference; no authority or complete detector benchmark is issued.' };
  const proposalText = JSON.stringify(proposal, null, 2) + '\n'; assert.ok(Buffer.byteLength(proposalText) <= 32768);
  writeFileSync('detector-reference-evidence/pin-proposal.json', proposalText);
  report.proposal = { sha256: sha(proposalText), bytes: Buffer.byteLength(proposalText), pairs: 2, adoption: 'pending-parent-review' };
  report.state = 'succeeded'; phase = 'response-only-proposal-complete';
} catch (error) {
  report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error),
    ...(error?.cause ? { transportCauseCode: ['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ERR_TLS_CERT_ALTNAME_INVALID',
      'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(error.cause.code) ? error.cause.code : 'UNCLASSIFIED' } : {}),
    ...(Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 ? { httpStatus: error.status } : {}) };
  process.exitCode = 1;
}
report.phase = phase; save();
