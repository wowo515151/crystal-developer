import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPubChemMetadata, pubchemItemTrustRegistrySummary, pubchemMethodSupportReasons } from '../packages/chains/src/molecular-compatibility.mjs';
import { dispatchMolecularCompatibilityAgent } from '../packages/sdk/src/molecular-compatibility-agent.mjs';
import { planMolecularCompatibility, retainedMolecularSample } from '../packages/sdk/src/molecular-compatibility.mjs';

function retainedReceiptText() {
  let directory = dirname(fileURLToPath(import.meta.url));
  while (true) {
    const path = resolve(directory, '.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json');
    if (existsSync(path)) return readFileSync(path, 'utf8');
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error('Pinned local PubChem receipt is unavailable.');
}
const receiptText = retainedReceiptText();
const recordRequests = [{ requestId: 'r1', recordCid: '9250' }, { requestId: 'r2', recordCid: '9250' },
  { requestId: 'r3', recordCid: '145068' }, { requestId: 'r4', recordCid: 'does-not-exist' }];
const methodRequests = [{ requestId: 'm1', methodId: 'pair-distance-histogram@1' },
  { requestId: 'm2', methodId: 'openchemlib-mmff94' }];

test('both navigation directions use the retained receipt and the same fail-closed pair contract', async () => {
  const records = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests: recordRequests });
  const methods = await planMolecularCompatibility(receiptText, { direction: 'method-first', requests: methodRequests });
  assert.equal(records.evidence.receiptSHA256, retainedMolecularSample.sha256);
  assert.equal(records.evidence.distinctSourceRecords, 8);
  assert.equal(records.evidence.rawSdfBodiesRetained, 0);
  assert.equal(records.evidence.itemSpecificRightsPermitted, 0);
  assert.equal(records.evidence.itemTrustRegistry.entryCount, 0);
  assert.equal(records.itemEvidence.productionPermittedPairs, 0);
  assert.equal(records.itemEvidence.requestedPairs, 6);
  assert.equal(records.itemEvidence.retainedRecordMethodPairs, 4);
  assert.equal(records.itemEvidence.metadata.ion.unknown, 2);
  assert.equal(records.itemEvidence.metadata.openShell.unknown, 2);
  assert.equal(records.itemEvidence.metadata.stereoisomer.unknown, 2);
  assert.equal(records.itemEvidence.metadata.fragment.unknown, 2);
  assert.equal(records.itemEvidence.firstFailureCounts.SOURCE_RIGHTS_UNASSESSED, 4);
  assert.equal(records.itemEvidence.firstFailureCounts.SOURCE_RECORD_UNAVAILABLE, 2);
  assert.equal(records.rows[0].firstFailure, 'SOURCE_RIGHTS_UNASSESSED');
  assert.equal(records.rows[1].disposition, 'duplicate');
  assert.equal(records.rows[1].duplicateOf, 'r1');
  assert.equal(records.rows[2].firstFailure, 'SOURCE_RIGHTS_UNASSESSED');
  assert.equal(records.rows[3].firstFailure, 'SOURCE_RECORD_UNAVAILABLE');
  const selectorKeyRequestId = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests: [
    { requestId: 'record-first:9250', recordCid: '9250' }
  ] });
  assert.equal(selectorKeyRequestId.rows[0].disposition, 'ineligible');
  assert.equal(records.accounting.requested, 4);
  assert.equal(records.accounting.uniqueSourceRecordCount, 2);
  assert.equal(methods.accounting.requested, 2);
  assert.equal(methods.accounting.uniqueSourceRecordCount, 8);
  assert.equal(methods.accounting.retrieved, 0);
  assert.equal(methods.accounting.methodEligible, 0);
  assert.equal(methods.itemEvidence.retainedRecordMethodPairs, 16);
  assert.equal(methods.itemEvidence.productionPermittedPairs, 0);
  assert.equal(methods.itemEvidence.firstFailureCounts.SOURCE_RIGHTS_UNASSESSED, 16);
  assert.equal(methods.itemEvidence.independentSupportReasons.REQUIRED_DIMENSION_UNAVAILABLE, 2);
  assert.equal(methods.itemEvidence.independentSupportReasons.RETAINED_SDF_BODY_ABSENT, 8);
  assert.equal(methods.itemEvidence.independentSupportReasons.RETAINED_ISOMERIC_SMILES_ABSENT, 8);
  assert.equal(methods.itemEvidence.metadata.ion.unknown, 8);
  assert.equal(methods.itemEvidence.metadata.openShell.unknown, 8);
  assert.equal(methods.itemEvidence.metadata.stereoisomer.unknown, 8);
  assert.equal(methods.itemEvidence.metadata.fragment.unknown, 8);
  assert.equal(methods.rows.every(row => row.disposition === 'ineligible' && !row.retrieved), true);
  assert.equal(methods.rows[0].records.length, 8);
  assert.equal(methods.rows[0].records.every(row => row.firstFailure === 'SOURCE_RIGHTS_UNASSESSED'), true);
  assert.equal(records.execution, 'not-run');
  assert.equal(methods.execution, 'not-run');
});

