import { runNativeCapturedChainB, inspectCapturedChainBProject, capturedChainBNativeSnapshot } from '../packages/sdk/src/chain-b-native.mjs';
import { compareCID180Artifacts } from './compare-cid180-artifacts.mjs';

// Loopback only. The browser project is inspected as untrusted data before native execution.
export async function compareCapturedCID180(request) {
  if (request.version !== 1 || request.capture?.cid !== '180' ||
      request.options?.forceFieldTable !== 'MMFF94' || request.options?.maxIterations !== 1000 ||
      request.options?.conformerCount !== 2 || typeof request.project !== 'string') throw Error('CID180_INPUT');
  const inspected = await inspectCapturedChainBProject(request.project);
  const browser = inspected.evidence.result.outputs[0].artifact.value;
  if (browser.captureSHA256 !== request.capture.sha256 || browser.parameters.forceFieldTable !== 'MMFF94' ||
      browser.parameters.maxIterations !== 1000 || browser.parameters.conformerCount !== 2) throw Error('CID180_BINDING');
  const before = capturedChainBNativeSnapshot();
  const nativeResult = await runNativeCapturedChainB({ version:1, capture:request.capture, options:request.options });
  const after = capturedChainBNativeSnapshot();
  if (after.workersStarted - before.workersStarted !== 1 || after.workersExited - before.workersExited !== 1 ||
      after.running !== 0 || after.queued !== 0) throw Error('CID180_LIFECYCLE');
  const native = nativeResult.evidence.result.outputs[0].artifact;
  const browserArtifact = inspected.evidence.result.outputs[0].artifact;
  return { browserHash:browserArtifact.sha256, nativeHash:native.sha256,
    nativeCandidate:native.value.attempts.find(a => a.seed === native.value.selectedSeed && a.status === 'success')?.candidateSHA256,
    browserSeed:browser.selectedSeed, nativeSeed:native.value.selectedSeed,
    comparison:compareCID180Artifacts(browser, native.value) };
}
