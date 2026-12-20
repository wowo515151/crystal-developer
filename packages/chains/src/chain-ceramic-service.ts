import { inspectJson } from '../../contracts/src/json.ts';
import { createSyntheticCeramicCase, exportSyntheticCeramicProject, reopenSyntheticCeramicProject, runSyntheticCeramic,
  syntheticCeramicCases, type SyntheticCeramicCase } from './chain-ceramic.ts';

export type SyntheticCeramicRequest = { case: SyntheticCeramicCase };
export type SyntheticCeramicProjectInspectRequest = { project: string };
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid synthetic ceramic request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Synthetic ceramic request cancelled.'), { code: 'CANCELLED' });
}
const scope = { scope: 'synthetic-fixture-only' as const, scientificAdmission: false as const };

/** Only a closed host-selected fixture can mint a process-local native token. */
export async function runDeclaredSyntheticCeramic(request: SyntheticCeramicRequest, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 256, maxDepth: 3, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request, 'case') &&
    syntheticCeramicCases.includes(request.case));
  const name = request.case;
  active(signal);
  const study = await runSyntheticCeramic(createSyntheticCeramicCase(name), signal);
  active(signal);
  const project = await exportSyntheticCeramicProject(study);
  active(signal);
  return { trust: 'native-produced' as const, ...scope, study, project };
}

/** Inspect bounded portable evidence without issuing a token or executing a derivation. */
export async function inspectDeclaredSyntheticCeramicProject(request: SyntheticCeramicProjectInspectRequest, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 2098176, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request, 'project') &&
    typeof request.project === 'string' && request.project.length > 0 && request.project.length <= 2097152);
  const project = request.project;
  active(signal);
  const result = await reopenSyntheticCeramicProject(project);
  active(signal);
  return { ...result, ...scope, project };
}
