import { readCapturedChainBReplay, compareCapturedChainBReplay } from '../../../packages/chains/src/chain-b-replay.ts';
import { runNativeCapturedChainB } from './native-chain-b-host.mjs';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

/** Explicit fresh execution through the fixed native host. Imported data never issues authority. */
export async function replayNativeCapturedChainB(raw, signal) {
  const fail = code => Object.assign(Error(code), { code });
  if (signal?.aborted) throw fail('CANCELLED');
  inspectJson(raw, { maxBytes: 1046528, maxDepth: 12, maxNodes: 512 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
    Object.keys(raw).length !== 2 || !Object.hasOwn(raw, 'version') || !Object.hasOwn(raw, 'project') ||
    raw.version !== 1 || typeof raw.project !== 'string')
    throw fail('VALIDATION_FAILED');
  const project = raw.project;
  const source = await readCapturedChainBReplay(project, signal);
  if (signal?.aborted) throw fail('CANCELLED');
  const result = await runNativeCapturedChainB(source.request, signal);
  const lineage = await compareCapturedChainBReplay(source, result.project, signal);
  if (signal?.aborted) throw fail('CANCELLED');
  return { trust: 'native-produced', project: result.project, lineage };
}
