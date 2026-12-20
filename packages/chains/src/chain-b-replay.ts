import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { capturedChainBRuntimeIdentity, inspectCapturedChainBProject, snapshotCapturedChainBRequest } from './chain-b-study.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
function check(ok: unknown): asserts ok {
  if (!ok) throw Object.assign(Error('Retained B replay binding is invalid.'), { code: 'VALIDATION_FAILED' });
}
/** A bounded, inert preview. The original portable text remains the parent identity.
 * No engine, fetch, or native handle is involved in inspection. */
export async function readCapturedChainBReplay(project: string, signal?: AbortSignal) {
  check(typeof project === 'string' && project.length <= 1046528 &&
    new TextEncoder().encode(project).length <= 1046528);
  const opened = await inspectCapturedChainBProject(project, signal);
  const { result, preparation, runtimeIdentity } = opened.evidence;
  const source = result.inputs.source, capture = source.capture;
  const options = result.definition.nodes[0].parameters;
  const request = snapshotCapturedChainBRequest({ version: 1, capture, options });
  check(canonical(runtimeIdentity) === canonical(capturedChainBRuntimeIdentity));
  const { sdf: _sdf, ...sourceClaims } = capture;
  const node = result.results[0];
  const summary = { source: sourceClaims, captureSHA256: capture.sha256, molBlockSHA256: source.molBlockSHA256,
    graphSHA256: source.graphSHA256, method: source.method, frame: source.frame, runtimeIdentity,
    preparationSHA256: await hash(preparation), definitionSHA256: result.definitionSHA256,
    inputsSHA256: result.inputsSHA256, status: node.status, receiptSHA256: await hash(node.receipt),
    artifactSHA256: node.artifact.sha256, outcome: node.artifact.value.outcome,
    selectedSeed: node.artifact.value.selectedSeed, parameters: options };
  if (signal?.aborted) throw Object.assign(Error('Cancelled.'), { code: 'CANCELLED' });
  return freeze({ kind: 'captured-chain-b-replay-source@1' as const, sourceCaptureTrust: 'caller-supplied-unverified' as const,
    scientificQualification: false as const, projectSHA256: await sha256Text(project),
    recordSHA256: await hash(opened.evidence), dependencies: {
      included: ['captured-sdf', 'definition', 'result'],
      referenceOnly: [runtimeIdentity], availability: 'host-verification-required' as const
    }, summary, request });
}
export type CapturedChainBReplaySource = Awaited<ReturnType<typeof readCapturedChainBReplay>>;

/** Compare a fresh result with the selected parent. This is a data-only operation. */
export async function compareCapturedChainBReplay(source: CapturedChainBReplaySource, project: string, signal?: AbortSignal) {
  inspectJson(source, { maxBytes: 98304, maxDepth: 24, maxNodes: 2048 });
  check(source.kind === 'captured-chain-b-replay-source@1');
  const next = await readCapturedChainBReplay(project, signal);
  const compatible = canonical(source.request) === canonical(next.request) &&
    source.summary.definitionSHA256 === next.summary.definitionSHA256 &&
    source.summary.inputsSHA256 === next.summary.inputsSHA256 &&
    canonical(source.summary.runtimeIdentity) === canonical(next.summary.runtimeIdentity);
  return freeze({ kind: 'captured-chain-b-replay-comparison@1' as const,
    sourceCaptureTrust: 'caller-supplied-unverified' as const, scientificQualification: false as const,
    originalProjectSHA256: source.projectSHA256, originalRecordSHA256: source.recordSHA256,
    nextProjectSHA256: next.projectSHA256, nextRecordSHA256: next.recordSHA256,
    old: source.summary, next: next.summary,
    comparison: !compatible ? 'source-or-definition-mismatch' as const :
      canonical(source.summary) === canonical(next.summary) ? 'exact-binding-match' as const : 'result-binding-mismatch' as const });
}
