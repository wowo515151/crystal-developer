import { inspectBrowserCafesField } from '../../../packages/data/src/cafes-browser-catalogue.mjs';
import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from '../../../packages/data/src/cafes-catalogue-selection.mjs';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind = 'cafes-field-study@1';
const issued = new WeakMap();
const attribution = Object.freeze({
  creators: ['Tenghui Li', 'Chong Sun'], title: 'CAFES-QM9: A Molecular Dataset with DFT and CCSD Electronic Properties',
  doi: '10.5281/zenodo.23068308', license: 'CC BY 4.0', licenseURL: 'https://creativecommons.org/licenses/by/4.0/',
  notice: 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md',
  changes: 'Selected source frame and portable arrays; bounded display samples derived by the stored QH9 evaluator.'
});
const check = value => { if (!value) throw Object.assign(Error('CAFES study unavailable.'), { code: 'VALIDATION_FAILED' }); };
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => check(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...keys].sort().join(','));
const hash = value => sha256Text(canonical(value));
const copy = value => JSON.parse(JSON.stringify(value));
function selectionCheck(s) {
  exact(s, s?.field === 'rhf-mo' ? ['sampleId','field','index','indices'] : ['sampleId','field','indices']);
  check(/^qm9_\d{6}:frame-\d{6}$/.test(s.sampleId) && ['rhf-mo','ccsd-density'].includes(s.field) &&
    (s.field !== 'rhf-mo' || Number.isSafeInteger(s.index) && s.index >= 1 && s.index <= 256) &&
    Array.isArray(s.indices) && s.indices.length >= 1 && s.indices.length <= 32 &&
    s.indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < 35000) && new Set(s.indices).size === s.indices.length);
}
function observationCheck(s, o) {
  exact(o, ['kind','version','sampleId','field','source','method','basis','units','sourceOrbitalIndex','gridPolicy',
    'effectiveMaxVoxels','representation','derivedCubeSHA256','dimensions','voxelCount','origin','axes','coordinateUnits',
    'samples','scientificAccuracy','solverRun']);
  exact(o.source, ['moleculeId','doi','license','creators','notice','shardSHA256','extractionSHA256',
    'compressedPayloadSHA256','decodedPayloadSHA256','geometryFrameSHA256','ccsdArraySHA256']);
  check(o.kind === 'cafes-derived-field-observation' && o.version === 1 && o.sampleId === s.sampleId && o.field === s.field &&
    o.sourceOrbitalIndex === (s.field === 'rhf-mo' ? s.index : null) &&
    o.source.moleculeId === s.sampleId.split(':')[0] && o.source.doi === attribution.doi &&
    o.source.license === attribution.license && canonical(o.source.creators) === canonical(attribution.creators) &&
    o.source.notice === attribution.notice && o.source.shardSHA256 === CAFES_SHARD_SHA256 &&
    [o.source.extractionSHA256,o.source.compressedPayloadSHA256,o.source.decodedPayloadSHA256,
      o.source.geometryFrameSHA256,o.source.ccsdArraySHA256,o.derivedCubeSHA256].every(digest) &&
    o.basis === 'def2-SVP' && o.scientificAccuracy === 'not-qualified' && o.solverRun === false &&
    o.representation === 'derived CUBE UTF-8 from stored QH9 evaluator' &&
    o.units === (s.field === 'rhf-mo' ? 'bohr^-3/2' : 'electron/bohr^3') &&
    o.method === (s.field === 'rhf-mo' ? 'source RHF' : 'source CCSD spin-summed unrelaxed 1-RDM'));
  check(Array.isArray(o.dimensions) && o.dimensions.length === 3 && o.dimensions.every(n => Number.isSafeInteger(n) && n >= 2 && n <= 36) &&
    Number.isSafeInteger(o.voxelCount) && o.voxelCount <= 35000 && Array.isArray(o.samples) &&
    o.samples.length === s.indices.length && o.samples.every((v, i) => {
      exact(v, ['index','value']); return v.index === s.indices[i] && v.index < o.voxelCount && Number.isFinite(v.value);
    }));
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  check(vector(o.origin) && Array.isArray(o.axes) && o.axes.length === 3 && o.axes.every(vector) &&
    o.coordinateUnits === 'angstrom' && o.dimensions.reduce((a, b) => a * b, 1) === o.voxelCount);
  exact(o.gridPolicy, ['spacingBohr','marginBohr','maxDimension','maxVoxels']);
  check(o.gridPolicy.spacingBohr === 0.45 && o.gridPolicy.marginBohr === 4.2 &&
    o.gridPolicy.maxDimension === 36 && o.gridPolicy.maxVoxels === 35000);
}
function bounded(value) { inspectJson(value, { maxBytes: 131072, maxDepth: 24, maxNodes: 4096 }); }
async function verify(record) {
  bounded(record); exact(record, ['kind','version','projectId','baseRevision','selection','observation','attribution','dependencies','sha256']);
  check(record.kind === kind && record.version === 1 && typeof record.projectId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/.test(record.projectId) && Number.isSafeInteger(record.baseRevision) &&
    record.baseRevision >= 1 && digest(record.sha256) && canonical(record.attribution) === canonical(attribution));
  exact(record.dependencies, ['catalogueSHA256','reportSHA256','payloadBytes','runtime']);
  check(record.dependencies.catalogueSHA256 === CAFES_CATALOGUE_SHA256 &&
    record.dependencies.reportSHA256 === '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e' &&
    record.dependencies.payloadBytes === 'not-embedded' && record.dependencies.runtime === 'not-embedded');
  selectionCheck(record.selection); observationCheck(record.selection, record.observation);
  const { sha256, ...body } = record; check(await hash(body) === sha256);
  return freeze(copy(record));
}
/** Explicit inspection issues a live, immutable result. Imported records never enter this map. */
export async function inspectCafesWorkbenchField(selection, signal) {
  bounded(selection); selectionCheck(selection);
  const captured = freeze(copy(selection)), result = await inspectBrowserCafesField(captured, signal);
  check(!signal?.aborted); observationCheck(captured, result);
  const live = freeze(copy(result)); issued.set(live, captured); return live;
}
export async function inspectCafesFieldRecords(records) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  check(Array.isArray(records));
  const selected = records.filter(r => r?.kind === kind); check(selected.length <= 32);
  const entries = [], seen = new Set();
  for (const row of selected) {
    try {
      const record = await verify(row); check(!seen.has(record.sha256)); seen.add(record.sha256);
      entries.push({ status: 'integrity-checked-untrusted', record });
    } catch { entries.push({ status: 'invalid' }); }
  }
  return freeze({ entries, authority: 'none', executed: false });
}
export async function saveCafesFieldStudy(session, result, id, revision, selected) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  const selection = issued.get(result); check(selection && current());
  const existing = await inspectCafesFieldRecords(session.document.authoredRecords); check(existing.entries.length < 32 && current());
  const body = { kind, version: 1, projectId: id, baseRevision: revision, selection, observation: result, attribution,
    dependencies: { catalogueSHA256: CAFES_CATALOGUE_SHA256,
      reportSHA256: '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e',
      payloadBytes: 'not-embedded', runtime: 'not-embedded' } };
  const record = await verify({ ...body, sha256: await hash(body) }); check(current());
  const saved = await session.appendAuthoredRecords(revision, [record], current);
  return { revision: saved.state.project.revision, accepted: saved.accepted, sha256: record.sha256 };
}
export async function exportCafesFieldProject(session, id, revision, selected) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'cafes-field-project-package',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' }, sha256Text);
  const native = sealed.manifest.entries.find(e => e.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data); check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
export async function inspectCafesFieldPackage(text) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id, revision: latest.revision,
    evidence: await inspectCafesFieldRecords(latest.document.authoredRecords), imported: false, executed: false, authority: 'none' });
}
