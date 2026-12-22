import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { sealResearchPackage, validateResearchPackageJSON } from '../../projects/src/research-package.ts';
import { chainOperators, executeChain, geometryContentHash, type ChainDefinition, type GeometryCapture } from './chain-a.ts';
import { sha256Text } from './sha256.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import type { JsonRecord } from '../../contracts/generated/dtos.js';

export const chainACohort = Object.freeze(['962', '241']);
export interface PubChemCapture {
  cid: string; sourceUrl: string; retrievalUrl: string; retrievedAt: string; rights: string;
  representation: string; dimension: number; identityCheck: string; sdf: string; sha256: string;
}
export interface UnavailableCapture { cid: string; unavailable: { code: string; message: string } }
export type CapturedCohort = { schemaVersion: 1; records: (PubChemCapture | UnavailableCapture)[] }
  | { schemaVersion: 2; cids: string[]; records: (PubChemCapture | UnavailableCapture)[] };
/** Ordered, explicit selection. No URLs, provider overrides or duplicate identities. */
export function validateChainACids(raw: unknown): string[] {
  inspectJson(raw, { maxBytes: 512, maxDepth: 2, maxNodes: 20, maxArrayLength: 16 });
  requireValue(Array.isArray(raw) && raw.length >= 1 && raw.length <= 16 &&
    raw.every(cid => typeof cid === 'string' && /^[1-9]\d{0,9}$/.test(cid)) &&
    new Set(raw).size === raw.length, 'Choose 1–16 unique positive numeric CIDs');
  return [...raw];
}
function cohortIds(raw: CapturedCohort): string[] {
  fields(raw, raw?.schemaVersion === 1 ? ['schemaVersion','records'] : ['schemaVersion','cids','records']);
  requireValue(raw.schemaVersion === 1 || raw.schemaVersion === 2, 'Unknown capture version');
  const cids = raw.schemaVersion === 1 ? [...chainACohort] : validateChainACids(raw.cids);
  requireValue(Array.isArray(raw.records) && raw.records.length === cids.length &&
    raw.records.every((record, index) => record && record.cid === cids[index]), 'Ordered cohort mismatch');
  return cids;
}
export function validateChainACohort(raw: CapturedCohort): string[] {
  inspectJson(raw, { maxBytes: 262144, maxDepth: 12, maxNodes: 4096 });
  return cohortIds(raw);
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' });
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'Unexpected capture fields');
}
const hash = (value: unknown) => sha256Text(canonical(value));
/** Validate source identity and retained bytes without claiming usable 3D geometry. */
export async function validatePubChemCapture(raw: PubChemCapture): Promise<void> {
  inspectJson(raw, { maxBytes: 65536, maxDepth: 8, maxNodes: 256 });
  fields(raw, ['cid','sourceUrl','retrievalUrl','retrievedAt','rights','representation','dimension','identityCheck','sdf','sha256']);
  requireValue(typeof raw.cid === 'string' && /^[1-9]\d{0,9}$/.test(raw.cid) &&
    (raw.dimension === 2 || raw.dimension === 3) &&
    raw.sourceUrl === 'https://pubchem.ncbi.nlm.nih.gov/compound/' + raw.cid &&
    raw.retrievalUrl === 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + raw.cid + '/SDF?record_type=' + (raw.dimension === 2 ? '2d' : '3d') &&
    typeof raw.retrievedAt === 'string' && Number.isFinite(Date.parse(raw.retrievedAt)) &&
    typeof raw.rights === 'string' && raw.rights.length > 0 && raw.rights.length <= 512 &&
    raw.representation === 'PubChem SDF text returned by maintained client' &&
    ['Embedded CID matches the requested CID.', 'Requested CID endpoint only; embedded CID unavailable.'].includes(raw.identityCheck) &&
    typeof raw.sdf === 'string' && await sha256Text(raw.sdf) === raw.sha256, 'Capture identity or content mismatch');
}
/** Validate the retained V2000 coordinate representation. No bond or stereochemical inference. */
export async function projectPubChemCapture(raw: PubChemCapture): Promise<GeometryCapture> {
  await validatePubChemCapture(raw);
  requireValue(raw.dimension === 3, 'Provider-declared 3D required');
  requireValue(raw.identityCheck === 'Embedded CID matches the requested CID.', 'Embedded CID required');
  const lines = raw.sdf.replace(/\r\n/g, '\n').split('\n');
  requireValue(lines.length < 4096 && /3D\s*$/.test(lines[1] ?? '') && /V2000\s*$/.test(lines[3] ?? '') &&
    lines.filter(line => line === '$$$$').length === 1 && lines.includes('M  END'), 'One V2000 3D SDF required');
  const countText = lines[3].slice(0, 3);
  requireValue(/^ *\d+$/.test(countText), 'Invalid atom count');
  const count = Number(countText);
  requireValue(count >= 2 && count <= 32 && lines.indexOf('M  END') >= 4 + count, 'Atom count outside 2–32');
  const cidLines = [...raw.sdf.matchAll(/^>[^\r\n]*<PUBCHEM_COMPOUND_CID>[^\r\n]*\r?\n([^\r\n]*)/gm)];
  requireValue(cidLines.length === 1 && cidLines[0][1].trim() === raw.cid, 'Embedded CID mismatch');
  const coordinatesAngstrom: number[][] = [], siteLabels: string[] = [];
  for (let i = 0; i < count; i++) {
    const line = lines[4+i], element = line?.slice(31, 34).trim();
    const parts = [0,10,20].map(start => line?.slice(start,start+10).trim());
    requireValue(element && /^[A-Z][a-z]?$/.test(element) && parts.every(x => typeof x === 'string' && /^[+-]?\d+\.\d{4}$/.test(x)), 'Malformed V2000 atom row');
    const xyz = parts.map(Number);
    requireValue(xyz.every(x => Number.isFinite(x) && Math.abs(x) <= 200), 'Coordinate outside histogram domain');
    coordinatesAngstrom.push(xyz); siteLabels.push(element + (i + 1));
  }
  const geometry = { coordinatesAngstrom, siteLabels };
  return freeze({ ...geometry, source: { id: 'pubchem' + raw.cid, representation: raw.representation,
    dimensionality: 'finite-3d', sha256: await geometryContentHash(geometry, 'finite-3d') } });
}
export function chainADefinition(count: number): ChainDefinition {
  requireValue(Number.isSafeInteger(count) && count >= 2 && count <= 32, 'Invalid point count');
  return { schemaVersion: 1, id: 'chainA', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: {
      indices: Array.from({ length: count }, (_, i) => i), name: 'Finite points', binEdgesAngstrom: [0,1,2,3,4,5,6,8,12,20,50,100,700] },
      binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 2, concurrency: 2, timeoutMs: 1000, runTimeoutMs: 5000 } };
}
export interface ChainAStudy {
  schemaVersion: 1 | 2; executionKind: 'native'; scope: 'finite-supplied-point-distances'; capture: CapturedCohort;
  captureSHA256: string; rows: { cid: string; status: string; geometry: GeometryCapture | null; result: Awaited<ReturnType<typeof executeChain>> | null; reason: string | null }[];
  counts: Record<string, number>; selection: { cid: string; artifactSHA256: string | null };
}
function cohortCounts(capture: CapturedCohort, rows: ChainAStudy['rows'], cids: string[]) {
  return {
    requested: cids.length, captured: capture.records.filter(r => !('unavailable' in r)).length,
    unavailable: rows.filter(r => r.status === 'unavailable').length,
    eligible: rows.filter(r => r.geometry !== null).length, completed: rows.filter(r => r.status === 'succeeded').length,
    rejected: rows.filter(r => r.status === 'rejected').length, cancelled: rows.filter(r => r.status === 'cancelled').length,
    failed: rows.filter(r => !['succeeded','rejected','cancelled','unavailable'].includes(r.status)).length,
    scientificallyQualified: 0
  };
}
export type ChainAProgress = Readonly<{ completed: number; total: number; cancelled: boolean;
  last: Readonly<{ cid: string; status: string }> | null }>;
