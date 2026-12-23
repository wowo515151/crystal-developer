import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.equal(process.env.DATAVIEWER_READINESS_BOUND, 'true');
const origin = 'https://wowo515151.github.io/crystal-developer/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, state: 'running', verifierCommit: process.env.GITHUB_SHA, verifierRun: process.env.GITHUB_RUN_ID,
  target: { run: '51440325522', commit: 'e30a1204735b954ab3e319a6eb49501094c76a78', artifact: '17708556861',
    releaseSHA256: '2521393fa3d2db11b7e9379aec5571200719fa8932da7791d5670ee785bcc53e',
    inventorySHA256: '0523240f8dad9027fbf5903f41ce779c9fdce8c844c2844b92f44a0a23a9f976' },
  profile: { engine: 'hosted-chromium', viewport: { width: 1440, height: 1000 }, throttling: 'none',
    cache: 'fresh context followed by same-context navigation; no request interception', logicalCPUs: cpus().length, hostMemoryBytes: totalmem() },
  limitations: ['Hosted browser observations only; no physical-device equivalence.',
    'Readiness milestones are host-observed upper bounds. Heap is optional Chromium JS heap, not process memory.',
    'Request sizes and ResourceTiming may omit worker details or report cache zeros. No full scientific qualification or strict-live providers.'], passes: {} };
const save = () => { mkdirSync('dataviewer-readiness-evidence', { recursive: true });
  writeFileSync('dataviewer-readiness-evidence/readiness.json', JSON.stringify(report, null, 2) + '\n'); };
