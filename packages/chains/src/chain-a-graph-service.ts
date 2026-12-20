import { inspectJson } from '../../contracts/src/json.ts';
import { ChainAGraphController, chainAGraphPresets, type ChainAGraphPreset, type ChainAGraphExecutor } from './chain-a-graph-controller.ts';

export type ChainAGraphRequest = { case: ChainAGraphPreset };
export type ChainAGraphProjectInspectRequest = { project: string };
const scope = { scope: 'synthetic-fixture-only' as const, scientificAdmission: false as const };
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid typed graph request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Typed graph request cancelled.'), { code: 'CANCELLED' });
}

/** An explicit request starts a new fixed native preset. No graph or handle is accepted. */
export async function runDeclaredChainAGraph(request: ChainAGraphRequest, signal?: AbortSignal, execute?: ChainAGraphExecutor) {
  inspectJson(request, { maxBytes: 256, maxDepth: 3, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request, 'case') && chainAGraphPresets.includes(request.case));
  const name = request.case;
  active(signal);
  const controller = new ChainAGraphController(execute), cancel = () => controller.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await controller.run(name); active(signal);
    const evidence = controller.state.evidence;
    check(evidence && !evidence.imported);
    const project = await controller.export(); active(signal); check(typeof project === 'string');
    return { trust: 'native-produced' as const, ...scope, study: evidence.result, selection: evidence.selection, project };
  } finally { signal?.removeEventListener('abort', cancel); controller.dispose(); }
}

/** Inspection validates a portable package and never starts an operator. */
export async function inspectDeclaredChainAGraphProject(request: ChainAGraphProjectInspectRequest, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 8389632, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request, 'project') &&
    typeof request.project === 'string' && request.project.length > 0 && request.project.length <= 8388608);
  const project = request.project;
  active(signal);
  const controller = new ChainAGraphController(), cancel = () => controller.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await controller.reopen(project); active(signal);
    const evidence = controller.state.evidence;
    check(evidence && evidence.imported);
    return { trust: 'integrity-checked-untrusted' as const, ...scope, result: evidence.result, selection: evidence.selection, project };
  } finally { signal?.removeEventListener('abort', cancel); controller.dispose(); }
}
