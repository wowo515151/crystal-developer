import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { reopenChainAStudy } from '../../../packages/chains/src/chain-a-study.ts';
import { reopenChainFProject } from '../../../packages/chains/src/chain-f.ts';
import { researchPackageLimits, sealResearchPackage, validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

type Owner = 'chain-a' | 'chain-f';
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
/** Wrap an existing native export. No source lookup or chain execution occurs here. */
export async function prepareRetainedChainEvidence(owner: Owner, portable: string) {
  requireEvidence(owner === 'chain-a' || owner === 'chain-f');
  requireEvidence(typeof portable === 'string' && portable.length > 0 && portable.length <= limit &&
    new TextEncoder().encode(portable).byteLength <= limit);
  let packageText = portable;
  if (owner === 'chain-f') {
    const { evidence } = await reopenChainFProject(portable);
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
  const binding = await inspectPackage(owner, packageText);
  const body = { kind: 'retained-chain-evidence', version: 1, owner, originClaim: 'native-produced-in-session',
    packageText, packageSHA256: await sha256Text(packageText), binding };
  const record = { ...body, sha256: await hash(body) };
  bounded(record);
  return freeze(record);
}
/** Validate saved data only. The origin claim never issues a native handle. */
export async function inspectRetainedChainEvidence(raw: unknown) {
  bounded(raw);
  exact(raw, ['kind','version','owner','originClaim','packageText','packageSHA256','binding','sha256']);
  requireEvidence(raw.kind === 'retained-chain-evidence' && raw.version === 1 &&
    (raw.owner === 'chain-a' || raw.owner === 'chain-f') && raw.originClaim === 'native-produced-in-session' &&
    typeof raw.packageText === 'string');
  const record = JSON.parse(JSON.stringify(raw)) as Record<string, any>;
  const { sha256, ...body } = record;
  requireEvidence(await sha256Text(record.packageText) === record.packageSHA256 && await hash(body) === sha256);
  const binding = await inspectPackage(record.owner, record.packageText);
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