let browser, context, page;
let phase = 'metadata';
async function fetchBytes(path, max, digest) {
  assert.match(path, /^(?:[A-Za-z0-9_@+.-]+\/)*[A-Za-z0-9_@+.-]+$/);
  assert.ok(path.split('/').every(part => part !== '.' && part !== '..' && !part.startsWith('.')));
  const url = new URL(path, origin); assert.ok(url.href.startsWith(origin));
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(45000) });
  assert.equal(response.status, 200); assert.equal(response.url, url.href);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; assert.ok(size <= max); chunks.push(chunk); }
  const bytes = Buffer.concat(chunks); assert.equal(sha(bytes), digest); return bytes;
}
try {
  save();
  const release = JSON.parse(await fetchBytes('site-release.json', 8 << 20, report.target.releaseSHA256));
  const inventory = JSON.parse(await fetchBytes('site-inventory.json', 8 << 20, report.target.inventorySHA256));
  for (const item of [release, inventory]) assert.equal(item.source.commit, report.target.commit);
  assert.equal(release.routes.workbench, 'workbench.html'); assert.equal(release.nativeBuild.profile, 'r1');
  assert.ok(Array.isArray(inventory.files) && inventory.files.length === 964);
  const files = new Map(inventory.files.map(file => [file.path, file])); assert.equal(files.size, inventory.files.length);
  const read = async path => { const file = files.get(path); assert.ok(file && file.bytes <= 4 << 20);
    const bytes = await fetchBytes(path, file.bytes, file.sha256); assert.equal(bytes.length, file.bytes); return bytes; };
  const manifest = JSON.parse(await read('agent-manifest.json'));
  assert.equal(manifest.profile, 'r1'); assert.equal(manifest.examples.length, 1);
  const example = manifest.examples[0]; assert.equal(example.source, 'examples/synthetic-route-cost.ts');
  assert.equal(example.evidence, 'synthetic_fixture');
  const source = (await read(example.source)).toString('utf8'), inputs = JSON.parse(await read(example.inputs));
  report.reference = { sourcePath: example.source, sourceSHA256: sha(source), inputsSHA256: sha(JSON.stringify(inputs)) };
  phase = 'browser-launch';
  const { chromium } = await import('playwright'); browser = await chromium.launch({ headless: true });
  report.browserVersion = browser.version(); context = await browser.newContext({ viewport: report.profile.viewport, serviceWorkers: 'block' });
  page = await context.newPage(); page.setDefaultTimeout(90000);
  let requests = [], external = 0, failures = 0; const pending = [];
  context.on('request', request => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith('blob:' ) && !url.startsWith('data:')) external++;
    if (requests.length >= 2000) { failures++; return; }
    requests.push({ request, state: 'pending', sizes: null });
  });
  context.on('requestfinished', request => {
    const item = requests.find(value => value.request === request); if (!item) return;
    item.state = 'finished'; pending.push(request.sizes().then(sizes => {
      if (Object.values(sizes).every(value => Number.isFinite(value) && value >= 0)) item.sizes = sizes;
    }).catch(() => {}));
  });
  context.on('requestfailed', request => { failures++; const item = requests.find(value => value.request === request); if (item) item.state = 'failed'; });
  for (const temperature of ['cold', 'warm']) {
    phase = temperature + '-navigation'; const start = performance.now(), first = requests.length;
    const pass = report.passes[temperature] = { state: 'running', milestonesMs: {} }; save();
    const mark = name => { pass.milestonesMs[name] = performance.now() - start; };
    const response = await page.goto(new URL('workbench.html?mode=standalone', origin).href, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200); mark('domContentLoaded');
    await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
    await page.locator('#source-pane textarea:visible:not([readonly]):not([disabled])').first().waitFor(); mark('shellEditable');
    await page.waitForFunction(() => !!window.crystalDeveloper); mark('facadeReady');
    let sequence = 0;
    const send = async (method, args = {}) => {
      const requestId = 'readiness:' + ++sequence;
      const result = await page.evaluate(command => window.crystalDeveloper.dispatch(command),
        { protocolVersion: 1, requestId, method, arguments: args });
      assert.equal(result.requestId, requestId); assert.equal(result.ok, true); return result.value;
    };
    const capabilities = await send('getCapabilities'); assert.equal(capabilities.identity.releaseId, release.nativeBuild.releaseId);
    const oldSource = await send('getSource'), oldInput = await send('getInputs');
    const selectedInput = await send('setInputs', { expectedRevision: oldInput.revision, inputs });
    const selectedSource = await send('setSource', { expectedRevision: oldSource.revision, source });
    assert.equal(selectedSource.hash, sha(source));
    const binding = { sourceRevision: selectedSource.revision, inputRevision: selectedInput.revision };
    phase = temperature + '-validation'; mark('validationStart');
    const validation = await send('validate', binding); assert.equal(validation.accepted, true); assert.equal(validation.executed, false);
    assert.equal(validation.stale, false); assert.equal(validation.sourceHash, selectedSource.hash); assert.equal(validation.inputHash, selectedInput.hash);
    mark('validationComplete'); phase = temperature + '-study'; mark('submissionStart');
    const submitted = await send('submitRun', { ...binding, idempotencyKey: 'readiness:' + temperature, mode: 'visual' }); mark('submissionReturned');
    let run; const deadline = Date.now() + 120000;
    do { run = await send('getRun', { runId: submitted.runId });
      if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(run.state)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.equal(run.state, 'succeeded'); assert.equal(run.sourceHash, selectedSource.hash); assert.equal(run.inputHash, selectedInput.hash);
    mark('terminalSucceeded');
    const listed = await send('listArtifacts', { runId: run.runId });
    const summary = listed.artifacts.find(item => item.name === 'study-summary'); assert.ok(summary);
    const inspected = await send('readArtifact', { runId: run.runId, artifactId: summary.id, offset: 0, limit: 1000 });
    assert.ok(inspected.rows.length > 0); mark('firstReferenceInspected');
    phase = temperature + '-observation';
    await page.waitForLoadState('networkidle', { timeout: 30000 }); await Promise.all(pending);
    const timings = await page.evaluate(() => ({ heap: performance.memory ? {
      usedJSHeapSize: performance.memory.usedJSHeapSize, totalJSHeapSize: performance.memory.totalJSHeapSize,
      jsHeapSizeLimit: performance.memory.jsHeapSizeLimit } : null,
      resources: performance.getEntriesByType('resource').slice(0, 2000).map(entry => ({
        transferSize: entry.transferSize, encodedBodySize: entry.encodedBodySize, decodedBodySize: entry.decodedBodySize })) }));
    const recent = requests.slice(first), known = recent.filter(item => item.sizes);
    pass.transfer = { requests: recent.length, sizeKnown: known.length, sizeUnknown: recent.length - known.length,
      responseBodyBytes: known.reduce((n, item) => n + item.sizes.responseBodySize, 0),
      responseHeaderBytes: known.reduce((n, item) => n + item.sizes.responseHeadersSize, 0),
      resourceTimingEntries: timings.resources.length, resourceTransferBytes: timings.resources.reduce((n, item) => n + item.transferSize, 0),
      resourceEncodedBytes: timings.resources.reduce((n, item) => n + item.encodedBodySize, 0),
      resourceDecodedBytes: timings.resources.reduce((n, item) => n + item.decodedBodySize, 0) };
    pass.heap = timings.heap; assert.equal(external, 0); assert.equal(failures, 0);
    pass.state = 'passed'; save();
  }
  phase = 'cleanup'; await page.evaluate(() => window.crystalWorkbench.dispose());
  await context.close(); context = undefined; await browser.close(); browser = undefined;
  phase = 'final-origin-binding';
  await fetchBytes('site-release.json', 8 << 20, report.target.releaseSHA256);
  await fetchBytes('site-inventory.json', 8 << 20, report.target.inventorySHA256);
  report.cleanup = 'closed'; report.state = 'passed'; save();
} catch {
  report.state = 'failed'; report.failedPhase = phase; save(); process.exitCode = 1;
} finally {
  try { if (context) await context.close(); } catch { report.cleanupFailure = true; }
  try { if (browser) await browser.close(); } catch { report.cleanupFailure = true; }
  save();
}
