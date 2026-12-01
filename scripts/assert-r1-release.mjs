import assert from 'node:assert/strict';

/** Called only after the release, final inventory and workflow identities were independently verified. */
export function assertR1ReleaseEvidence({ release, inputs, inventory, evidence, releaseSHA256, inventorySHA256 }) {
  assert.equal(release.capabilityScope?.nativeBuild?.r1Enabled, true);
  assert.equal(inputs.build.builds, 1);
  assert.equal(inputs.build.nativeProfile.r1Enabled, true);
  assert.equal(inputs.build.nativeProfile.allowLoopbackTestOrigin, false);
  assert.equal(evidence.state, 'succeeded');
  assert.equal(evidence.artifactMode, 'existing-dist-without-rebuild');
  assert.equal(evidence.mode, 'existing-artifact');
  const source = release.source;
  for (const [field, sourceField] of [['sourceRepository', 'repository'], ['sourceCommit', 'commit'], ['sourceRef', 'ref'], ['workflowRunId', 'workflowRunId'], ['workflowRunAttempt', 'workflowRunAttempt']]) {
    assert.equal(evidence[field], source[sourceField], 'Headless evidence is from another release/run/attempt');
  }
  assert.match(releaseSHA256, /^[a-f0-9]{64}$/); assert.match(inventorySHA256, /^[a-f0-9]{64}$/);
  const descriptor = release.moduleInventory;
  assert.equal(descriptor?.path, 'module-inventory.json'); assert.match(descriptor.sha256, /^[a-f0-9]{64}$/);
  const indexed = inventory.files.filter(file => file.path === descriptor.path);
  assert.equal(indexed.length, 1); assert.equal(indexed[0].sha256, descriptor.sha256);
  assert.deepEqual(evidence.productionBinding, { releaseId: release.releaseId, releaseSHA256, inventorySHA256,
    moduleInventorySHA256: descriptor.sha256, builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false });
  for (const name of ['typeDiagnostics', 'cleanupFailures', 'hostedCleanupFailures', 'pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures']) {
    assert.deepEqual(evidence[name], [], 'Headless release has missing or unsuccessful ' + name);
  }
  assert.ok(evidence.equivalence?.scientificRows > 0);
  assert.match(evidence.equivalence.scientificDataSHA256, /^[a-f0-9]{64}$/);
  assert.match(evidence.equivalence.sourceHash, /^[a-f0-9]{64}$/);
  assert.match(evidence.equivalence.inputHash, /^[a-f0-9]{64}$/);
  assert.ok(Array.isArray(evidence.headlessLoaded?.chunks) && evidence.headlessLoaded.chunks.length > 0);
  assert.equal(evidence.headlessLoaded.inventorySHA256, descriptor.sha256);
  const forbidden = new Set(['react', 'react-dom', 'scheduler', 'monaco-editor', '3dmol', 'cytoscape', 'chart.js', '@tanstack/react-table']);
  assert.ok(Array.isArray(evidence.headlessLoaded.packages));
  assert.deepEqual(evidence.headlessLoaded.packages.filter(name => forbidden.has(name)), []);
  assert.ok(evidence.headlessLoaded.workers >= 2);
  assert.ok(Array.isArray(evidence.checks) && evidence.checks.length === 10);
  assert.ok(evidence.checks.every(check => check.state === 'passed'));
  for (const name of [
    'Exact original reference agrees on all normalized scientific fields/conditions/provenance/hashes',
    'Headless descriptors are successful data outputs with rendering not requested',
    'Actual SDK view acknowledgements distinguish headless presentation without science failure',
    'Loaded main/Worker module receipts exclude all graphical packages from actual headless execution',
    'Explicit close removes facade and drains actual active compiler/VM/session resources',
    'Pagehide closes old active Workers and a fresh inert session can reopen',
  ]) assert.equal(evidence.checks.filter(check => check.name === name).length, 1, 'Missing or duplicate required production check');
  return { sourceCommit: source.commit, runId: source.workflowRunId, releaseId: release.releaseId,
    releaseSHA256, inventorySHA256, moduleInventorySHA256: descriptor.sha256,
    checks: evidence.checks.length, scientificDataSHA256: evidence.equivalence.scientificDataSHA256 };
}
