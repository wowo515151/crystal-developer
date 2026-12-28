import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from '../../../packages/data/src/cafes-catalogue-selection.mjs';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind = 'cafes-field-study@1';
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
export function validateCafesFieldSelection(s) {
  exact(s, s?.field === 'rhf-mo' ? ['sampleId','field','index','indices'] : ['sampleId','field','indices']);
  check(/^qm9_\d{6}:frame-\d{6}$/.test(s.sampleId) && ['rhf-mo','ccsd-density'].includes(s.field) &&
    (s.field !== 'rhf-mo' || Number.isSafeInteger(s.index) && s.index >= 1 && s.index <= 256) &&
    Array.isArray(s.indices) && s.indices.length >= 1 && s.indices.length <= 32 &&
    s.indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < 35000) && new Set(s.indices).size === s.indices.length);
}
export function validateCafesFieldObservation(s, o) {
  const legacyKeys = ['kind','version','sampleId','field','source','method','basis','units','sourceOrbitalIndex','gridPolicy',
    'effectiveMaxVoxels','representation','derivedCubeSHA256','dimensions','voxelCount','origin','axes','coordinateUnits',
    'samples','scientificAccuracy','solverRun'];
  const observedSemantics = Object.hasOwn(o ?? {}, 'sourceOrbitalOccupation');
  exact(o, observedSemantics ? [...legacyKeys,'sourceOrbitalOccupation','fieldSemantics','sourceSpin','spinSemantics'] : legacyKeys);
  exact(o.source, ['moleculeId','doi','license','creators','notice','shardSHA256','extractionSHA256',
    'compressedPayloadSHA256','decodedPayloadSHA256','geometryFrameSHA256','ccsdArraySHA256']);
  check(o.kind === 'cafes-derived-field-observation' && o.version === 1 && o.sampleId === s.sampleId && o.field === s.field &&
    o.sourceOrbitalIndex === (s.field === 'rhf-mo' ? s.index : null) &&
    (!observedSemantics || (o.sourceOrbitalOccupation === null || Number.isFinite(o.sourceOrbitalOccupation)) &&
      (s.field === 'ccsd-density' ? o.sourceOrbitalOccupation === null : true) &&
      typeof o.fieldSemantics === 'string' && o.fieldSemantics.length > 0 && o.fieldSemantics.length <= 256 &&
      (o.sourceSpin === null || Number.isFinite(o.sourceSpin)) && typeof o.spinSemantics === 'string' &&
      o.spinSemantics.length > 0 && o.spinSemantics.length <= 512) &&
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
export async function verifyCafesFieldRecord(record) {
  bounded(record); exact(record, ['kind','version','projectId','baseRevision','selection','observation','attribution','dependencies','sha256']);
  check(record.kind === kind && record.version === 1 && typeof record.projectId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/.test(record.projectId) && Number.isSafeInteger(record.baseRevision) &&
    record.baseRevision >= 1 && digest(record.sha256) && canonical(record.attribution) === canonical(attribution));
  exact(record.dependencies, ['catalogueSHA256','reportSHA256','payloadBytes','runtime']);
  check(record.dependencies.catalogueSHA256 === CAFES_CATALOGUE_SHA256 &&
    record.dependencies.reportSHA256 === '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e' &&
    record.dependencies.payloadBytes === 'not-embedded' && record.dependencies.runtime === 'not-embedded');
  validateCafesFieldSelection(record.selection); validateCafesFieldObservation(record.selection, record.observation);
  const { sha256, ...body } = record; check(await hash(body) === sha256);
  return freeze(copy(record));
}

export const cafesFieldStudyProfile = freeze({ kind, attribution, dependencies: {
  catalogueSHA256: CAFES_CATALOGUE_SHA256,
  reportSHA256: '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e',
  payloadBytes: 'not-embedded', runtime: 'not-embedded' } });
const active = signal => { if (signal?.aborted) throw Object.assign(Error('CAFES inspection cancelled.'), { code: 'CANCELLED' }); };
export async function inspectCafesFieldRecords(records, signal) {
  active(signal);
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  check(Array.isArray(records));
  const selected = records.filter(r => r?.kind === kind); check(selected.length <= 32);
  const entries = [], seen = new Set();
  for (const row of selected) {
    active(signal);
    try {
      const record = await verifyCafesFieldRecord(row); check(!seen.has(record.sha256)); seen.add(record.sha256);
      entries.push({ status: 'integrity-checked-untrusted', record });
    } catch { active(signal); entries.push({ status: 'invalid' }); }
  }
  active(signal);
  return freeze({ entries, authority: 'none', executed: false });
}
export async function inspectCafesFieldPackage(text, signal) {
  active(signal);
  check(typeof text === 'string' && text.length <= 2097152);
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  active(signal);
  const latest = opened.original.revisions.at(-1); check(latest);
  const evidence = await inspectCafesFieldRecords(latest.document.authoredRecords, signal);
  active(signal);
  const { completeness, dependencies, entries, replayCompatibility } = opened.manifest;
  const accepted = evidence.entries.filter(row => row.status === 'integrity-checked-untrusted');
  const review = {
    revisionCount: opened.original.revisions.length,
    otherAuthoredRecords: latest.document.authoredRecords.length - evidence.entries.length,
    completeness: completeness.state, reasons: completeness.reasons,
    inventory: completeness.dependencyInventory,
    declaredReplay: replayCompatibility.state, declaredBlockers: replayCompatibility.blockers,
    requiredGaps: entries.filter(e => e.required && e.availability !== 'included')
      .map(({ id, kind, availability, unavailableReason }) => ({ id, kind, availability, reason: unavailableReason ?? null })),
    dependencies: dependencies.map(({ kind, id, version, availability, sha256, bytes, rightsStatus, unavailableReason }) =>
      ({ kind, id, version, availability, sha256, bytes, rightsStatus: rightsStatus ?? null, reason: unavailableReason ?? null })),
    fieldRecords: accepted.length, invalidRecords: evidence.entries.length - accepted.length,
    distinctFrames: new Set(accepted.map(row => row.record.observation.source.geometryFrameSHA256)).size,
    externalFieldPayloads: new Set(accepted.map(row => row.record.observation.source.compressedPayloadSHA256)).size,
    fieldAttribution: accepted.length ? attribution : null
  };
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id, revision: latest.revision,
    review, evidence, imported: false, executed: false, authority: 'none' });
}
