import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.equal(process.env.DATAVIEWER_READINESS_BOUND, 'true');
const origin = 'https://wowo515151.github.io/crystal-developer/';
const sha = text => createHash('sha256').update(text).digest('hex');
const source = '// Authored inert public package fixture.\nexport default async function main() { throw new Error("INERT_FIXTURE_MUST_NOT_RUN"); }\n';
const report = { schema: 1, state: 'running', verifierCommit: process.env.GITHUB_SHA, verifierRun: process.env.GITHUB_RUN_ID,
  target: { run: '51440325522', commit: 'e30a1204735b954ab3e319a6eb49501094c76a78', artifact: '17708556861',
    releaseSHA256: '2521393fa3d2db11b7e9379aec5571200719fa8932da7791d5670ee785bcc53e',
    inventorySHA256: '0523240f8dad9027fbf5903f41ce779c9fdce8c844c2844b92f44a0a23a9f976' },
  scope: 'authored disposable browser-context research package; inert staged import only', checks: [],
  limitations: ['No study submission, solver, replay, external provider or private project.',
    'Imported package remains incomplete and unqualified. This check does not establish full dependency or rights closure.'] };
const save = () => { mkdirSync('dataviewer-inert-package-evidence', { recursive: true });
  writeFileSync('dataviewer-inert-package-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
let browser, context, phase = 'binding';
async function metadata(path, digest) {
  const response = await fetch(new URL(path, origin), { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(45000) });
  assert.equal(response.status, 200);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; assert.ok(size <= 8 << 20); chunks.push(chunk); }
  const bytes = Buffer.concat(chunks); assert.equal(sha(bytes), digest); return JSON.parse(bytes);
}
const pass = (name, detail = {}) => { report.checks.push({ name, ...detail }); save(); };
try {
  save();
  const release = await metadata('site-release.json', report.target.releaseSHA256);
  const inventory = await metadata('site-inventory.json', report.target.inventorySHA256);
  for (const item of [release, inventory]) assert.equal(item.source.commit, report.target.commit);
  assert.equal(release.nativeBuild.profile, 'r1'); assert.equal(release.routes.workbench, 'workbench.html');
  pass('exact-origin-metadata');
  phase = 'browser';
  const { chromium } = await import('playwright'); browser = await chromium.launch({ headless: true });
  report.browserVersion = browser.version(); context = await browser.newContext({ serviceWorkers: 'block' });
  let external = 0;
  await context.route('**/*', route => {
    const address = route.request().url();
    if (!address.startsWith(origin)) { external++; return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(90000);
  const nav = await page.goto(new URL('workbench.html?mode=standalone', origin).href, { waitUntil: 'domcontentloaded' });
  assert.equal(nav?.status(), 200);
  await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
  await page.waitForFunction(() => !!window.crystalDeveloper);
  let sequence = 0;
  const dispatch = async (method, args = {}, expectFailure = false) => {
    const requestId = 'inert-package:' + ++sequence;
    const response = await page.evaluate(command => window.crystalDeveloper.dispatch(command),
      { protocolVersion: 1, requestId, method, arguments: args });
    assert.equal(response.requestId, requestId);
    if (expectFailure) { assert.equal(response.ok, false); return response.error?.code; }
    if (response.ok !== true) {
      const code = response.error?.code;
      throw Object.assign(new Error(), { code: ['VALIDATION_FAILED', 'RESOURCE_LIMIT', 'REVISION_CONFLICT',
        'DEPENDENCY_UNAVAILABLE', 'CANCELLED', 'UNAVAILABLE', 'UNSUPPORTED_CAPABILITY', 'ARTIFACT_NOT_FOUND'].includes(code) ? code : 'UNCLASSIFIED' });
    }
    return response.value;
  };
  const caps = await dispatch('getCapabilities'); assert.equal(caps.identity.releaseId, release.nativeBuild.releaseId);
  for (const method of ['exportResearchPackage', 'stageImport', 'writeImportChunk', 'importResearchPackage']) assert.ok(caps.methods.includes(method));
  phase = 'authored-source';
  const initial = await dispatch('getSource');
  const authored = await dispatch('setSource', { expectedRevision: initial.revision, source });
  assert.equal(authored.hash, sha(source));
  const inputs = await dispatch('getInputs');
  phase = 'export-dispatch';
  const artifact = await dispatch('exportResearchPackage');
  phase = 'export-read';
  let text = '', offset = 0, complete = false;
  for (let n = 0; n < 256; n++) {
    const part = await dispatch('readArtifact', { runId: artifact.runId, artifactId: artifact.id, offset, limit: 1000 });
    assert.equal(part.offset, offset); assert.equal(part.rows.length, 1);
    const row = part.rows[0]; assert.equal(row.format, 'json-text'); assert.equal(row.encoding, 'utf-16');
    text += row.text; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
    assert.equal(row.nextOffset, offset + row.text.length);
    if (!part.truncated) { assert.equal(row.nextOffset, part.total); complete = true; break; }
    assert.ok(row.nextOffset > offset); offset = row.nextOffset;
  }
  assert.ok(complete);
  phase = 'export-parse';
  const pkg = JSON.parse(text); assert.equal(pkg.format, 'crystal-research-package'); assert.equal(pkg.packageVersion, 1);
  phase = 'export-source-identity';
  const entry = pkg.entries.find(item => item.id === 'entry:source-snapshot');
  assert.equal(entry?.availability, 'included'); const snapshot = JSON.parse(entry.data);
  assert.equal(snapshot.source, source); assert.equal(snapshot.hash, authored.hash);
  phase = 'export-replay-boundary';
  assert.equal(pkg.replayCompatibility.state, 'requires-dependencies');
  pass('export-source-identity', { packageId: pkg.packageId, transferSHA256: sha(text), bytes: Buffer.byteLength(text),
    sourceSHA256: authored.hash, entryCount: pkg.entries.length, completeness: pkg.completeness.state });
  const stage = async (body, digest = sha(body)) => {
    const handle = await dispatch('stageImport', { format: 'crystal-research-package', version: 1, bytes: Buffer.byteLength(body), sha256: digest });
    for (let start = 0; start < body.length;) {
      let end = Math.min(body.length, start + handle.maxChunkUTF16);
      if (end < body.length && /[\uD800-\uDBFF]/.test(body.charAt(end - 1))) end--;
      assert.ok(end > start); await dispatch('writeImportChunk', { handle: handle.handle, offsetUTF16: start, text: body.slice(start, end) }); start = end;
    }
    return handle.handle;
  };
  phase = 'negative-import';
  const malformed = await stage('{');
  assert.equal(await dispatch('importResearchPackage', { handle: malformed, newProjectId: 'project:malformed-public-fixture' }, true), 'VALIDATION_FAILED');
  const altered = JSON.parse(text); altered.entries.find(item => item.id === 'entry:source-snapshot').data += ' ';
  const tampered = await stage(JSON.stringify(altered));
  assert.equal(await dispatch('importResearchPackage', { handle: tampered, newProjectId: 'project:tampered-public-fixture' }, true), 'VALIDATION_FAILED');
  pass('malformed-and-resealed-tamper-rejected');
  phase = 'inert-import';
  const handle = await stage(text);
  const imported = await dispatch('importResearchPackage', { handle, newProjectId: 'project:public-inert-fixture' });
  assert.equal(imported.imported, true); assert.equal(imported.executed, false); assert.equal(imported.replayPerformed, false);
  assert.equal(imported.activeProjectUnchanged, true); assert.equal(imported.scientificQualification, 'not-assessed');
  assert.equal(imported.transferSHA256, sha(text)); assert.equal(imported.transferBytes, Buffer.byteLength(text));
  assert.deepEqual(await dispatch('getSource'), authored); assert.deepEqual(await dispatch('getInputs'), inputs);
  assert.equal(external, 0);
  pass('inert-separate-import', { transferSHA256: imported.transferSHA256, transferBytes: imported.transferBytes,
    executed: imported.executed, replayPerformed: imported.replayPerformed, activeProjectUnchanged: imported.activeProjectUnchanged,
    scientificQualification: imported.scientificQualification, missingDependencyCount: imported.missingDependencyCount });
  phase = 'cleanup'; await page.evaluate(() => window.crystalWorkbench.dispose());
  await context.close(); context = undefined; await browser.close(); browser = undefined;
  phase = 'final-origin-binding';
  await metadata('site-release.json', report.target.releaseSHA256); await metadata('site-inventory.json', report.target.inventorySHA256);
  report.cleanup = 'closed'; report.state = 'passed'; save();
} catch (error) {
  report.state = 'failed'; report.failedPhase = phase;
  report.failureClass = ['VALIDATION_FAILED', 'RESOURCE_LIMIT', 'REVISION_CONFLICT', 'DEPENDENCY_UNAVAILABLE', 'CANCELLED',
    'UNAVAILABLE', 'UNSUPPORTED_CAPABILITY', 'ARTIFACT_NOT_FOUND', 'UNCLASSIFIED', 'ERR_ASSERTION'].includes(error?.code) ? error.code : 'UNCLASSIFIED';
  save(); process.exitCode = 1;
}
finally {
  try { if (context) await context.close(); } catch { report.cleanupFailure = true; }
  try { if (browser) await browser.close(); } catch { report.cleanupFailure = true; }
  save();
}
