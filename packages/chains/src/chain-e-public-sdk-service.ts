import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { prepareExternalChainERecord, chainEDefinition, runChainE, exportChainEProject, reopenChainEProject } from './chain-e.ts';

function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid bounded public-shaped Chain E request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Chain E request cancelled.'), { code: 'CANCELLED' });
}
function snapshot(raw: unknown, maxBytes: number) {
  inspectJson(raw, { maxBytes, maxDepth: 24, maxNodes: 4096 });
  return JSON.parse(JSON.stringify(raw));
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
export interface PublicChainERequest {
  version: 1;
  projectId: string;
  reference: Record<string, unknown>;
  millerIndices: number[];
}
/** Caller-supplied normalized reference. Preparation is local and issues no portable handle. */
export async function runDeclaredPublicChainE(raw: PublicChainERequest, signal?: AbortSignal) {
  const request = snapshot(raw, 73728) as PublicChainERequest;
  exact(request, ['version','projectId','reference','millerIndices']);
  check(request.version === 1 && typeof request.projectId === 'string' && request.projectId.length > 0 && request.projectId.length <= 128 &&
    Array.isArray(request.millerIndices) && request.millerIndices.length === 3 &&
    request.millerIndices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20) && request.millerIndices.some(n => n !== 0));
  inspectJson(request.reference, { maxBytes: 65536, maxDepth: 20, maxNodes: 2048 });
  active(signal);
  const input = await prepareExternalChainERecord(request.reference, request.projectId);
  active(signal);
  const result = await runChainE(chainEDefinition(request.millerIndices), input, signal);
  active(signal);
  const project = await exportChainEProject(result);
  active(signal);
  return publicWire('native-produced', project, result);
}
/** Inspection validates custody without executing or fetching the retained record. */
export async function inspectDeclaredPublicChainEProject(raw: { project: string }, signal?: AbortSignal) {
  const request = snapshot(raw, 131072);
  exact(request, ['project']);
  check(typeof request.project === 'string' && request.project.length > 0);
  const project = request.project as string;
  active(signal);
  const opened = await reopenChainEProject(project);
  active(signal);
  check(opened.result?.inputs?.record?.source?.representation === 'retained-nomad-normalized-xyz@1' &&
    opened.result.inputs.record.externalReference);
  return publicWire(opened.trust, project, opened.result);
}
function publicWire(trust: 'native-produced' | 'integrity-checked-untrusted', project: string, result: Awaited<ReturnType<typeof runChainE>>) {
  const record = result.inputs.record, reference = record.externalReference as any;
  const indices = result.definition.nodes.find(node => node.id === 'plane')?.parameters.millerIndices;
  check(Array.isArray(indices) && indices.length === 3 && indices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20) &&
    indices.some(n => n !== 0) && canonical(result.definition) === canonical(chainEDefinition(indices)));
  const plane = result.results.find(node => node.id === 'plane');
  const value = plane?.artifact?.value as any;
  const wire = { kind: 'chain-e-public-wire' as const, version: 1 as const, trust,
    sourceCaptureTrust: 'caller-supplied-unverified' as const, scientificQualification: false as const, project,
    summary: { sourceId: record.source.id, sourceSHA256: record.source.sha256,
      referenceSHA256: reference.recordSHA256 as string, definitionSHA256: result.definitionSHA256,
      inputsSHA256: result.inputsSHA256, millerIndices: indices as number[],
      steps: result.results.map(node => ({ id: node.id, status: node.status, artifactSHA256: node.artifact?.sha256 ?? null })),
      dSpacingAngstrom: plane?.status === 'succeeded' ? value?.plane?.dSpacingAngstrom ?? null : null } };
  inspectJson(wire, { maxBytes: 131072, maxDepth: 32, maxNodes: 25000 });
  return wire;
}
