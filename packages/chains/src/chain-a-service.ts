import { inspectJson } from '../../contracts/src/json.ts';
import { exportChainAStudy, reopenChainAStudy, runCapturedCohort, selectChainAResult,
  validateChainACohort, type CapturedCohort } from './chain-a-study.ts';

function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid declared Chain A request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Chain A request cancelled.'), { code: 'CANCELLED' });
}
const trust = Object.freeze({ sourceCaptureTrust: 'caller-supplied-unverified' as const,
  scope: 'finite-supplied-point-distances' as const, scientificallyQualified: 0 as const });

/** Captures are caller claims. No URL is resolved and no rights or identity is certified. */
export async function runDeclaredChainA(request: { capture: CapturedCohort; selectedCID: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 263168, maxDepth: 14, maxNodes: 4112 });
  check(request && Object.keys(request).length === 2 && Object.hasOwn(request, 'capture') &&
    Object.hasOwn(request, 'selectedCID') && typeof request.selectedCID === 'string');
  const cids = validateChainACohort(request.capture);
  check(cids.includes(request.selectedCID));
  const capture = JSON.parse(JSON.stringify(request.capture)) as CapturedCohort;
  const selectedCID = request.selectedCID;
  active(signal);
  const study = selectChainAResult(await runCapturedCohort(capture, signal), selectedCID);
  active(signal);
  const { text: project } = await exportChainAStudy(study);
  active(signal);
  return { trust: 'native-produced' as const, ...trust, study, project };
}
/** Verify a portable package without executing the chain or issuing native authority. */
export async function inspectDeclaredChainAProject(request: { project: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 2098176, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && typeof request.project === 'string' &&
    request.project.length > 0 && request.project.length <= 2097152);
  const project = request.project;
  active(signal);
  const result = await reopenChainAStudy(project);
  active(signal);
  return { ...result, ...trust, project };
}
