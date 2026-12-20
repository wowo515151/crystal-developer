import { startBrowserCapturedChainB } from '../../../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';
import { inspectCapturedChainBProject } from '../../../packages/chains/src/chain-b-study.ts';
import { readCapturedChainBReplay, compareCapturedChainBReplay } from '../../../packages/chains/src/chain-b-replay.ts';

// Only completion of the fixed browser host can issue a result for saving.
const issued = new WeakMap(), replayParents = new WeakMap();
const cancelled = () => Object.assign(Error('Cancelled.'), { code: 'CANCELLED' });
export async function runBrowserCapturedChainB(request, signal) {
  const task = startBrowserCapturedChainB(request, signal);
  const project = await task.result;
  const inspected = await inspectCapturedChainBProject(project, signal);
  if (signal.aborted) throw cancelled();
  const result = Object.freeze({ ...inspected, trust: 'native-produced' });
  issued.set(result, project);
  return result;
}
export function exportIssuedBrowserChainB(result) {
  const project = issued.get(result);
  if (!project) throw Object.assign(Error('Fresh native B result required.'), { code: 'VALIDATION_FAILED' });
  return project;
}
export function exportIssuedBrowserChainBInitial(result) {
  if (replayParents.has(result)) throw Object.assign(Error('Replay requires its lineage save.'), { code: 'VALIDATION_FAILED' });
  return exportIssuedBrowserChainB(result);
}
export function exportIssuedBrowserChainBReplay(result, parentSHA256) {
  if (replayParents.get(result) !== parentSHA256)
    throw Object.assign(Error('Matching fresh replay required.'), { code: 'VALIDATION_FAILED' });
  return exportIssuedBrowserChainB(result);
}
export async function runBrowserChainBReplay(project, preview, signal) {
  const verified = await readCapturedChainBReplay(project, signal);
  if (JSON.stringify(verified) !== JSON.stringify(preview))
    throw Object.assign(Error('Replay source changed.'), { code: 'VALIDATION_FAILED' });
  const result = await runBrowserCapturedChainB(verified.request, signal);
  const comparison = await compareCapturedChainBReplay(verified, exportIssuedBrowserChainB(result), signal);
  if (signal.aborted) throw cancelled();
  replayParents.set(result, verified.projectSHA256);
  return { result, comparison };
}
