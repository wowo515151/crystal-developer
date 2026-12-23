import { inspectPubChemMMFF94Study } from './pubchem-mmff94-study.ts';
import { executeChain, geometryContentHash, type GeometryCapture, type ChainDefinition } from './chain-a.ts';

function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Generated geometry is outside the bounded descriptor profile.'), { code: 'VALIDATION_FAILED' });
}

/** Generated atom indices only. No provider atom correspondence or chemical bonds are inferred. */
export async function preparePubChemMMFF94GeometryChain(raw: unknown, indices: number[]) {
  const study = await inspectPubChemMMFF94Study(raw);
  const structure = study.result.structure;
  check(structure?.format === 'xyz' && structure.units === 'angstrom');
  const lines = structure.data.trimEnd().split(/\r?\n/);
  check(/^[1-9][0-9]*$/.test(lines[0]) && lines.length >= 4);
  const count = Number(lines[0]);
  check(count >= 2 && count <= 256 && lines.length === count + 2);
  const coordinatesAngstrom: number[][] = [], siteLabels: string[] = [];
  for (let i = 0; i < count; i++) {
    const parts = lines[i + 2].trim().split(/\s+/);
    check(parts.length === 4 && /^[A-Z][a-z]?$/.test(parts[0]) &&
      parts.slice(1).every(v => /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(v)));
    const point = parts.slice(1).map(Number);
    check(point.every(v => Number.isFinite(v) && Math.abs(v) <= 200));
    coordinatesAngstrom.push(point); siteLabels.push('a' + i + '_' + parts[0]);
  }
  check(Array.isArray(indices) && indices.length >= 2 && indices.length <= 32 &&
    indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < count) && new Set(indices).size === indices.length);
  const geometry: GeometryCapture = { coordinatesAngstrom, siteLabels, source: {
    id: 'pubchem' + study.cid, representation: 'generated-mmff94-xyz@1:' + study.sha256,
    dimensionality: 'finite-3d', sha256: await geometryContentHash({ coordinatesAngstrom, siteLabels }, 'finite-3d') } };
  const definition: ChainDefinition = { schemaVersion: 1, id: 'generatedMmff94Distances', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: { indices: [...indices], name: 'Generated MMFF94 points', binEdgesAngstrom: [0, 2, 4, 8, 700] }, binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 2, concurrency: 1, timeoutMs: 2000, runTimeoutMs: 10000 } };
  return { studySHA256: study.sha256, binding: study.binding, cid: study.cid, geometry, definition,
    scope: 'Generated rounded XYZ points only; provider atom mapping, bonds and charge are not inferred.' };
}

/** Explicit execution through the maintained Chain A executor. */
export async function executePubChemMMFF94GeometryChain(raw: unknown, indices: number[], signal?: AbortSignal) {
  const prepared = await preparePubChemMMFF94GeometryChain(raw, indices);
  if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
  const result = await executeChain(prepared.definition, { geometry: prepared.geometry }, signal);
  return { prepared, result };
}
