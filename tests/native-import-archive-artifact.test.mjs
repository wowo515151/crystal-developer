import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async value => sha(value);
const output = generateNativeContracts();
const generated = output['packages/contracts/generated/validators.mjs'];
const declarations = output['packages/sdk/generated/crystal.d.ts'];
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-archive-artifact-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generated, { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const url = new URL(specifier, context.parentURL);
    if (url.pathname.endsWith('/packages/sdk/generated/crystal.d.ts') && url.search === '?raw')
      return { url: 'data:text/javascript,' + encodeURIComponent('export default ' + JSON.stringify(declarations)), shortCircuit: true };
    const target = path.resolve(fileURLToPath(url));
    if (target === validator || target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    const resolved = next(specifier, context);
    return target.endsWith('.json') ? { ...resolved, importAttributes: { type: 'json' } } : resolved;
  },
  load(url, context, next) {
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(generated));
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);

test('host archive command pages verified detached evidence after project reopen', async () => {
  const [{ WorkbenchSession }, { R1Workbench }, { WorkbenchProjectSession }, { MemoryProjectBackend },
    { createOwnedProjectStore, ownedProjectSchemaPins }, { MemoryArtifactBackend }, { canonical },
    { ResearchPackageArchive, MemoryResearchPackageArchiveBackend }, { createProjectResearchPackage, restoreProjectResearchPackageInert },
    { createAutomation }] = await Promise.all([
    local('apps/headless/src/workbench-session.ts'), local('apps/headless/src/r1-workbench.ts'),
    local('apps/headless/src/project-session.ts'), local('packages/projects/src/store.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/artifacts/src/store.ts'),
    local('packages/imports/src/json.ts'), local('apps/headless/src/import-package-archive.ts'),
    local('apps/headless/src/project-research-package.ts'), local('apps/headless/src/automation.ts')
  ]);
  const services = { hash, timestamp: () => '2026-12-19T00:00:00.000Z' };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const sourceText = '// Fictional inert archive inspection.\n';
  const inputs = { costScenarios: { inspection: { outcome: 'failed', unknown: null } } };
  const document = { source: { documentId: 'doc:archive', revision: 1, source: sourceText, hash: sha(sourceText) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: sha(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  await store.create('project:origin', 'Archive fixture', document);
  const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
    sources: [], methodId: 'inspection:inert', methodVersion: '1', inputIds: [], limitations: ['Fictional, unqualified.'] };
  const value = { outcome: 'failed', unknown: null, note: 'Evidence 😀 retained.' };
  const payload = { format: 'json', kind: 'json', value, rowType: 'generic', source: document.source, provenance };
  const summary = { id: 'artifact:archive', runId: 'run:archive', kind: 'json', name: 'Inert evidence', status: 'partial',
    hash: sha(canonical(payload)), bytes: Buffer.byteLength(canonical(value)), mediaType: 'application/json', provenance };
  const { defaultRunBudget } = await local('packages/runner/src/run-controller.ts');
  const manifest = { schema: 1, runId: summary.runId, state: 'failed', sourceHash: document.source.hash, inputHash: document.input.hash,
    emittedHash: null, releaseId: 'fixture:archive', versions: { sdk: 'fixture', compiler: null, runtime: null, algorithms: [] },
    seed: 0, budget: defaultRunBudget, packs: [], models: [], scenarios: [], coverage: { fixture: 'inert' }, diagnostics: [],
    artifacts: [{ id: summary.id, hash: summary.hash, bytes: summary.bytes, status: summary.status }] };
  await store.finalize('project:origin', 1, { runId: summary.runId, projectRevision: 1, source: document.source,
    input: document.input, packs: [], state: 'failed', emittedJavaScript: null, artifacts: [summary], manifest });
  const packaged = await createProjectResearchPackage(store, 'project:origin',
    { packageId: 'package:archive', createdAt: services.timestamp(), producer: { id: 'fixture:archive', version: '1' } }, hash,
    async run => ({ runId: run.runId, events: { status: 'unavailable', reason: 'not-retained' }, artifacts: [
      { artifactId: summary.id, status: 'retained', summary, source: document.source, format: 'json', kind: 'json',
        rowType: 'generic', provenance, value, durability: 'memory' }] }));
  const restored = await restoreProjectResearchPackageInert(store, packaged.text,
    { newProjectId: 'project:copy', packs: [], input: document.input, signal: new AbortController().signal }, hash, null);
  const archive = new ResearchPackageArchive(new MemoryResearchPackageArchiveBackend(), hash);
  await archive.saveImported({ projectId: 'project:copy', revisionHash: restored.state.project.revisions.at(-1).hash, text: packaged.text });
  const project = await WorkbenchProjectSession.open(store, 'project:copy', 'Unused', document);
  const environment = { services: { hashText: hash }, close() {} };
  const r1 = new R1Workbench(project, environment, store.backend, { identity: { releaseId: 'fixture:archive' } }, true, []);
  const session = new WorkbenchSession('headless', new MemoryArtifactBackend(), 'fixture', 'fixture', r1, archive);
  const host = createAutomation(session);
  const before = await store.export('project:copy');
  const selector = { runId: summary.runId, artifactId: summary.id }, digest = sha(packaged.text);
  const request = { offsetUTF16: 0, limitUTF16: 137, expectedSHA256: digest, artifact: selector };
  let offset = 0, body = '';
  do {
    const page = await host.readImportArtifactEvidence({ ...request, offsetUTF16: offset });
    assert.equal(page.projectId, 'project:copy'); assert.equal(page.sha256, digest);
    assert.deepEqual(page.artifact, selector); assert.equal(page.trust, 'inert-user-data');
    assert.equal(page.offsetUTF16, offset); assert.ok(page.nextOffsetUTF16 > offset);
    body += page.text; offset = page.nextOffsetUTF16;
    if (page.complete) { assert.equal(offset, page.totalUTF16); break; }
  } while (true);
  const evidence = JSON.parse(body);
  assert.equal(evidence.originalProjectId, 'project:origin'); assert.equal(evidence.runId, summary.runId);
  assert.deepEqual(evidence.source, document.source); assert.deepEqual(evidence.summary, summary);
  assert.deepEqual(evidence.value, value); assert.deepEqual(evidence.provenance, provenance);
  await assert.rejects(host.readImportArtifactEvidence({ ...request, expectedSHA256: '0'.repeat(64) }), { code: 'REVISION_CONFLICT' });
  await assert.rejects(host.readImportArtifactEvidence({ ...request, artifact: { ...selector, runId: 'run:other' } }), { code: 'UNAVAILABLE' });
  await assert.rejects(host.readImportArtifactEvidence({ ...request, expectedSHA256: undefined }), { code: 'SERIALIZATION_INVALID' });
  await assert.rejects(host.readImportArtifactEvidence({ ...request, artifact: { ...selector, extra: true } }), { code: 'VALIDATION_FAILED' });
  const raw = await host.readImportArchive({ offsetUTF16: 0, limitUTF16: 137 });
  assert.equal(raw.text, packaged.text.slice(0, 137)); assert.equal(raw.artifact, undefined);
  assert.equal(await store.export('project:copy'), before);
  const omitted = await createProjectResearchPackage(store, 'project:origin',
    { packageId: 'package:omitted', createdAt: services.timestamp(), producer: { id: 'fixture:archive', version: '1' } }, hash);
  const missing = await restoreProjectResearchPackageInert(store, omitted.text,
    { newProjectId: 'project:missing', packs: [], input: document.input, signal: new AbortController().signal }, hash, null);
  await archive.saveImported({ projectId: 'project:missing', revisionHash: missing.state.project.revisions.at(-1).hash, text: omitted.text });
  const missingProject = await WorkbenchProjectSession.open(store, 'project:missing', 'Unused', document);
  const missingR1 = new R1Workbench(missingProject, environment, store.backend, { identity: { releaseId: 'fixture:archive' } }, true, []);
  const missingSession = new WorkbenchSession('headless', new MemoryArtifactBackend(), 'fixture', 'fixture', missingR1, archive);
  await assert.rejects(createAutomation(missingSession).readImportArtifactEvidence({ ...request, expectedSHA256: sha(omitted.text) }), { code: 'UNAVAILABLE' });
  const foreignProject = await WorkbenchProjectSession.open(store, 'project:origin', 'Unused', document);
  const foreignR1 = new R1Workbench(foreignProject, environment, store.backend, { identity: { releaseId: 'fixture:archive' } }, true, []);
  const foreignSession = new WorkbenchSession('headless', new MemoryArtifactBackend(), 'fixture', 'fixture', foreignR1, archive);
  await assert.rejects(createAutomation(foreignSession).readImportArtifactEvidence(request), { code: 'UNAVAILABLE' });
  await foreignSession.dispose();
  await missingSession.dispose();
  await session.dispose();
});