export async function runCapturedCohort(raw: unknown, signal?: AbortSignal, progress?: (value: ChainAProgress) => void) {
  inspectJson(raw, { maxBytes: 262144, maxDepth: 12, maxNodes: 4096 });
  const capture = freeze(copy(raw)) as CapturedCohort;
  const cids = cohortIds(capture);
  const rows: ChainAStudy['rows'] = [];
  const notify = () => {
    const last = rows.at(-1);
    try { progress?.(Object.freeze({ completed: rows.length, total: capture.records.length, cancelled: !!signal?.aborted,
      last: last ? Object.freeze({ cid: last.cid, status: last.status }) : null })); }
    catch { /* Observers cannot change the calculation. */ }
  };
  for (const record of capture.records) {
    notify();
    // Yield between records so the UI can paint progress and deliver cancellation.
    if (rows.length) await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) { rows.push({ cid: record.cid, status: 'cancelled', geometry: null, result: null, reason: 'CANCELLED' }); continue; }
    if ('unavailable' in record) {
      fields(record, ['cid','unavailable']); fields(record.unavailable, ['code','message']);
      requireValue(typeof record.unavailable.code === 'string' && record.unavailable.code.length <= 80 &&
        typeof record.unavailable.message === 'string' && record.unavailable.message.length <= 350, 'Invalid acquisition outcome');
      rows.push({ cid: record.cid, status: capture.schemaVersion === 2 && record.unavailable.code === 'CANCELLED' ? 'cancelled' : 'unavailable',
        geometry: null, result: null, reason: record.unavailable.code }); continue;
    }
    let geometry: GeometryCapture;
    try { geometry = await projectPubChemCapture(record); }
    catch (error) { rows.push({ cid: record.cid, status: 'rejected', geometry: null, result: null, reason: String((error as Error).message) }); continue; }
    const result = await executeChain(chainADefinition(geometry.coordinatesAngstrom.length), { geometry }, signal);
    const status = result.outputs[0].status;
    rows.push({ cid: record.cid, status, geometry, result, reason: status === 'succeeded' ? null : result.outputs[0].code ?? status });
  }
  notify();
  const result = { schemaVersion: capture.schemaVersion, executionKind: 'native' as const, scope: 'finite-supplied-point-distances' as const,
    capture, captureSHA256: await hash(capture), rows, counts: cohortCounts(capture, rows, cids),
    selection: { cid: cids[0], artifactSHA256: rows[0]?.result?.outputs[0]?.artifact?.sha256 ?? null } };
  return freeze(result);
}
export function selectChainAResult(study: ChainAStudy, cid: string): ChainAStudy {
  const row = study.rows.find(item => item.cid === cid);
  requireValue(row, 'Unknown cohort selection');
  return freeze({ ...copy(study), selection: { cid, artifactSHA256: row.result?.outputs[0]?.artifact?.sha256 ?? null } });
}
/** Read the retained selection only. Inspection never schedules or recalculates a node. */
export function inspectChainASelection(study: ChainAStudy) {
  const row = study.rows.find(item => item.cid === study.selection.cid);
  requireValue(row, 'Unknown cohort selection');
  const source = study.capture.records.find(item => item.cid === row.cid);
  const projection = row.result?.definition.nodes.find(node => node.operator === 'project-finite-points@1');
  const indices = projection && Array.isArray(projection.parameters.indices) ? projection.parameters.indices as number[] : [];
  const geometry = row.geometry;
  return freeze(copy({
    cid: row.cid, status: row.status, reason: row.reason, selection: study.selection,
    source: source && !('unavailable' in source) ? { sourceUrl: source.sourceUrl, retrievalUrl: source.retrievalUrl,
      retrievedAt: source.retrievedAt, representation: source.representation, dimension: source.dimension,
      rights: source.rights, sha256: source.sha256, identityCheck: source.identityCheck } : null,
    geometry: geometry ?? null,
    siteMapping: indices.map((index, projectedIndex) => ({ projectedIndex, sourceIndex: index,
      label: geometry?.siteLabels[index] ?? null, coordinatesAngstrom: geometry?.coordinatesAngstrom[index] ?? null })),
    definitionSHA256: row.result?.definitionSHA256 ?? null, inputsSHA256: row.result?.inputsSHA256 ?? null,
    steps: row.result?.results.map(result => {
      const node = row.result!.definition.nodes.find(item => item.id === result.id);
      return { id: result.id, operator: node?.operator ?? null, binding: node?.binding ?? null,
        parameters: node?.parameters ?? null, status: result.status, code: result.code ?? null,
        receipt: result.receipt ?? null, artifact: result.artifact ?? null };
    }) ?? []
  }));
}

