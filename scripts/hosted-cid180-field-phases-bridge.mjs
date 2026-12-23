import { runNativeCapturedChainB, inspectCapturedChainBProject, capturedChainBNativeSnapshot } from '../packages/sdk/src/chain-b-native.mjs';
import { compareCID180Artifacts } from './compare-cid180-artifacts.mjs';

// The loopback bridge accepts only the fixed captured study. Errors carry fixed phase codes.
export async function compareCapturedCID180(request) {
  const fail = code => { throw Error('SDK_BRIDGE_' + code); };
  if (request?.version !== 1 || request.capture?.cid !== '180' ||
      request.capture?.sha256 !== '2c66595976c870176a485010290e5bf0409e74fbce2ea2b4410cf890f19ae42e' ||
      request.options?.forceFieldTable !== 'MMFF94' || request.options?.maxIterations !== 1000 ||
      request.options?.conformerCount !== 2 || typeof request.project !== 'string') fail('INPUT');
  let inspected;
  try { inspected = await inspectCapturedChainBProject(request.project); } catch { fail('INSPECT'); }
  let browser;
  try { browser = inspected.evidence.result.outputs[0].artifact.value; } catch { fail('INSPECT'); }
  if (browser.captureSHA256 !== request.capture.sha256 || browser.graphSHA256 !== 'e73555c9b358af67eebf15fb269bbb0541fc1e2c951a818a6290d28b610f4a83' ||
      browser.parameters.forceFieldTable !== 'MMFF94' || browser.parameters.maxIterations !== 1000 ||
      browser.parameters.conformerCount !== 2) fail('BINDING');
  const before = capturedChainBNativeSnapshot();
  let nativeResult;
  try { nativeResult = await runNativeCapturedChainB({ version:1, capture:request.capture, options:request.options }); }
  catch { fail('RUN'); }
  const after = capturedChainBNativeSnapshot();
  if (after.workersStarted - before.workersStarted !== 1 || after.workersExited - before.workersExited !== 1 ||
      after.running !== 0 || after.queued !== 0) fail('LIFECYCLE');
  try {
    const native = nativeResult.evidence.result.outputs[0].artifact;
    const browserArtifact = inspected.evidence.result.outputs[0].artifact;
    return { browserHash:browserArtifact.sha256, nativeHash:native.sha256,
      nativeCandidate:native.value.attempts.find(a => a.seed === native.value.selectedSeed && a.status === 'success')?.candidateSHA256,
      browserSeed:browser.selectedSeed, nativeSeed:native.value.selectedSeed,
      comparison:compareCID180Artifacts(browser, native.value) };
  } catch { fail('SUMMARY'); }
}