test('versioned item registry admits no unreviewed record; metadata positive control stays non-production', () => {
  assert.equal(pubchemItemTrustRegistrySummary().entryCount, 0);
  const control = classifyPubChemMetadata({ charge: 0, openShell: false, stereoisomer: false, fragment: false, unsupported: false });
  assert.deepEqual(control, { ion: 'neutral', openShell: 'absent', stereoisomer: 'absent', fragment: 'absent',
    unsupported: 'absent', metadataControl: 'positive-metadata-control', scope: 'metadata-only-control', productionAdmission: false });
  for (const [field, value, expected] of [
    ['charge', 1, 'ion'], ['openShell', true, 'present'], ['stereoisomer', true, 'present'],
    ['fragment', true, 'present'], ['unsupported', true, 'present']
  ]) {
    const metadata = { charge: 0, openShell: false, stereochemistry: false, fragment: false, unsupported: false, [field]: value };
    const classified = classifyPubChemMetadata(metadata);
    assert.equal(classified[field === 'charge' ? 'ion' : field], expected);
    assert.equal(classified.productionAdmission, false);
  }
  assert.equal(classifyPubChemMetadata({}).ion, 'unknown');
  assert.deepEqual(pubchemMethodSupportReasons(null, { requiresDimension: 3, requiredInput: 'retained-sdf-body' }),
    ['SOURCE_RECORD_UNAVAILABLE']);
});

test('receipt tampering and caller field injection fail at the SDK boundary', async () => {
  await assert.rejects(() => planMolecularCompatibility(receiptText.replace('PubChem aggregates', 'Unreviewed terms'),
    { direction: 'record-first', requests: recordRequests }), { code: 'RECEIPT_DIGEST' });
  const injected = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests: [
    { requestId: 'x', recordCid: '9250', rights: { status: 'permitted' } }
  ] });
  assert.equal(injected.rows[0].permitted, false);
  assert.equal(injected.rows[0].firstFailure, 'SOURCE_RIGHTS_UNASSESSED');
});

test('ordered request identity and selector are bound before receipt digest await', async () => {
  const request = { requestId: 'before', recordCid: '9250' };
  const requests = [request];
  const pending = planMolecularCompatibility(receiptText, { direction: 'record-first', requests });
  request.requestId = 'after'; request.recordCid = 'does-not-exist';
  requests.push({ requestId: 'late', recordCid: '145068' });
  const result = await pending;
  assert.deepEqual(result.rows.map(row => [row.requestId, row.selector]), [['before', '9250']]);
});

test('request array holes and accessors are rejected without invoking accessors', async () => {
  const hole = new Array(1);
  await assert.rejects(() => planMolecularCompatibility(receiptText, { direction: 'record-first', requests: hole }), { code: 'REQUESTS' });
  let invoked = false;
  const request = { requestId: 'safe' };
  Object.defineProperty(request, 'recordCid', { get() { invoked = true; return '9250'; } });
  await assert.rejects(() => planMolecularCompatibility(receiptText, { direction: 'record-first', requests: [request] }), { code: 'SELECTOR' });
  assert.equal(invoked, false);
});

test('pre-cancelled SDK requests retain ordered cancellation accounting', async () => {
  const controller = new AbortController(); controller.abort();
  const value = await planMolecularCompatibility(receiptText, { direction: 'record-first', requests: recordRequests, signal: controller.signal });
  assert.deepEqual(value.rows.map(row => row.disposition), ['cancelled', 'duplicate', 'cancelled', 'cancelled']);
  assert.equal(value.accounting.dispositions.cancelled, 3);
  assert.equal(value.accounting.dispositions.duplicate, 1);
});

test('serialized SDK agent and headless command return the same qualified result', async () => {
  const argument = { receiptText, direction: 'record-first', requests: recordRequests };
  const command = JSON.stringify({ protocolVersion: 1, requestId: 'cohort-1', method: 'molecular.compatibility.inspect', arguments: [argument] });
  const sdk = JSON.parse(await dispatchMolecularCompatibilityAgent(command));
  assert.equal(sdk.ok, true);
  const headless = spawnSync(process.execPath, ['apps/headless/commands/molecular-compatibility.mjs', 'inspect'], {
    cwd: new URL('..', import.meta.url), input: command, encoding: 'utf8', timeout: 5000
  });
  assert.equal(headless.status, 0, headless.stderr);
  assert.deepEqual(JSON.parse(headless.stdout), sdk);
});

test('serialized method-first agent and headless preserve registry and independent exclusions', async () => {
  const argument = { receiptText, direction: 'method-first', requests: methodRequests };
  const command = JSON.stringify({ protocolVersion: 1, requestId: 'method-cohort-1',
    method: 'molecular.compatibility.inspect', arguments: [argument] });
  const sdk = JSON.parse(await dispatchMolecularCompatibilityAgent(command));
  assert.equal(sdk.ok, true);
  assert.equal(sdk.value.itemEvidence.retainedRecordMethodPairs, 16);
  assert.equal(sdk.value.itemEvidence.productionPermittedPairs, 0);
  const headless = spawnSync(process.execPath, ['apps/headless/commands/molecular-compatibility.mjs', 'inspect'], {
    cwd: new URL('..', import.meta.url), input: command, encoding: 'utf8', timeout: 5000
  });
  assert.equal(headless.status, 0, headless.stderr);
  assert.deepEqual(JSON.parse(headless.stdout), sdk);
});

test('serialized caller cannot provide cancellation authority', async () => {
  const argument = { receiptText, direction: 'record-first', requests: recordRequests, signal: { aborted: true } };
  const command = JSON.stringify({ protocolVersion: 1, requestId: 'cohort-signal', method: 'molecular.compatibility.inspect', arguments: [argument] });
  const sdk = JSON.parse(await dispatchMolecularCompatibilityAgent(command));
  assert.equal(sdk.ok, false);
  assert.equal(sdk.error.code, 'VALIDATION_FAILED');
  const headless = spawnSync(process.execPath, ['apps/headless/commands/molecular-compatibility.mjs', 'inspect'], {
    cwd: new URL('..', import.meta.url), input: command, encoding: 'utf8', timeout: 5000
  });
  assert.equal(headless.status, 0, headless.stderr);
  const result = JSON.parse(headless.stdout);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'VALIDATION_FAILED');
});
