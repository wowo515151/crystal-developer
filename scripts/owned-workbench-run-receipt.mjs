const shaPattern = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
const probePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const phaseScopes = [
  ['stock-boot', 'selection-save', 'selection-reopen'],
  ['static-serving']
];

export function createOwnedWorkbenchRunReceipt({ sourceCommit, expectedSHA, profileSHA256,
  expectedProfileSHA256, probe, runId, buildManifestSHA256, phaseScope, resultStatus }) {
  if (!commitPattern.test(sourceCommit ?? '') || sourceCommit !== expectedSHA) {
    throw new Error('Receipt source commit mismatch');
  }
  if (!shaPattern.test(profileSHA256 ?? '') || profileSHA256 !== expectedProfileSHA256) {
    throw new Error('Receipt profile digest mismatch');
  }
  if (!probePattern.test(probe ?? '') || typeof runId !== 'string' || !/^[1-9]\d{0,20}$/.test(runId)) {
    throw new Error('Receipt run identity mismatch');
  }
  if (!shaPattern.test(buildManifestSHA256 ?? '') || !Array.isArray(phaseScope) ||
    !phaseScopes.some(scope => scope.length === phaseScope.length &&
      scope.every((phase, index) => phaseScope[index] === phase))) {
    throw new Error('Receipt scope or manifest mismatch');
  }
  if (resultStatus !== 'passed') throw new Error('Receipt result is not passed');
  const frozenPhaseScope = Object.freeze([...phaseScope]);
  return Object.freeze({ schema: 'owned-workbench-run-receipt@1', sourceCommit, profileSHA256,
    probe, runId, buildManifestSHA256, phaseScope: frozenPhaseScope, resultStatus });
}
