import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPubChemMetadata, planMolecularCompatibility, pubchemItemTrustRegistrySummary,
  pubchemMethodSupportReasons, retainedMolecularSample } from '../packages/chains/src/molecular-compatibility.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = path => sha256(readFileSync(path));
let receiptPath;
for (let directory = root; ; directory = dirname(directory)) {
  const candidate = resolve(directory, retainedMolecularSample.path);
  if (existsSync(candidate) && pin(candidate) === retainedMolecularSample.sha256) { receiptPath = candidate; break; }
  if (dirname(directory) === directory) break;
}
if (!receiptPath) throw new Error('Pinned local PubChem receipt is unavailable.');
const receiptBytes = readFileSync(receiptPath);
const receiptText = receiptBytes.toString('utf8');
const receipt = JSON.parse(receiptText);
if (receipt.schema !== 'crystaldeveloper.molecular-identity-structure-followup@1' ||
    receipt.cohort?.records?.length !== 8) throw new Error('Pinned receipt identity failed.');

const recordRequests = receipt.cohort.records.map((record, index) => ({ requestId: `private-record-${index + 1}`, recordCid: record.cid }));
const methodIds = ['pair-distance-histogram@1', 'openchemlib-mmff94'];
const methodRequests = methodIds.map((methodId, index) => ({ requestId: `method-${index + 1}`, methodId }));
const recordFirst = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests: recordRequests });
const methodFirst = await planMolecularCompatibility(receiptText, { direction: 'method-first', requests: methodRequests });
const recordsByCid = new Map(receipt.cohort.records.map(record => [record.cid, record]));
const methodsById = new Map(recordFirst.methods.map(method => [method.id, method]));
const directions = new Map();
for (const row of recordFirst.rows) for (const pair of row.methods)
  directions.set(`${row.recordCid}\u0000${pair.methodId}`, pair.firstFailure);
let parity = true;
for (const row of methodFirst.rows) for (const pair of row.records)
  if (directions.get(`${pair.recordCid}\u0000${row.methodId}`) !== pair.firstFailure) parity = false;
if (!parity || directions.size !== 16) throw new Error('PubChem item/method direction parity failed.');

const supportCounts = Object.create(null);
for (const [key] of directions) {
  const [cid, methodId] = key.split('\u0000');
  for (const reason of pubchemMethodSupportReasons(recordsByCid.get(cid), methodsById.get(methodId)))
    supportCounts[reason] = (supportCounts[reason] ?? 0) + 1;
}
const firstFailureCounts = Object.create(null);
for (const code of directions.values()) firstFailureCounts[code ?? 'none'] = (firstFailureCounts[code ?? 'none'] ?? 0) + 1;
const statuses = receipt.cohort.records.map(record => classifyPubChemMetadata({
  charge: record.properties?.values?.Charge,
  openShell: record.properties?.values?.OpenShell,
  stereoisomer: record.properties?.values?.Stereoisomer,
  fragment: record.properties?.values?.Fragment
}));
const statusCounts = (field, values) => Object.fromEntries(values.map(status => [status,
  statuses.filter(row => row[field] === status).length]));
const report = {
  schema: 'crystaldeveloper.pubchem-item-evidence-intake-report@1',
  scope: 'Private pinned receipt projected to aggregate metadata and exact record/method pins. No item identifiers or values are emitted.',
  referencePins: {
    retainedReceipt: { path: retainedMolecularSample.path, sha256: retainedMolecularSample.sha256,
      sourceCommit: retainedMolecularSample.sourceCommit, bytes: receiptBytes.length, records: receipt.cohort.records.length },
    trustRegistry: { path: 'packages/chains/src/molecular-compatibility.mjs', sha256: pin(resolve(root, 'packages/chains/src/molecular-compatibility.mjs')),
      storage: 'versioned-inline-first-party-registry', ...pubchemItemTrustRegistrySummary() },
    planner: { path: 'packages/chains/src/molecular-compatibility.mjs', sha256: pin(resolve(root, 'packages/chains/src/molecular-compatibility.mjs')) },
    sdk: { path: 'packages/sdk/src/molecular-compatibility.mjs', sha256: pin(resolve(root, 'packages/sdk/src/molecular-compatibility.mjs')) },
    agent: { path: 'packages/sdk/src/molecular-compatibility-agent.mjs', sha256: pin(resolve(root, 'packages/sdk/src/molecular-compatibility-agent.mjs')) },
    headless: { path: 'apps/headless/commands/molecular-compatibility.mjs', sha256: pin(resolve(root, 'apps/headless/commands/molecular-compatibility.mjs')) }
  },
  aggregate: {
    distinctRecords: receipt.cohort.records.length,
    dimensions: { '3d': receipt.cohort.records.filter(record => record.sdf?.dimension === 3).length,
      '2d': receipt.cohort.records.filter(record => record.sdf?.dimension === 2).length, unknown: 0 },
    methods: methodIds.length, uniqueRecordMethodPairs: directions.size,
    directions: { recordFirstPairs: directions.size, methodFirstPairs: methodFirst.rows.reduce((count, row) => count + row.records.length, 0), parity },
    productionPermittedPairs: 0,
    firstFailureCounts: Object.fromEntries(Object.entries(firstFailureCounts).sort(([a], [b]) => a.localeCompare(b))),
    independentMethodSupportReasons: Object.fromEntries(Object.entries(supportCounts).sort(([a], [b]) => a.localeCompare(b))),
    chemicalMetadata: {
      ion: statusCounts('ion', ['neutral', 'ion', 'unknown']),
      openShell: statusCounts('openShell', ['present', 'absent', 'unknown']),
      stereoisomer: statusCounts('stereoisomer', ['present', 'absent', 'unknown']),
      fragment: statusCounts('fragment', ['present', 'absent', 'unknown'])
    }
  },
  controls: { productionRegistryPermittedEntries: 0, metadataOnlySyntheticControl: 'tested-separately', scientificAdmission: false,
    execution: 'not-run', providerAction: 'none' },
  limitations: [
    'All eight retained rows lack item-specific reviewed permission entries; the old receipt is unchanged.',
    'The private receipt retains field-presence bits but not property values; ion, open-shell, stereoisomer and fragment remain unknown.',
    'The 2D record and absent retained SDF/SMILES bodies produce independent unsupported-method reasons.',
    'Synthetic metadata controls are not production records, rights evidence, method admission or scientific qualification.'
  ]
};
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
