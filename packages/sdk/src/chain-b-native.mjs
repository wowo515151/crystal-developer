// Explicit Node-only opt-in. Importing the default SDK does not enable this host.
export { runNativeCapturedChainB, inspectCapturedChainBProject, capturedChainBNativeSnapshot } from '../../../apps/headless/src/native-chain-b-host.mjs';
export { selectCapturedChainBCandidate } from '../../chains/src/chain-b-study.ts';
export { replayNativeCapturedChainB } from '../../../apps/headless/src/native-chain-b-replay.mjs';
export { readCapturedChainBReplay } from '../../chains/src/chain-b-replay.ts';
