import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { inspectPubChemMMFF94Study, inspectPubChemMMFF94Studies } from './pubchem-mmff94-study.ts';
import { preparePubChemMMFF94GeometryChain } from './pubchem-mmff94-geometry-chain.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';

const kind = 'pubchem-mmff94-generated-distance-descriptor';
const hash = (v: unknown) => sha256Text(canonical(v));
function check(v: unknown): asserts v { if (!v) throw Object.assign(Error('Invalid retained descriptor binding.'), { code: 'VALIDATION_FAILED' }); }
function exact(v: any, keys: string[]) { check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))); }

/** Inspect lineage and artifact integrity without executing the descriptor. */
export async function inspectMMFF94Descriptor(raw: unknown, original: unknown) {
  inspectJson(raw, { maxBytes: 1048576, maxDepth: 40, maxNodes: 50000 });
  const r = raw as any, study = await inspectPubChemMMFF94Study(original);
  exact(r, ['kind','version','trust','studySHA256','indices','geometrySHA256','definition','execution','units','sha256']);
  check(r.kind === kind && r.version === 1 && r.trust === 'caller-unverified' && r.studySHA256 === study.sha256 && r.units === 'angstrom');
  const prepared = await preparePubChemMMFF94GeometryChain(study, r.indices);
  check(r.geometrySHA256 === prepared.geometry.source.sha256 && canonical(r.definition) === canonical(prepared.definition));
  const e = r.execution;
  exact(e, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  check(e.schemaVersion === 1 && e.executionKind === 'native' && canonical(e.definition) === canonical(prepared.definition) &&
    canonical(e.inputs) === canonical({ geometry: prepared.geometry }) && e.definitionSHA256 === await hash(e.definition) &&
    e.inputsSHA256 === await hash(e.inputs) && Array.isArray(e.results) && e.results.length === 2 && Array.isArray(e.outputs) && e.outputs.length === 1);
  const [projection, histogram] = ['project','histogram'].map(id => e.results.find((n: any) => n.id === id));
  check(projection?.status === 'succeeded' && histogram?.status === 'succeeded' && projection.artifact && histogram.artifact);
  const p = projection.artifact, h = histogram.artifact;
  check(p.sha256 === await hash(p.value) && h.sha256 === await hash(h.value) && canonical(e.outputs[0]) === canonical(histogram));
  check(projection.receipt?.method === 'explicit-index-projection@1' && projection.receipt.inputSHA256 === await hash(prepared.geometry) &&
    projection.receipt.outputSHA256 === p.sha256 && histogram.receipt?.method === 'first-party-pair-distance-histogram@1' &&
    histogram.receipt.inputSHA256 === p.sha256 && histogram.receipt.outputSHA256 === h.sha256);
  check(canonical(p.value.coordinatesAngstrom) === canonical(r.indices.map((i: number) => prepared.geometry.coordinatesAngstrom[i])) &&
    canonical(p.value.siteLabels) === canonical(r.indices.map((i: number) => prepared.geometry.siteLabels[i])) &&
    p.value.name === prepared.definition.nodes[0].parameters.name &&
    canonical(p.value.binEdgesAngstrom) === canonical(prepared.definition.nodes[0].parameters.binEdgesAngstrom));
  validateSolverResult(h.value);
  const { sha256, ...body } = r; check(sha256 === await hash(body));
  return r;
}

export async function createMMFF94Descriptor(study: unknown, indices: number[], execution: unknown) {
  const prepared = await preparePubChemMMFF94GeometryChain(study, indices);
  const body = { kind, version: 1, trust: 'caller-unverified', studySHA256: prepared.studySHA256, indices: [...indices],
    geometrySHA256: prepared.geometry.source.sha256, definition: prepared.definition, execution, units: 'angstrom' };
  return inspectMMFF94Descriptor({ ...body, sha256: await hash(body) }, study);
}

export async function inspectMMFF94Descriptors(records: readonly unknown[]) {
  const studies = await inspectPubChemMMFF94Studies(records);
  const rows = records.filter(r => r && typeof r === 'object' && (r as any).kind === kind); check(rows.length <= 16);
  const entries = [];
  for (const row of rows) {
    try {
      const study = studies.entries.find(e => e.status !== 'invalid' && e.record.sha256 === (row as any).studySHA256);
      check(study && study.status !== 'invalid');
      entries.push({ status: 'integrity-checked-caller-unverified' as const, record: await inspectMMFF94Descriptor(row, study.record) });
    } catch { entries.push({ status: 'invalid' as const }); }
  }
  return { entries, executed: false as const };
}