/** Read two retained rows without changing the selected export or executing operators. */
export function inspectChainAComparison(study: ChainAStudy, cids: readonly string[]) {
  requireValue(cids.length === 2 && cids[0] !== cids[1], 'Choose two distinct retained records');
  const rows = cids.map(cid => {
    const row = study.rows.find(item => item.cid === cid);
    requireValue(row, 'Unknown cohort comparison record');
    const capture = study.capture.records.find(item => item.cid === cid);
    const result = row.result, output = result?.outputs[0];
    const project = result?.results.find(node => node.id === 'project');
    const histogram = result?.definition.nodes.find(node => node.id === 'histogram');
    const projection = project?.artifact?.value as { binEdgesAngstrom?: number[] } | undefined;
    const value = output?.artifact?.value as { metrics?: { label: string; value: number; units: string }[];
      provenance?: { histogramConvention?: string } } | undefined;
    const edges = projection?.binEdgesAngstrom;
    const metrics = value?.metrics;
    const method = (output?.receipt as { method?: string } | undefined)?.method;
    const valid = row.status === 'succeeded' && output?.status === 'succeeded' && !!output.artifact &&
      histogram?.operator === 'pair-distance-histogram@1' && method === chainOperators['pair-distance-histogram@1'].method &&
      Array.isArray(edges) && edges.length >= 2 && edges.length <= 33 && Array.isArray(metrics) && metrics.length === 9 + edges.length &&
      metrics[0]?.label === 'Point count' && metrics[0]?.units === 'points' &&
      metrics[1]?.label === 'Total unordered pair count' && metrics[1]?.units === 'unordered pairs' &&
      metrics.slice(6, 6 + edges.length - 1).every((metric, index) => metric.units === 'unordered pairs' &&
        Number.isSafeInteger(metric.value) && metric.value >= 0 && metric.label ===
        `Bin ${index + 1} pair count [${edges[index]}, ${edges[index + 1]}${index === edges.length - 2 ? ']' : ')'} Å`);
    return { cid, status: row.status, reason: row.reason, source: capture && !('unavailable' in capture) ? {
      url: capture.sourceUrl, representation: capture.representation, sha256: capture.sha256, dimension: capture.dimension
    } : null, geometrySHA256: row.geometry?.source.sha256 ?? null,
      definitionSHA256: result?.definitionSHA256 ?? null, inputsSHA256: result?.inputsSHA256 ?? null,
      projectionSHA256: project?.artifact?.sha256 ?? null, artifactSHA256: output?.artifact?.sha256 ?? null,
      method: method ?? null, distanceUnits: valid ? 'Å' : null,
      pointCount: valid ? metrics![0].value : null, pairCount: valid ? metrics![1].value : null,
      binEdgesAngstrom: valid ? [...edges!] : null,
      binCounts: valid ? metrics!.slice(6, 6 + edges!.length - 1).map(metric => metric.value) : null };
  });
  const [a, b] = rows;
  const compatible = a.binEdgesAngstrom !== null && b.binEdgesAngstrom !== null && a.method === b.method &&
    a.distanceUnits === b.distanceUnits && canonical(a.binEdgesAngstrom) === canonical(b.binEdgesAngstrom);
  return freeze({ selection: { ...study.selection }, rows, compatible,
    bins: compatible ? a.binEdgesAngstrom!.slice(0, -1).map((lower, index) => ({ lower,
      upper: a.binEdgesAngstrom![index + 1], finalInclusive: index === a.binCounts!.length - 1,
      counts: [a.binCounts![index], b.binCounts![index]] })) : [] });
}
const hashText = async (value: string) => sha256Text(value);
const services = { hash: hashText, timestamp: () => new Date().toISOString() };
const projectId = 'chain-a-study';
/** Inspect the fixed two-step native result without scheduling or rerunning it. */
async function verifySelectedChainResult(result: NonNullable<ChainAStudy['rows'][number]['result']>, geometry: GeometryCapture) {
  fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  const definition = chainADefinition(geometry.coordinatesAngstrom.length), inputs = { geometry };
  requireValue(result.schemaVersion === 1 && result.executionKind === 'native' &&
    canonical(result.definition) === canonical(definition) && canonical(result.inputs) === canonical(inputs) &&
    await hash(result.definition) === result.definitionSHA256 && await hash(result.inputs) === result.inputsSHA256 &&
    Array.isArray(result.results) && result.results.length === 2 &&
    Array.isArray(result.outputs) && result.outputs.length === 1, 'Chain binding mismatch');
  for (const [index, node] of result.results.entries()) {
    const spec = definition.nodes[index], parent = index ? result.results[index - 1] : undefined;
    requireValue(node.id === spec.id, 'Chain node order mismatch');
    if (node.status === 'succeeded') {
      requireValue(node.artifact && node.receipt, 'Successful node requires artifact and receipt');
      fields(node, ['id','status','artifact','receipt']);
      const artifact = node.artifact, receipt = node.receipt as Record<string, any>;
      fields(artifact, ['sha256','value']);
      requireValue(typeof artifact.sha256 === 'string' && /^[a-f0-9]{64}$/.test(artifact.sha256) &&
        await hash(artifact.value) === artifact.sha256 && (!parent || parent.status === 'succeeded' && parent.artifact),
      'Artifact or dependency mismatch');
      if (index === 0) {
        fields(receipt, ['method','source','inputSHA256','outputSHA256','siteIndices','informationLoss']);
        const indices = spec.parameters.indices as number[];
        const projected = { name: spec.parameters.name, coordinatesAngstrom: indices.map(i => geometry.coordinatesAngstrom[i]),
          siteLabels: indices.map(i => geometry.siteLabels[i]), binEdgesAngstrom: spec.parameters.binEdgesAngstrom };
        requireValue(receipt.method === chainOperators[spec.operator].method && canonical(receipt.source) === canonical(geometry.source) &&
          receipt.inputSHA256 === await hash(geometry) && receipt.outputSHA256 === artifact.sha256 &&
          canonical(receipt.siteIndices) === canonical(indices) && receipt.informationLoss === 'unselected sites omitted' &&
          canonical(artifact.value) === canonical(projected), 'Projection binding mismatch');
      } else {
        fields(receipt, ['method','inputSHA256','outputSHA256']);
        requireValue(parent?.artifact && receipt.method === chainOperators[spec.operator].method &&
          receipt.inputSHA256 === parent.artifact.sha256 && receipt.outputSHA256 === artifact.sha256, 'Histogram binding mismatch');
        const value = artifact.value as Record<string, any>, input = parent.artifact.value as {
          siteLabels: string[]; binEdgesAngstrom: number[]; coordinatesAngstrom: number[][]
        };
        fields(value, ['summary','metrics','network','pairMeasurement','provenance']);
        validateSolverResult(value);
        const count = input.siteLabels.length, bins = input.binEdgesAngstrom.length - 1;
        requireValue(canonical(value.network.nodeLabels) === canonical(input.siteLabels) && value.metrics.length === 10 + bins &&
          value.metrics[0].label === 'Point count' && value.metrics[0].value === count &&
          value.metrics[1].label === 'Total unordered pair count' && value.metrics[1].value === count * (count - 1) / 2 &&
          value.pairMeasurement.firstLabel === input.siteLabels[value.pairMeasurement.firstIndex] &&
          value.pairMeasurement.secondLabel === input.siteLabels[value.pairMeasurement.secondIndex], 'Histogram input binding mismatch');
        // Display coordinates may be translated by the centroid. Check that the
        // retained display points still correspond to the projected source.
        const display = value.network.nodeCoordinatesAngstrom;
        const offset = display[0].map((x: number, axis: number) => x - input.coordinatesAngstrom[0][axis]);
        requireValue(display.length === count && display.every((point: number[], site: number) =>
          point.every((x, axis) => Math.abs((x - input.coordinatesAngstrom[site][axis]) - offset[axis]) <= 1e-10)),
        'Histogram coordinate binding mismatch');
      }
    } else {
      requireValue(!node.artifact && !node.receipt, 'Unsuccessful node carries evidence');
      fields(node, ['id','status','code']);
      requireValue(['failed','cancelled','timed-out','skipped'].includes(node.status) && typeof node.code === 'string' &&
        /^[A-Z][A-Z0-9_]{0,63}$/.test(node.code), 'Invalid chain state');
      if (node.status === 'failed') requireValue(!parent || parent.status === 'succeeded', 'Invalid failed dependency');
      if (node.status === 'skipped') requireValue(node.code === 'DEPENDENCY_FAILED' && parent && parent.status !== 'succeeded', 'Invalid skipped dependency');
      if (node.status === 'cancelled') requireValue(node.code === 'CANCELLED', 'Invalid cancellation');
      if (node.status === 'timed-out') requireValue(node.code === 'TIMED_OUT', 'Invalid timeout');
    }
  }
  requireValue(canonical(result.outputs[0]) === canonical(result.results[1]), 'Output binding mismatch');
}
function events(study: ChainAStudy) {
  return study.rows.map(row => ({ cid: row.cid, status: row.status,
    nodes: row.result?.results.map(node => ({ id: node.id, status: node.status,
      artifactSHA256: node.artifact?.sha256 ?? null })) ?? [] }));
}
async function document(study: ChainAStudy): Promise<ProjectDocument> {
  const source = canonical(study.capture), inputs = { captureSHA256: study.captureSHA256, cohort: cohortIds(study.capture), selection: study.selection };
  const authored: unknown = { kind: 'chain-a-study', study: copy(study), sha256: await hash(study) };
  // Project records must be finite plain JSON. Validate the complete value
  // before assigning the recursive wire type.
  inspectJson(authored, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000,
    maxArrayLength: 10000, maxProperties: 1024 });
  return { source: { documentId: 'chain-a-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: copy(inputs), hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [authored as JsonRecord], preferences: {} };
}
/** Verify content and bindings only. Imported evidence is inert and gains no execution authority. */
async function verifyDocument(doc: ProjectDocument): Promise<ChainAStudy> {
  requireValue(doc.authoredRecords.length === 1, 'One study record required');
  const record = doc.authoredRecords[0];
  fields(record, ['kind','study','sha256']);
  requireValue(record.kind === 'chain-a-study' && await hash(record.study) === record.sha256, 'Study integrity mismatch');
  const study = record.study as unknown as ChainAStudy;
  fields(study, ['schemaVersion','executionKind','scope','capture','captureSHA256','rows','counts','selection']);
  const cids = validateChainACohort(study.capture);
  requireValue(study.schemaVersion === study.capture.schemaVersion && study.executionKind === 'native' && study.scope === 'finite-supplied-point-distances' &&
    await hash(study.capture) === study.captureSHA256 && doc.source.source === canonical(study.capture) &&
    doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
    doc.input.inputs.captureSHA256 === study.captureSHA256 && canonical(doc.input.inputs.cohort) === canonical(cids) &&
    Array.isArray(study.rows) && study.rows.length === cids.length, 'Study binding mismatch');
  for (const [index, row] of study.rows.entries()) {
    requireValue(row.cid === cids[index], 'Record identity mismatch');
    if (row.geometry) {
      const source = study.capture.records[index];
      requireValue(!('unavailable' in source) && canonical(row.geometry) === canonical(await projectPubChemCapture(source)), 'Geometry binding mismatch');
    }
    if (row.result && study.schemaVersion === 1) {
      requireValue(row.geometry && row.result.executionKind === 'native' &&
        canonical(row.result.inputs.geometry) === canonical(row.geometry) &&
        canonical(row.result.definition) === canonical(chainADefinition(row.geometry.coordinatesAngstrom.length)) &&
        await hash(row.result.inputs) === row.result.inputsSHA256 && await hash(row.result.definition) === row.result.definitionSHA256, 'Chain binding mismatch');
      for (const node of row.result.results) if (node.artifact) requireValue(await hash(node.artifact.value) === node.artifact.sha256, 'Artifact content mismatch');
      requireValue(canonical(row.result.outputs[0]) === canonical(row.result.results.find(n => n.id === 'histogram')), 'Selection mismatch');
    }
    if (study.schemaVersion === 2) {
      fields(row, ['cid','status','geometry','result','reason']);
      requireValue(row.result ? row.geometry && row.status === row.result.outputs[0].status :
        row.geometry === null && ['unavailable','rejected','cancelled'].includes(row.status), 'Outcome binding mismatch');
      if (row.result) {
        await verifySelectedChainResult(row.result, row.geometry!);
        requireValue(row.reason === (row.status === 'succeeded' ? null : row.result.outputs[0].code ?? row.status), 'Outcome reason mismatch');
      } else if (row.status === 'unavailable') {
        const source = study.capture.records[index];
        requireValue('unavailable' in source && source.unavailable.code !== 'CANCELLED' && row.reason === source.unavailable.code, 'Unavailable source mismatch');
      } else if (row.status === 'cancelled') requireValue(row.reason === 'CANCELLED', 'Cancellation reason mismatch');
      else {
        const source = study.capture.records[index];
        requireValue(!('unavailable' in source) && typeof row.reason === 'string', 'Rejection source mismatch');
        let rejection: string | null = null;
        try { await projectPubChemCapture(source); } catch (error) { rejection = String((error as Error).message); }
        requireValue(rejection !== null && row.reason === rejection, 'Rejection reason mismatch');
      }
    }
  }
  if (study.schemaVersion === 2)
    requireValue(canonical(study.counts) === canonical(cohortCounts(study.capture, study.rows, cids)), 'Cohort counts mismatch');
  const selected = study.rows.find(row => row.cid === study.selection.cid);
  requireValue(selected && (selected.result?.outputs[0]?.artifact?.sha256 ?? null) === study.selection.artifactSHA256 &&
    canonical(doc.input.inputs.selection) === canonical(study.selection), 'Selected result binding mismatch');
  return freeze(copy(study));
}
/** Validate retained study bindings without executing a chain or issuing native authority. */
export async function inspectChainAStudy(study: ChainAStudy): Promise<ChainAStudy> {
  inspectJson(study, { maxBytes: 1048576, maxDepth: 24, maxNodes: 500000 });
  return verifyDocument(await document(study));
}
export async function exportChainAStudy(study: ChainAStudy) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const doc = await document(study); await verifyDocument(doc);
  await store.create(projectId, 'Chain A finite point inspection', doc);
  const project = await store.export(projectId);
  return sealResearchPackage({ packageId: 'chain-a-package', createdAt: services.timestamp(), producer: { id: 'chain-a', version: String(study.schemaVersion) },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['NATIVE_RUNTIME_AND_SOURCE_SERVICE_NOT_EMBEDDED'] },
    replayCompatibility: { state: 'requires-dependencies' }, dependencies: [],
    entries: [
      { id: 'source', kind: 'source', path: 'source.json', required: true, availability: 'included', data: copy(study.capture) as any },
      { id: 'inputs', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included',
        data: { captureSHA256: study.captureSHA256, cohort: cohortIds(study.capture), selection: study.selection } },
      { id: 'events', kind: 'events', path: 'events.json', required: true, availability: 'included', data: events(study) as any },
      { id: 'project', kind: 'evidence', path: 'project.json', required: true, availability: 'included', data: project }
    ] }, hashText);
}
export async function reopenChainAStudy(text: string): Promise<{ study: ChainAStudy; trust: 'integrity-checked-untrusted' }> {
  const validated = await validateResearchPackageJSON(text, hashText);
  const entry = validated.manifest.entries.find(e => e.id === 'project');
  requireValue(entry?.availability === 'included' && typeof entry.data === 'string', 'Project payload missing');
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const original = await validatePortableProject(entry.data, store.services);
  requireValue(original.id === projectId, 'Foreign project identity rejected');
  let study: ChainAStudy | undefined;
  await store.import(entry.data, projectId, async project => {
    study = await verifyDocument(project.revisions[project.revisions.length - 1].document);
    const source = validated.manifest.entries.find(e => e.id === 'source');
    const inputs = validated.manifest.entries.find(e => e.id === 'inputs');
    const recordedEvents = validated.manifest.entries.find(e => e.id === 'events');
    requireValue(source?.availability === 'included' && inputs?.availability === 'included' && recordedEvents?.availability === 'included' &&
      canonical(source.data) === canonical(study.capture) &&
      canonical(inputs.data) === canonical({ captureSHA256: study.captureSHA256, cohort: cohortIds(study.capture), selection: study.selection }) &&
      canonical(recordedEvents.data) === canonical(events(study)), 'Package study binding mismatch');
  });
  requireValue(study, 'Project study missing');
  return freeze({ study, trust: 'integrity-checked-untrusted' as const });
}
