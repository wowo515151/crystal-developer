import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMolecularSelectionGroups } from '../packages/chains/src/molecular-cohort-accounting.mjs';
import { retainedMolecularSample, planMolecularCompatibility } from '../packages/sdk/src/molecular-compatibility.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cohortRelative = 'tests/fixtures/molecular-selection-cohorts.json';
const cohortPath = resolve(root, cohortRelative);
const plannerPath = resolve(root, 'packages/chains/src/molecular-compatibility.mjs');
const sdkPath = resolve(root, 'packages/sdk/src/molecular-compatibility.mjs');
const accountingPath = resolve(root, 'packages/chains/src/molecular-cohort-accounting.mjs');
const headlessRelative = 'apps/headless/commands/molecular-compatibility.mjs';
const headlessPath = resolve(root, headlessRelative);
const reporterPath = fileURLToPath(import.meta.url);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const filePin = path => sha256(readFileSync(path));
const fail = code => { throw Object.assign(new Error(code), { code }); };
let retainedPath;
for (let directory = root; ; directory = dirname(directory)) {
  const candidate = resolve(directory, retainedMolecularSample.path);
  if (existsSync(candidate) && filePin(candidate) === retainedMolecularSample.sha256) { retainedPath = candidate; break; }
  if (dirname(directory) === directory) break;
}
if (!retainedPath) fail('RETAINED_RECEIPT_PIN');

const cohortBytes = readFileSync(cohortPath);
const cohort = JSON.parse(cohortBytes.toString('utf8'));
if (cohort.schema !== 'crystaldeveloper.molecular-selection-cohorts@1' ||
    cohort.selectionPolicy?.queryTextIsNotIdentity !== true ||
    cohort.selectionPolicy?.assignCIDOnlyFromVerifiedProviderCandidate !== true ||
    !Array.isArray(cohort.retainedCIDBaseline?.groups) || !Array.isArray(cohort.queryGroups)) fail('COHORT_INVENTORY');
validateMolecularSelectionGroups(cohort.retainedCIDBaseline.groups);
if (JSON.stringify(cohort.retainedCIDBaseline.groups.map(group => group.id)) !== JSON.stringify(['discovery', 'holdout']) ||
    JSON.stringify(cohort.queryGroups.map(group => group.id)) !== JSON.stringify(['discovery', 'holdout'])) fail('COHORT_ORDER');
if (!cohort.queryGroups.every(group => group.queries?.length === 16 && group.queries.every(query =>
  typeof query.text === 'string' && query.text.length > 0 && typeof query.challengeTag === 'string' && query.challengeTag.length > 0)))
  fail('QUERY_INVENTORY');

const receiptText = readFileSync(retainedPath, 'utf8');
if (filePin(retainedPath) !== retainedMolecularSample.sha256) fail('RETAINED_RECEIPT_PIN');

function firstFailures(rows) {
  const counts = Object.create(null);
  for (const row of rows) {
    const code = row.firstFailure ?? 'none';
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

function counts(value) {
  const accounting = value.accounting;
  return {
    requested: accounting.requested,
    retrieved: accounting.retrieved,
    dimensions: accounting.dimensions,
    identityMatched: accounting.identityMatched,
    identityConflicts: accounting.identityConflicts,
    eligible: accounting.eligible,
    attempted: accounting.attempted,
    completed: accounting.completed,
    dispositions: accounting.dispositions,
    firstFailures: firstFailures(value.rows)
  };
}

const groups = [];
let distinctSummaryRows;
for (const group of cohort.retainedCIDBaseline.groups) {
  const requests = group.records.map((record, index) => ({ requestId: `cohort-${group.id}-${index + 1}`, recordCid: record.cid }));
  const sdkValue = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests });
  const command = JSON.stringify({ protocolVersion: 1, requestId: `cohort-${group.id}`,
    method: 'molecular.compatibility.inspect', arguments: [{ receiptText, direction: 'record-first', requests }] });
  const child = spawnSync(process.execPath, [headlessPath, 'inspect'], {
    cwd: root, input: command, encoding: 'utf8', timeout: 5000, windowsHide: true,
    env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' }
  });
  if (child.error || child.status !== 0) fail('HEADLESS_INTERFACE');
  let response;
  try { response = JSON.parse(child.stdout); } catch { fail('HEADLESS_RESPONSE'); }
  if (response.ok !== true || JSON.stringify(sdkValue) !== JSON.stringify(response.value)) fail('INTERFACE_PARITY');
  if (distinctSummaryRows !== undefined && distinctSummaryRows !== sdkValue.evidence.distinctSourceRecords) fail('SUMMARY_ROW_COUNT');
  distinctSummaryRows = sdkValue.evidence.distinctSourceRecords;
  const summary = counts(sdkValue);
  groups.push({ cohortClass: group.id, role: group.role, requestCount: requests.length, counts: summary,
    interfaces: ['sdk.planMolecularCompatibility', 'headless.molecular-compatibility.inspect'], sdkHeadlessParity: true });
}

const report = {
  schema: 'crystaldeveloper.molecular-cohort-compatibility-report@1',
  scope: 'Count-only read-only compatibility projection for existing ordered CID inventories against the exact locally pinned retained summary.',
  referencePins: {
    cohortInventory: { path: cohortRelative, sha256: filePin(cohortPath) },
    retainedSummary: { path: retainedMolecularSample.path, sha256: retainedMolecularSample.sha256,
      sourceCommit: retainedMolecularSample.sourceCommit, distinctSummaryRows },
    planner: { path: 'packages/chains/src/molecular-compatibility.mjs', sha256: filePin(plannerPath) },
    selectionValidator: { path: 'packages/chains/src/molecular-cohort-accounting.mjs', sha256: filePin(accountingPath) },
    sdk: { path: 'packages/sdk/src/molecular-compatibility.mjs', sha256: filePin(sdkPath) },
    headless: { path: headlessRelative, sha256: filePin(headlessPath) },
    reporter: { path: 'scripts/report-molecular-compatibility-cohorts.mjs', sha256: filePin(reporterPath) }
  },
  orderedCohorts: groups,
  queryCohorts: cohort.queryGroups.map(group => ({ cohortClass: group.id, status: 'predeclared-unverified-search-queries',
    queryCount: group.queries.length, compatibilityRequests: 0, reason: 'QUERY_TEXT_IS_NOT_IDENTITY' })),
  limitations: [
    'No CID, record label, query text, source value, or per-record row is included in this report.',
    `${groups.reduce((total, group) => total + group.counts.dispositions.unavailable, 0)} of ${groups.reduce((total, group) => total + group.requestCount, 0)} existing retained-CID requests are unavailable in the pinned summary; this is local summary coverage, not a claim that a provider has no matching record.`,
    'The two textual query cohorts remain unsearched and are not mapped to CID requests.',
    'The holdout CID group is an accounting control only, not an independent scientific holdout.',
    'The retained summary has aggregate rights evidence only. No item-specific reuse permission, method eligibility, attempt, or completion is established.'
  ]
};
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
