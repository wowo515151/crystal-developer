import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { assessRetainedElectronicEligibility } from '../../../packages/data/src/retained-electronic-eligibility.ts';
import { inspectRetainedStructure } from './retained-structure-host.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained electronic eligibility unavailable'), { code }); };
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Re-read and bind a user selection and retained pack before shared prerequisite assessment. */
export async function inspectRetainedElectronicEligibility(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 32768, maxDepth: 12, maxNodes: 2400 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
  if (Object.keys(input).sort().join(',') !== 'candidateFileId,electronicInputs,externalCell,pack,sourceArticle,structureId,structureSHA256' ||
      typeof input.structureId !== 'string' || !hash(input.structureSHA256) || !input.pack || typeof input.pack !== 'object' || Array.isArray(input.pack) ||
      !Object.hasOwn(input, 'candidateFileId') || !Object.hasOwn(input, 'sourceArticle')) fail('VALIDATION_FAILED');
  const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: input.structureId }, signal);
  if (signal?.aborted) fail('CANCELLED');
  if (selected.structureSHA256 !== input.structureSHA256 || canonicalPackJson(selected.pack) !== canonicalPackJson(input.pack)) fail('STALE_SELECTION');
  const value = assessRetainedElectronicEligibility(selected, { candidateFileId: input.candidateFileId,
    sourceArticle: input.sourceArticle, externalCell: input.externalCell, electronicInputs: input.electronicInputs }, signal);
  return Object.freeze({ ...value, sources: selected.sources });
}
