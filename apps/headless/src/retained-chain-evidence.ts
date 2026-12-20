import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { reopenChainAStudy } from '../../../packages/chains/src/chain-a-study.ts';
import { reopenChainFProject, reopenChainFComparison } from '../../../packages/chains/src/chain-f.ts';
import { reopenAnyChainDProject } from '../../../packages/chains/src/chain-d-acquired.ts';
import { reopenChainEProject } from '../../../packages/chains/src/chain-e.ts';
import { reopenSyntheticCeramicProject } from '../../../packages/chains/src/chain-ceramic.ts';
import { reopenSyntheticThermalProject } from '../../../packages/chains/src/chain-thermal-screen.ts';
import { inspectSyntheticSLMEProject } from '../../../packages/chains/src/chain-slme-controller.ts';
import { reopenSyntheticZTProject } from '../../../packages/chains/src/chain-zt.ts';
import { reopenChainAGraphEvidence } from '../../../packages/chains/src/chain-a-graph-controller.ts';
import { reopenCampaignProject } from '../../../packages/chains/src/chain-campaign-project.ts';
import { readCapturedChainBReplay } from '../../../packages/chains/src/chain-b-replay.ts';
import { capturedChainBRuntimeIdentity } from '../../../packages/chains/src/chain-b-study.ts';
import { researchPackageLimits, sealResearchPackage, validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

type Owner = 'chain-a' | 'chain-b' | 'chain-d' | 'chain-e' | 'chain-f' | 'chain-f-comparison' | 'chain-zt' | 'chain-a-graph' | 'chain-ceramic' | 'chain-thermal' | 'chain-slme' | 'chain-campaign';
type ExtendedOwner = 'chain-b' | 'chain-f-comparison' | 'chain-zt' | 'chain-a-graph' | 'chain-ceramic' | 'chain-thermal' | 'chain-slme' | 'chain-campaign';
const limit = researchPackageLimits.bytes;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireEvidence(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Retained chain evidence is invalid or unavailable.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
function bounded(value: unknown) {
  inspectJson(value, { maxBytes: limit, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000 });
}
function steps(result: any) {
  requireEvidence(result && Array.isArray(result.results) && result.results.length > 0 && result.results.length <= 16);
  return result.results.map((node: any) => {
    requireEvidence(node.status === 'succeeded' && node.artifact && node.receipt && typeof node.receipt.method === 'string');
    return { id: node.id, method: node.receipt.method, outputSHA256: node.artifact.sha256, receipt: node.receipt };
  });
}
function fBinding(evidence: any) {
  const result = evidence.result;
  return { source: evidence.case.source, caseSHA256: evidence.case.caseSHA256,
    inputsSHA256: result.inputsSHA256, definitionSHA256: result.definitionSHA256, steps: steps(result) };
}
function fPackageParts(evidence: any) {
  const binding = fBinding(evidence);
  return { source: binding.source, inputs: { caseSHA256: binding.caseSHA256, inputsSHA256: binding.inputsSHA256,
    definitionSHA256: binding.definitionSHA256 }, events: binding.steps };
}
function outcomeSteps(result: any) {
  requireEvidence(result && Array.isArray(result.results) && result.results.length > 0 && result.results.length <= 16);
  return result.results.map((node: any) => {
    const definition = result.definition.nodes.find((item: any) => item.id === node.id);
    requireEvidence(definition && ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status));
    return { id: node.id, operator: definition.operator, parameters: definition.parameters, binding: definition.binding,
      status: node.status, code: node.code ?? null, method: node.receipt?.method ?? null,
      receipt: node.receipt ?? null, outputSHA256: node.artifact?.sha256 ?? null };
  });
}
function resultBinding(result: any) {
  return { inputsSHA256: result.inputsSHA256, definitionSHA256: result.definitionSHA256,
    definition: result.definition, steps: outcomeSteps(result), outputs: result.outputs.map((node: any) => node.id) };
}
function aOutcomeBinding(study: any) {
  return { sourceCaptureTrust: 'caller-supplied-unverified', captureSHA256: study.captureSHA256,
    scope: study.scope, counts: study.counts, selection: study.selection,
    rows: study.rows.map((row: any, index: number) => {
      const capture = study.capture.records[index];
      const source = 'unavailable' in capture ? capture : (({ sdf: _sdf, ...metadata }) => metadata)(capture);
      return { cid: row.cid, source, status: row.status, reason: row.reason,
        result: row.result ? resultBinding(row.result) : null };
    }) };
}
function nativeOutcomeBinding(owner: 'chain-d' | 'chain-e' | 'chain-f', evidence: any) {
  const result = owner === 'chain-f' ? evidence.result : evidence;
  const source = owner === 'chain-f' ? evidence.case.source : result.inputs.record.source;
  return { source, caseSHA256: owner === 'chain-f' ? evidence.case.caseSHA256 : null, ...resultBinding(result) };
}
function outcomeParts(binding: ReturnType<typeof nativeOutcomeBinding>) {
  return { source: binding.source, inputs: { caseSHA256: binding.caseSHA256, inputsSHA256: binding.inputsSHA256,
    definitionSHA256: binding.definitionSHA256, definition: binding.definition }, events: binding.steps };
}
async function reopenNative(owner: 'chain-d' | 'chain-e' | 'chain-f', text: string) {
  if (owner === 'chain-d') return (await reopenAnyChainDProject(text)).result;
  if (owner === 'chain-e') return (await reopenChainEProject(text)).result;
  return (await reopenChainFProject(text)).evidence;
}
async function inspectOutcomePackage(owner: Owner, text: string) {
  requireEvidence(typeof text === 'string' && text.length > 0 && text.length <= limit &&
    new TextEncoder().encode(text).byteLength <= limit);
  if (owner === 'chain-a') {
    const { manifest } = await validateResearchPackageJSON(text, sha256Text);
    requireEvidence(manifest.packageId === 'chain-a-package' && manifest.producer.id === owner &&
      ['1','2'].includes(manifest.producer.version) && manifest.entries.length === 4 && manifest.dependencies.length === 0 &&
      manifest.replayCompatibility.state === 'requires-dependencies');
    const { study } = await reopenChainAStudy(text);
    requireEvidence(manifest.producer.version === String(study.schemaVersion));
    return aOutcomeBinding(study);
  }
  const { manifest } = await validateResearchPackageJSON(text, sha256Text);
  requireEvidence(manifest.packageId === owner + '-package' && manifest.producer.id === owner &&
    manifest.producer.version === '2' && manifest.entries.length === 4 && manifest.dependencies.length === 0 &&
    manifest.replayCompatibility.state === 'requires-dependencies');
  const entry = (id: string, kind: string) => {
    const item = manifest.entries.find(value => value.id === id && value.kind === kind);
    requireEvidence(item?.availability === 'included'); return item.data;
  };
  const project = entry('project', 'evidence'); requireEvidence(typeof project === 'string');
  requireEvidence(owner === 'chain-d' || owner === 'chain-e' || owner === 'chain-f');
  const binding = nativeOutcomeBinding(owner, await reopenNative(owner, project));
  const parts = outcomeParts(binding);
  requireEvidence(canonical(entry('source', 'source')) === canonical(parts.source) &&
    canonical(entry('inputs', 'inputs')) === canonical(parts.inputs) && canonical(entry('events', 'events')) === canonical(parts.events));
  return binding;
}
async function inspectPackage(owner: Owner, text: string) {
  requireEvidence(typeof text === 'string' && text.length > 0 && text.length <= limit &&
    new TextEncoder().encode(text).byteLength <= limit);
  if (owner === 'chain-a') {
    const { manifest } = await validateResearchPackageJSON(text, sha256Text);
    requireEvidence(manifest.packageId === 'chain-a-package' && manifest.producer.id === 'chain-a' &&
      ['1','2'].includes(manifest.producer.version) && manifest.entries.length === 4 && manifest.dependencies.length === 0 &&
      manifest.replayCompatibility.state === 'requires-dependencies');
    const { study } = await reopenChainAStudy(text);
    requireEvidence(manifest.producer.version === String(study.schemaVersion));
    const row = study.rows.find(item => item.cid === study.selection.cid);
    requireEvidence(row?.geometry && row.result);
    return { source: row.geometry.source, captureSHA256: study.captureSHA256, selectedCid: row.cid,
      sourceCaptureTrust: 'caller-supplied-unverified', inputsSHA256: row.result.inputsSHA256,
      definitionSHA256: row.result.definitionSHA256, steps: steps(row.result) };
  }
  const { manifest } = await validateResearchPackageJSON(text, sha256Text);
  requireEvidence(manifest.packageId === 'chain-f-package' && manifest.producer.id === 'chain-f' &&
    manifest.producer.version === '1' && manifest.entries.length === 4 && manifest.dependencies.length === 0 &&
    manifest.replayCompatibility.state === 'requires-dependencies');
  const entry = (id: string, kind: string) => {
    const item = manifest.entries.find(value => value.id === id && value.kind === kind);
    requireEvidence(item?.availability === 'included'); return item.data;
  };
  const project = entry('project', 'evidence');
  requireEvidence(typeof project === 'string');
  const { evidence } = await reopenChainFProject(project);
  const parts = fPackageParts(evidence);
  requireEvidence(canonical(entry('source', 'source')) === canonical(parts.source) &&
    canonical(entry('inputs', 'inputs')) === canonical(parts.inputs) &&
    canonical(entry('events', 'events')) === canonical(parts.events));
  return fBinding(evidence);
}
/** Bind the fixed synthetic tools' existing inert codecs without issuing a native handle. */
async function extendedParts(owner: ExtendedOwner, portable: string) {
  if (owner === 'chain-b') {
    const { summary, projectSHA256, recordSHA256 } = await readCapturedChainBReplay(portable);
    const source = summary.source;
    const inputs = { captureSHA256: summary.captureSHA256, molBlockSHA256: summary.molBlockSHA256,
      graphSHA256: summary.graphSHA256, method: summary.method, frame: summary.frame,
      parameters: summary.parameters, definitionSHA256: summary.definitionSHA256, inputsSHA256: summary.inputsSHA256 };
    const events = { projectSHA256, recordSHA256, preparationSHA256: summary.preparationSHA256,
      receiptSHA256: summary.receiptSHA256, artifactSHA256: summary.artifactSHA256,
      status: summary.status, outcome: summary.outcome, selectedSeed: summary.selectedSeed,
      runtimeIdentity: summary.runtimeIdentity };
    return { source, inputs, events, binding: { sourceCaptureTrust: 'caller-supplied-unverified',
      scientificQualification: false, source, inputs, events } };
  }
  if (owner === 'chain-f-comparison') {
    const { evidence } = await reopenChainFComparison(portable);
    const studies = await Promise.all(evidence.projects.map(async (text: string) => {
      const { evidence: item } = await reopenChainFProject(text);
      return { source: item.case.source, caseSHA256: item.case.caseSHA256,
        inputsSHA256: item.result.inputsSHA256, definitionSHA256: item.result.definitionSHA256,
        steps: outcomeSteps(item.result) };
    }));
    const comparison = evidence.comparison, target = comparison.ranking?.targets[0];
    const source = studies.map((item: any) => item.source);
    const inputs = { request: evidence.request, studies: studies.map(({ steps: _steps, ...item }: any) => item) };
    const events = { comparisonSHA256: await hash(comparison), counts: comparison.counts, rows: comparison.rows,
      state: comparison.ranking?.state ?? null, frontier: target?.frontier ?? null, weightedOrder: target?.weightedOrder ?? null };
    return { source, inputs, events, binding: { source, inputs, events } };
  }
  if (owner === 'chain-campaign') {
    const { evidence } = await reopenCampaignProject(portable);
    requireEvidence(evidence.schemaVersion === 2 && evidence.scope === 'acquired-finite-point-distances' && evidence.manifest.acquisition && evidence.acquiredCoverage);
    const binding = { sourceScope: evidence.scope, sourceCaptureSHA256: evidence.manifest.acquisition!.captureSHA256,
      sourceStudySHA256: evidence.manifest.acquisition!.studySHA256, selection: evidence.manifest.acquisition!.selection,
      manifestSHA256: evidence.manifestSHA256, method: evidence.manifest.method,
      methodBundleSHA256: evidence.manifest.methodBundleSHA256, evidenceSHA256: evidence.evidenceSHA256,
      counts: evidence.counts, coverage: evidence.acquiredCoverage };
    return { binding, source: { captureSHA256: binding.sourceCaptureSHA256, studySHA256: binding.sourceStudySHA256 },
      inputs: { manifestSHA256: binding.manifestSHA256, method: binding.method, methodBundleSHA256: binding.methodBundleSHA256,
        selection: binding.selection }, events: await Promise.all(evidence.rows.map(async row => ({ id: row.id, status: row.status,
        inputSHA256: row.inputSHA256, definitionSHA256: row.definitionSHA256, code: row.code ?? null,
        duplicateOf: row.duplicateOf ?? null, resultSHA256: row.result ? await hash(row.result) : null }))) };
  }
  const opened = owner === 'chain-thermal' ? await reopenSyntheticThermalProject(portable) :
    owner === 'chain-slme' ? await inspectSyntheticSLMEProject(portable) :
    owner === 'chain-ceramic' ? await reopenSyntheticCeramicProject(portable) :
    owner === 'chain-zt' ? await reopenSyntheticZTProject(portable) : await reopenChainAGraphEvidence(portable);
  const result: any = opened.result;
  const selection = owner === 'chain-a-graph' ? (opened as Awaited<ReturnType<typeof reopenChainAGraphEvidence>>).selection : null;
  const source = owner !== 'chain-a-graph' ? result.inputs.bundle : result.inputs;
  const steps = result.results.map(node => ({ id: node.id, status: node.status,
    code: 'code' in node ? node.code : null, method: node.receipt?.method ?? null,
    receipt: node.receipt ?? null, outputSHA256: node.artifact?.sha256 ?? null }));
  const binding = { sourceScope: 'synthetic-fixture-only', scientificAdmission: false, source,
    inputs: result.inputs, definition: result.definition, inputsSHA256: result.inputsSHA256,
    definitionSHA256: result.definitionSHA256, selection, steps, outputs: result.outputs.map(node => node.id) };
  return { binding, source, inputs: { inputs: result.inputs, definition: result.definition,
    inputsSHA256: result.inputsSHA256, definitionSHA256: result.definitionSHA256, selection }, events: steps };
}
async function inspectExtendedPackage(owner: ExtendedOwner, text: string) {
  requireEvidence(typeof text === 'string' && text.length > 0 && text.length <= limit &&
    new TextEncoder().encode(text).byteLength <= limit);
  const { manifest } = await validateResearchPackageJSON(text, sha256Text);
  requireEvidence(manifest.packageId === owner + '-package' && manifest.producer.id === owner &&
    manifest.producer.version === (owner === 'chain-b' ? '5' : owner === 'chain-f-comparison' ? '4' : '3') && manifest.entries.length === 4 &&
    (owner === 'chain-b' ? canonical(manifest.dependencies) === canonical(await chainBDependencies()) : manifest.dependencies.length === 0) &&
    manifest.replayCompatibility.state === 'requires-dependencies');
  const entry = (id: string, kind: string) => {
    const item = manifest.entries.find(value => value.id === id && value.kind === kind);
    requireEvidence(item?.availability === 'included'); return item.data;
  };
  const portable = entry('project', 'evidence'); requireEvidence(typeof portable === 'string');
  const parts = await extendedParts(owner, portable);
  requireEvidence(canonical(entry('source', 'source')) === canonical(parts.source) &&
    canonical(entry('inputs', 'inputs')) === canonical(parts.inputs) && canonical(entry('events', 'events')) === canonical(parts.events));
  return parts.binding;
}
// Reference-only declarations identify the fixed runtime. They never fetch or grant it.
function chainBDependencies() {
  const runtime = capturedChainBRuntimeIdentity;
  return [
    { kind: 'model', id: 'openchemlib-js', version: runtime.version, availability: 'reference-only',
      sha256: runtime.moduleSHA256, bytes: 1101184 },
    { kind: 'data', id: 'openchemlib-resources', version: runtime.version, availability: 'reference-only',
      sha256: runtime.resourcesSHA256, bytes: 1351963 }
  ];
}
/** Wrap an existing native export. No source lookup or chain execution occurs here. */
export async function prepareRetainedChainEvidence(owner: Owner, portable: string) {
  requireEvidence(['chain-a','chain-b','chain-d','chain-e','chain-f','chain-f-comparison','chain-zt','chain-a-graph','chain-ceramic','chain-thermal','chain-slme','chain-campaign'].includes(owner));
  requireEvidence(typeof portable === 'string' && portable.length > 0 && portable.length <= limit &&
    new TextEncoder().encode(portable).byteLength <= limit);
  let packageText = portable, version: 1 | 2 | 3 | 4 | 5 = 1;
  if (owner === 'chain-b' || owner === 'chain-f-comparison' || owner === 'chain-zt' || owner === 'chain-a-graph' || owner === 'chain-ceramic' || owner === 'chain-thermal' || owner === 'chain-slme' || owner === 'chain-campaign') {
    version = owner === 'chain-b' ? 5 : owner === 'chain-f-comparison' ? 4 : 3;
    const parts = await extendedParts(owner, portable);
    const sealed = await sealResearchPackage({ packageId: owner + '-package', createdAt: new Date().toISOString(),
      producer: { id: owner, version: String(version) },
      completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['NATIVE_RUNTIME_NOT_EMBEDDED'] },
      replayCompatibility: { state: 'requires-dependencies' }, dependencies: owner === 'chain-b' ? await chainBDependencies() as any : [], entries: [
        { id: 'source', kind: 'source', path: 'source.json', required: true, availability: 'included', data: parts.source as any },
        { id: 'inputs', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included', data: parts.inputs as any },
        { id: 'events', kind: 'events', path: 'events.json', required: true, availability: 'included', data: parts.events as any },
        { id: 'project', kind: 'evidence', path: 'project.json', required: true, availability: 'included', data: portable }
      ] }, sha256Text);
    packageText = sealed.text;
  } else if (owner === 'chain-a') {
    const { study } = await reopenChainAStudy(portable);
    const selected = study.rows.find(row => row.cid === study.selection.cid);
    if (!selected?.geometry || !selected.result || selected.result.results.some(node => node.status !== 'succeeded')) version = 2;
  } else if (owner === 'chain-f') {
    const { evidence } = await reopenChainFProject(portable);
    if (evidence.result.results.some((node: any) => node.status !== 'succeeded')) version = 2;
    if (version === 1) {
    const parts = fPackageParts(evidence);
    const sealed = await sealResearchPackage({ packageId: 'chain-f-package', createdAt: new Date().toISOString(),
      producer: { id: 'chain-f', version: '1' },
      completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['NATIVE_RUNTIME_NOT_EMBEDDED'] },
      replayCompatibility: { state: 'requires-dependencies' }, dependencies: [], entries: [
        { id: 'source', kind: 'source', path: 'source.json', required: true, availability: 'included', data: parts.source as any },
        { id: 'inputs', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included', data: parts.inputs as any },
        { id: 'events', kind: 'events', path: 'events.json', required: true, availability: 'included', data: parts.events as any },
        { id: 'project', kind: 'evidence', path: 'project.json', required: true, availability: 'included', data: portable }
      ] }, sha256Text);
    packageText = sealed.text;
    }
  } else version = 2;
  if (version === 2 && (owner === 'chain-d' || owner === 'chain-e' || owner === 'chain-f')) {
    const binding = nativeOutcomeBinding(owner, await reopenNative(owner, portable));
    const parts = outcomeParts(binding);
    const sealed = await sealResearchPackage({ packageId: owner + '-package', createdAt: new Date().toISOString(),
      producer: { id: owner, version: '2' },
      completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['NATIVE_RUNTIME_NOT_EMBEDDED'] },
      replayCompatibility: { state: 'requires-dependencies' }, dependencies: [], entries: [
        { id: 'source', kind: 'source', path: 'source.json', required: true, availability: 'included', data: parts.source as any },
        { id: 'inputs', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included', data: parts.inputs as any },
        { id: 'events', kind: 'events', path: 'events.json', required: true, availability: 'included', data: parts.events as any },
        { id: 'project', kind: 'evidence', path: 'project.json', required: true, availability: 'included', data: portable }
      ] }, sha256Text);
    packageText = sealed.text;
  }
  const binding = await ((version === 3 || version === 4 || version === 5) && (owner === 'chain-b' || owner === 'chain-f-comparison' || owner === 'chain-zt' || owner === 'chain-a-graph' || owner === 'chain-ceramic' || owner === 'chain-thermal' || owner === 'chain-slme' || owner === 'chain-campaign') ?
    inspectExtendedPackage(owner, packageText) : version === 1 ? inspectPackage(owner, packageText) : inspectOutcomePackage(owner, packageText));
  const body = { kind: 'retained-chain-evidence', version, owner, originClaim: 'native-produced-in-session',
    packageText, packageSHA256: await sha256Text(packageText), binding };
  const record = { ...body, sha256: await hash(body) };
  bounded(record);
  return freeze(record);
}
/** Validate saved data only. The origin claim never issues a native handle. */
export async function inspectRetainedChainEvidence(raw: unknown) {
  bounded(raw);
  exact(raw, ['kind','version','owner','originClaim','packageText','packageSHA256','binding','sha256']);
  requireEvidence(raw.kind === 'retained-chain-evidence' && (raw.version === 1 || raw.version === 2 || raw.version === 3 || raw.version === 4 || raw.version === 5) &&
    ['chain-a','chain-b','chain-d','chain-e','chain-f','chain-f-comparison','chain-zt','chain-a-graph','chain-ceramic','chain-thermal','chain-slme','chain-campaign'].includes(raw.owner) &&
    (raw.version === 5 ? raw.owner === 'chain-b' : raw.version === 4 ? raw.owner === 'chain-f-comparison' : raw.version === 3 ? ['chain-zt','chain-a-graph','chain-ceramic','chain-thermal','chain-slme','chain-campaign'].includes(raw.owner) : ['chain-a','chain-d','chain-e','chain-f'].includes(raw.owner)) &&
    (raw.version !== 1 || raw.owner === 'chain-a' || raw.owner === 'chain-f') && raw.originClaim === 'native-produced-in-session' &&
    typeof raw.packageText === 'string');
  const record = JSON.parse(JSON.stringify(raw)) as Record<string, any>;
  const { sha256, ...body } = record;
  requireEvidence(await sha256Text(record.packageText) === record.packageSHA256 && await hash(body) === sha256);
  const binding = await (record.version === 3 || record.version === 4 || record.version === 5 ? inspectExtendedPackage(record.owner, record.packageText) :
    record.version === 1 ? inspectPackage(record.owner, record.packageText) : inspectOutcomePackage(record.owner, record.packageText));
  requireEvidence(canonical(binding) === canonical(record.binding));
  return freeze({ trust: 'integrity-checked-untrusted' as const, owner: record.owner as Owner,
    originClaim: record.originClaim as string, sha256: sha256 as string, packageSHA256: record.packageSHA256 as string,
    binding, packageText: record.packageText as string });
}
/** Append through the existing revision/CAS path. The caller captures the session and revision before exporting. */
export async function saveRetainedChainEvidence(session: WorkbenchProjectSession, revision: number, owner: Owner, portable: string) {
  const record = await prepareRetainedChainEvidence(owner, portable);
  if (session.state.project.revision !== revision)
    throw Object.assign(new Error('Project revision changed before evidence save.'), { code: 'REVISION_CONFLICT' });
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  requireEvidence(records.length < 16);
  if (records.some(row => row.owner === owner && canonical(row.binding) === canonical(record.binding)))
    throw Object.assign(new Error('Evidence is already retained.'), { code: 'REVISION_CONFLICT' });
  return session.appendAuthoredRecords(revision, [record as any]);
}
/** Inspect only the bounded retained records in the current document. */
export async function readRetainedChainEvidence(session: WorkbenchProjectSession) {
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  requireEvidence(records.length <= 16);
  const result = [];
  for (const record of records) result.push(await inspectRetainedChainEvidence(record));
  return freeze(result);
}
