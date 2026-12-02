import { modelData, type AdmittedModel } from './admission.ts';
import { arr, bounded, clone, digest, freeze, identifier, member, metricUnits, obj, reject, txt, uniqueTexts, type Metric } from './manifest.ts';
export type DomainProfile = 'pv-absorber' | 'thermoelectric' | 'structural-ceramic' | 'detector';
type PredictionNode = { id: string; kind: 'prediction'; metric: Metric; unit: string; conditionsSHA256: string; modelSHA256: string; outputId: string };
type EvidenceNode = { id: string; kind: 'evidence'; metric: Metric; unit: string; conditionsSHA256: string; sourceSHA256: string };
type DerivationNode = { id: string; kind: 'derivation'; metric: Metric; unit: string; conditionsSHA256: string; method: string; version: '1.0.0'; inputs: string[] };
export type DomainNode = PredictionNode | EvidenceNode | DerivationNode;
export interface DomainManifest { schemaVersion: 1; id: string; version: string; profile: DomainProfile; conditionsSHA256: string; nodes: DomainNode[]; outputs: Record<string, string>; economicBoundary: 'active-layer-area' | 'processed-leg' | 'accepted-ceramic-piece' | 'detector-scenario'; limitations: string[] }
export interface DomainManifestV2 extends Omit<DomainManifest, 'schemaVersion'> { schemaVersion: 2 }
export type AnyDomainManifest = DomainManifest | DomainManifestV2;
const required: Record<DomainProfile, Readonly<Record<string, readonly Metric[]>>> = {
  'pv-absorber': { bandgap: ['band_gap_fundamental'], stability: ['formation_energy'], performance: ['slme', 'predicted_slme'], density: ['density'] },
  thermoelectric: { seebeck: ['seebeck'], conductivity: ['electrical_conductivity'], thermal: ['kappa_total'], powerFactor: ['power_factor'], zt: ['zt'] },
  'structural-ceramic': { density: ['density'], bulk: ['bulk_modulus'], shear: ['shear_modulus'], young: ['young_modulus'], specificStiffness: ['specific_stiffness'] },
  detector: { response: ['responsivity'], photocurrent: ['photocurrent'], noise: ['noise_current'], nep: ['nep'], detectivity: ['detectivity'] },
};
const pvV2Required: Readonly<Record<string, readonly Metric[]>> = Object.freeze({ bandgap: ['band_gap_fundamental'], stability: ['energy_above_hull'], performance: ['slme', 'predicted_slme'], density: ['density'] });
interface Rule { output: Metric; inputs: readonly Metric[]; novel: readonly Metric[] }
const rules: Readonly<Record<string, Rule>> = Object.freeze({
  'slme-v1': { output: 'slme', inputs: ['absorption', 'band_gap_fundamental', 'band_gap_direct_allowed'], novel: ['absorption', 'band_gap_fundamental', 'band_gap_direct_allowed'] },
  'power-factor-v1': { output: 'power_factor', inputs: ['seebeck', 'electrical_conductivity'], novel: ['seebeck', 'electrical_conductivity'] },
  'total-kappa-v1': { output: 'kappa_total', inputs: ['kappa_e', 'kappa_l'], novel: ['kappa_e', 'kappa_l'] },
  'zt-total-v1': { output: 'zt', inputs: ['power_factor', 'kappa_total'], novel: ['power_factor', 'kappa_total'] },
  'equilibrium-density-v1': { output: 'density', inputs: ['mass_per_atom', 'equilibrium_volume'], novel: ['equilibrium_volume'] },
  'isotropic-young-v1': { output: 'young_modulus', inputs: ['bulk_modulus', 'shear_modulus'], novel: ['bulk_modulus', 'shear_modulus'] },
  'specific-stiffness-v1': { output: 'specific_stiffness', inputs: ['young_modulus', 'density'], novel: ['young_modulus', 'density'] },
  'eqe-responsivity-v1': { output: 'responsivity', inputs: ['eqe'], novel: [] },
  'spectral-photocurrent-v1': { output: 'photocurrent', inputs: ['responsivity'], novel: [] },
  'nep-v1': { output: 'nep', inputs: ['responsivity', 'noise_current'], novel: [] },
  'specific-detectivity-v1': { output: 'detectivity', inputs: ['nep'], novel: [] },
});
const boundaries: Record<DomainProfile, DomainManifest['economicBoundary']> = { 'pv-absorber': 'active-layer-area', thermoelectric: 'processed-leg', 'structural-ceramic': 'accepted-ceramic-piece', detector: 'detector-scenario' };
/** These are closed dependency contracts, not installed physical calculation implementations. */
export function parseDomain(raw: unknown): Readonly<AnyDomainManifest> {
  bounded(raw, 131072); const data = obj(raw, ['schemaVersion', 'id', 'version', 'profile', 'conditionsSHA256', 'nodes', 'outputs', 'economicBoundary', 'limitations']);
  if (data.schemaVersion !== 1 && data.schemaVersion !== 2) reject('domain.schemaVersion', 'UNSUPPORTED_MODEL');
  identifier(data.id); txt(data.version, 'domain.version'); member(data.profile, ['pv-absorber', 'thermoelectric', 'structural-ceramic', 'detector'], 'domain.profile');
  if (data.schemaVersion === 2 && data.profile !== 'pv-absorber') reject('domain.v2Profile', 'UNSUPPORTED_MODEL');
  const profile = data.profile as DomainProfile, requiredOutputs = data.schemaVersion === 2 ? pvV2Required : required[profile];
  digest(data.conditionsSHA256); if (data.economicBoundary !== boundaries[profile]) reject('domain.costBoundary'); uniqueTexts(data.limitations, 32); if (!(data.limitations as string[]).length) reject('domain.limitations');
  arr(data.nodes, 1, 64); const nodes = new Map<string, DomainNode>(); let edges = 0;
  for (const raw of data.nodes) {
    const head = obj(raw, ['id', 'kind', 'metric', 'unit', 'conditionsSHA256', 'modelSHA256', 'outputId', 'sourceSHA256', 'method', 'version', 'inputs'], ['modelSHA256', 'outputId', 'sourceSHA256', 'method', 'version', 'inputs']); identifier(head.id); if (nodes.has(head.id)) reject('domain.duplicateNode'); member(head.kind, ['prediction', 'evidence', 'derivation'], 'domain.nodeKind'); member(head.metric, Object.keys(metricUnits) as Metric[], 'domain.metric'); if (head.unit !== metricUnits[head.metric] || head.conditionsSHA256 !== data.conditionsSHA256) reject('domain.unitContext');
    if (head.kind === 'prediction') { obj(head, ['id', 'kind', 'metric', 'unit', 'conditionsSHA256', 'modelSHA256', 'outputId']); digest(head.modelSHA256); identifier(head.outputId); }
    else if (head.kind === 'evidence') { obj(head, ['id', 'kind', 'metric', 'unit', 'conditionsSHA256', 'sourceSHA256']); digest(head.sourceSHA256); }
    else { obj(head, ['id', 'kind', 'metric', 'unit', 'conditionsSHA256', 'method', 'version', 'inputs']); if (typeof head.method !== 'string' || !Object.hasOwn(rules, head.method) || head.version !== '1.0.0') reject('domain.derivation', 'UNSUPPORTED_MODEL'); uniqueTexts(head.inputs, 8); edges += (head.inputs as string[]).length; if (edges > 128) reject('domain.edges', 'RESOURCE_LIMIT'); }
    nodes.set(head.id, head as unknown as DomainNode);
  }
  const outputs = obj(data.outputs, Object.keys(requiredOutputs)); for (const [slot, id] of Object.entries(outputs)) { identifier(id); const node = nodes.get(id); if (!node || !requiredOutputs[slot].includes(node.metric)) reject('domain.requiredOutput'); }
  for (const node of nodes.values()) if (node.kind === 'derivation') { const rule = rules[node.method]; if (rule.output !== node.metric || node.inputs.some(id => !nodes.has(id)) || canonicalMetrics(node.inputs.map(id => nodes.get(id)!.metric)) !== canonicalMetrics(rule.inputs)) reject('domain.ANDInputs'); }
  const order = dependencyOrder([...nodes.values()]), novel = new Map<string, boolean>();
  for (const id of order) { const node = nodes.get(id)!; novel.set(id, node.kind === 'prediction' || node.kind === 'derivation' && rules[node.method].novel.length > 0 && rules[node.method].novel.every(metric => node.inputs.some(id => nodes.get(id)!.metric === metric && novel.get(id)))); }
  if (data.profile !== 'detector' && Object.values(outputs).some(id => !novel.get(id as string))) reject('domain.lookupIsNotPrediction', 'UNSUPPORTED_MODEL');
  return freeze(clone(raw as AnyDomainManifest));
}
function canonicalMetrics(metrics: readonly Metric[]): string { return metrics.slice().sort().join('|'); }
function dependencyOrder(nodes: readonly DomainNode[]): string[] {
  const pending = new Map(nodes.map(node => [node.id, node.kind === 'derivation' ? node.inputs.slice() : []])), order: string[] = [];
  while (pending.size) { const ready = [...pending].filter(([, inputs]) => inputs.length === 0).map(([id]) => id).sort(); if (!ready.length) reject('domain.cycle', 'UNSUPPORTED_MODEL'); for (const id of ready) { pending.delete(id); order.push(id); } for (const [id, inputs] of pending) pending.set(id, inputs.filter(id => !ready.includes(id))); }
  return order;
}
export function inspectDomainSupport(manifest: Readonly<AnyDomainManifest>, models: readonly AdmittedModel[]) {
  const parsed = parseDomain(manifest), admitted = new Map<string, AdmittedModel>(); if (models.length > 64) reject('models', 'RESOURCE_LIMIT'); for (const model of models) { modelData(model); if (admitted.has(model.sha256)) reject('models.duplicate'); admitted.set(model.sha256, model); }
  const nodes = new Map(parsed.nodes.map(node => [node.id, node])), outcomes = dependencyOrder(parsed.nodes).map(id => {
    const node = nodes.get(id)!;
    if (node.kind === 'evidence') return { id, status: 'external-evidence-unverified' as const };
    if (node.kind === 'derivation') return { id, status: 'physical-implementation-required' as const };
    const model = admitted.get(node.modelSHA256); if (!model) return { id, status: 'missing-model' as const };
    const output = modelData(model).manifest.outputs.find(output => output.id === node.outputId); if (!output || output.metric !== node.metric || output.unit !== node.unit) reject('domain.modelOutputBinding');
    return { id, status: model.scope === 'synthetic-fixture' ? 'synthetic-only' as const : 'admitted-awaiting-candidate-context' as const };
  });
  return freeze({ profile: parsed.profile, publicAvailability: 'unavailable' as const, qualification: 'not-evaluated' as const, outcomes });
}
