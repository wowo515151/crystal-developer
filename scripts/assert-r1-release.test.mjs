import test from 'node:test';
import assert from 'node:assert/strict';
import { assertR1ReleaseEvidence } from './assert-r1-release.mjs';
const h = char => char.repeat(64);
function fixture() {
  const source = { repository: 'owner/repo', ref: 'refs/heads/main', commit: 'a'.repeat(40), workflowRunId: '123', workflowRunAttempt: '1' };
  return { release: { releaseId: 'r1-fixture', source, capabilityScope: { nativeBuild: { r1Enabled: true } }, moduleInventory: { path: 'module-inventory.json', sha256: h('b') } },
    inputs: { build: { builds: 1, nativeProfile: { r1Enabled: true, allowLoopbackTestOrigin: false } } },
    inventory: { files: [{ path: 'module-inventory.json', sha256: h('b') }] }, releaseSHA256: h('c'), inventorySHA256: h('d'),
    evidence: { state: 'succeeded', mode: 'existing-artifact', artifactMode: 'existing-dist-without-rebuild',
      sourceRepository: source.repository, sourceCommit: source.commit, sourceRef: source.ref, workflowRunId: '123', workflowRunAttempt: '1',
      productionBinding: { releaseId: 'r1-fixture', releaseSHA256: h('c'), inventorySHA256: h('d'), moduleInventorySHA256: h('b'), builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false },
      typeDiagnostics: [], cleanupFailures: [], hostedCleanupFailures: [], pageErrors: [], consoleErrors: [], externalRequests: [], requestFailures: [],
      equivalence: { scientificRows: 2, scientificDataSHA256: h('e'), sourceHash: h('f'), inputHash: h('a') },
      headlessLoaded: { chunks: [{ sha256: h('f') }], inventorySHA256: h('b'), packages: ['typescript'], workers: 2 },
      checks: [
        'Exact original reference agrees on all normalized scientific fields/conditions/provenance/hashes',
        'Headless descriptors are successful data outputs with rendering not requested',
        'Actual SDK view acknowledgements distinguish headless presentation without science failure',
        'Loaded main/Worker module receipts exclude all graphical packages from actual headless execution',
        'Explicit close removes facade and drains actual active compiler/VM/session resources',
        'Pagehide closes old active Workers and a fresh inert session can reopen',
        'synthetic strict graph', 'synthetic binding', 'synthetic HTML', 'synthetic no autorun',
      ].map(name => ({ name, state: 'passed' })) } };
}
test('only the exact current production artifact evidence can bind an R1 release', () => {
  assert.equal(assertR1ReleaseEvidence(fixture()).checks, 10);
  for (const mutate of [
    value => value.evidence.sourceCommit = 'f'.repeat(40), value => value.evidence.workflowRunAttempt = '2',
    value => value.evidence.productionBinding.releaseSHA256 = h('e'), value => value.inventory.files[0].sha256 = h('f'),
    value => value.evidence.mode = 'fixture', value => value.inputs.build.nativeProfile.allowLoopbackTestOrigin = true,
    value => value.evidence.requestFailures.push({ code: 'FAILED' }), value => delete value.evidence.hostedCleanupFailures,
    value => value.evidence.headlessLoaded.packages.push('react'), value => value.evidence.headlessLoaded.chunks = [],
    value => value.evidence.equivalence.scientificRows = 0, value => value.evidence.checks[0].state = 'failed',
    value => value.evidence.checks[0].name = 'substituted unrelated check',
  ]) { const value = fixture(); mutate(value); assert.throws(() => assertR1ReleaseEvidence(value)); }
});
