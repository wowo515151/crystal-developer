import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { buildMgoCostWorksheet, buildMgoLiteratureRouteReference, initializeMgoCostWorksheetForm, mgoCostCategories, prepareMgoCostWorksheetAppend, sealMgoLiteratureRouteReference, summarizeMgoCostWorksheet, validateMgoCostWorksheet, validateMgoCostWorksheetHistory, verifyMgoLiteratureRouteReference } from '../packages/data/src/mgo-process-reference.ts';

const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const blankAssumptions = Object.fromEntries(mgoCostCategories.map(category => [category, null]));
const emptyInput = { currency: null, priceDate: null, location: null, batchCostAssumptions: blankAssumptions };

test('route reference is source-bound and does not join computed structure to a paper specimen', async () => {
  const route = await sealMgoLiteratureRouteReference(hashText);
  assert.equal(await verifyMgoLiteratureRouteReference(route, hashText), true);
  assert.equal(route.identity.phaseLabel, 'periclase');
  assert.match(route.identity.phaseEvidence, /source-series evidence/);
  assert.equal(route.identity.task0Join, 'not-admitted');
  assert.equal(route.identity.sourceSpecimenJoin, 'unknown');
  assert.equal(route.route.intermediateOutput.reportedYield, '63.3% based on MgO');
  assert.match(route.route.intermediateOutput.interpretation, /not recovered MgO yield/);
  assert.equal(route.route.nominalChemistry.status, 'not a measured conversion, recovered mass, or isolated yield');
  assert.equal(route.route.oxideOutput.recoveredMass, null);
  assert.equal(route.quality.impurityEvidence.reportedTraceElementsPpm.Si, '410');
  assert.equal(route.quality.completeChemicalAssay, 'unknown');
  const calcination = route.route.reportedOperations.find(operation => operation.operation === 'calcination');
  assert.equal(calcination.airFlow.status, 'unknown-conflicting-source-values');
  const changed = structuredClone(route);
  changed.identity.phaseEvidence = 'same specimen as JVASP-116';
  assert.equal(await verifyMgoLiteratureRouteReference(changed, hashText), false);
});

test('missing process and cost inputs abstain and remain non-rankable', () => {
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, '');
  assert.equal(validateMgoCostWorksheet(worksheet), true);
  assert.equal(worksheet.result.status, 'not-evaluated');
  assert.equal(worksheet.result.completeness, 'unknown');
  assert.equal(worksheet.result.financiallyRankable, false);
  assert.equal(worksheet.result.costTotal, null);
  assert.equal(worksheet.result.costPerAcceptedKg, null);
  assert.ok(worksheet.result.missing.includes('actual-recovered-MgO-mass'));
  assert.ok(worksheet.result.missing.includes('resolved-calcination-air-flow'));
  assert.throws(() => buildMgoCostWorksheet({ ...emptyInput, batchCostAssumptions: { ...blankAssumptions, energy: '-1' } }, 1, ''), /decimal strings/);
  for (const invalid of [1, true]) assert.throws(() => buildMgoCostWorksheet({ ...emptyInput, batchCostAssumptions: { ...blankAssumptions, energy: invalid } }, 1, ''), error => error.code === 'VALIDATION_FAILED');
  for (const zero of ['0', '0.0', '0.00']) {
    assert.throws(() => buildMgoCostWorksheet({ ...emptyInput, batchCostAssumptions: { ...blankAssumptions, energy: zero } }, 1, ''), /zero cost assumptions require a rationale/);
    assert.equal(validateMgoCostWorksheet(buildMgoCostWorksheet({ ...emptyInput, batchCostAssumptions: { ...blankAssumptions, energy: zero } }, 1, 'Explicit user assumption: no charge for this category.')), true);
  }
  const changed = structuredClone(worksheet);
  changed.result.financiallyRankable = true;
  assert.equal(validateMgoCostWorksheet(changed), false);
});

test('authoredRecords append and project readback retain the source reference and user-input worksheet', async () => {
  const hash = async value => hashText(value);
  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash, timestamp: () => '2026-12-13T14:00:00.000Z', contracts: {
    validateSourceSnapshot: () => true, validateInputSnapshot: () => true,
  } });
  const sourceText = 'export default async function main() {}';
  const inputText = '{}';
  const initial = { source: { documentId: 'document:reference', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hash('input-schema'), inputs: {}, hash: await hash(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, 'project:mgo-reference-test', 'MgO reference test', initial);
  const route = await sealMgoLiteratureRouteReference(hashText);
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, '');
  const appended = await project.appendAuthoredRecords(1, [route, worksheet]);
  assert.equal(appended.state.project.revision, 2);
  assert.equal(appended.accepted, 'unsaved-memory');
  const reopened = await store.open('project:mgo-reference-test');
  const records = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.equal(records.length, 2);
  assert.equal(await verifyMgoLiteratureRouteReference(records[0], hashText), true);
  assert.equal(validateMgoCostWorksheet(records[1]), true);
});

test('production worksheet-history validator rejects conflicts, gaps, and out-of-order rows without presenting or rewriting them', () => {
  const route = buildMgoLiteratureRouteReference();
  const one = buildMgoCostWorksheet(emptyInput, 1, 'first saved user input');
  const conflictingOne = buildMgoCostWorksheet({ ...emptyInput, batchCostAssumptions: { ...blankAssumptions, energy: '1.25' } }, 1, 'conflicting input');
  const originals = JSON.stringify([one, conflictingOne]);
  assert.equal(validateMgoCostWorksheet(one), true);
  assert.equal(validateMgoCostWorksheet(conflictingOne), true);
  const conflict = validateMgoCostWorksheetHistory([route, one, conflictingOne]);
  assert.equal(conflict.valid, false);
  assert.deepEqual(conflict.worksheets, []);
  assert.equal(conflict.recordCount, 2);
  assert.ok(conflict.issues.some(issue => /duplicat/.test(issue)));
  assert.equal(JSON.stringify([one, conflictingOne]), originals); // Source records remain caller-owned and unmodified.

  const two = buildMgoCostWorksheet(emptyInput, 2, 'second saved user input');
  assert.equal(validateMgoCostWorksheetHistory([route, one, two]).valid, true);
  assert.deepEqual(validateMgoCostWorksheetHistory([one, buildMgoCostWorksheet(emptyInput, 3, 'gap')]).worksheets, []);
  assert.deepEqual(validateMgoCostWorksheetHistory([two, one]).worksheets, []);
  const wrongRoute = { ...one, id: `${one.routeReferenceId}:cost:v1`, routeReferenceId: 'another-route' };
  assert.deepEqual(validateMgoCostWorksheetHistory([wrongRoute]).worksheets, []);
  assert.match(validateMgoCostWorksheetHistory(Array.from({ length: 101 }, () => one)).issues.join(' '), /100-version limit/);

  const firstAppend = prepareMgoCostWorksheetAppend(validateMgoCostWorksheetHistory([]), emptyInput, 'first');
  assert.equal(firstAppend.created, true);
  assert.equal(firstAppend.worksheet.version, 1);
  const firstHistory = validateMgoCostWorksheetHistory([firstAppend.worksheet]);
  const repeat = prepareMgoCostWorksheetAppend(firstHistory, emptyInput, 'first');
  assert.equal(repeat.created, false);
  assert.equal(repeat.worksheet.id, firstAppend.worksheet.id);
  const secondAppend = prepareMgoCostWorksheetAppend(firstHistory, emptyInput, 'changed rationale');
  assert.equal(secondAppend.created, true);
  assert.equal(secondAppend.worksheet.version, 2);
});

test('saved worksheet form initializer restores validated user inputs and blanks invalid values', () => {
  const input = { currency: 'CAD', priceDate: '2026-12-12', location: 'Edmonton, AB', batchCostAssumptions: { ...blankAssumptions, energy: '12.50' } };
  const worksheet = buildMgoCostWorksheet(input, 1, 'dated internal estimate');
  assert.deepEqual(initializeMgoCostWorksheetForm(worksheet), { currency: 'CAD', priceDate: '2026-12-12', location: 'Edmonton, AB',
    rationale: 'dated internal estimate', batchCostAssumptions: { ...Object.fromEntries(mgoCostCategories.map(category => [category, ''])), energy: '12.50' } });
  assert.equal(initializeMgoCostWorksheetForm({ ...worksheet, routeReferenceId: 'wrong' }).currency, '');
  assert.equal(initializeMgoCostWorksheetForm(undefined).currency, '');
});

test('derived subtotal uses exact decimal addition and leaves canonical worksheet bytes and history unchanged', () => {
  const input = { currency: 'CAD', priceDate: '2026-12-13', location: 'Edmonton, AB', batchCostAssumptions: {
    ...blankAssumptions, 'input-materials': '999', 'reagents-consumables': '1', energy: '0.1', equipment: '0.2',
  } };
  const worksheet = buildMgoCostWorksheet(input, 1, 'synthetic user assumptions for arithmetic check');
  const worksheetBytes = JSON.stringify(worksheet), historyBytes = JSON.stringify(validateMgoCostWorksheetHistory([worksheet]));
  const summary = summarizeMgoCostWorksheet(worksheet);
  assert.equal(summary.status, 'partial-subtotal');
  assert.equal(summary.label, 'sum-of-entered-assumptions');
  assert.equal(summary.subtotal, '1000.3');
  assert.equal(summary.currency, 'CAD');
  assert.deepEqual(summary.coveredCategories, ['input-materials', 'reagents-consumables', 'energy', 'equipment']);
  assert.deepEqual(summary.missingCategories, ['labor', 'utilities-waste', 'quality-control']);
  assert.equal(summary.fullCost, false);
  assert.equal(worksheet.result.costTotal, null);
  assert.equal(worksheet.result.costPerAcceptedKg, null);
  assert.equal(worksheet.result.financiallyRankable, false);
  assert.equal(JSON.stringify(worksheet), worksheetBytes);
  assert.equal(validateMgoCostWorksheet(worksheet), true);
  assert.equal(JSON.stringify(validateMgoCostWorksheetHistory([worksheet])), historyBytes);
  assert.equal(JSON.stringify(buildMgoCostWorksheet(input, 1, 'synthetic user assumptions for arithmetic check')), worksheetBytes);

  const decimalPair = buildMgoCostWorksheet({ ...input, batchCostAssumptions: { ...blankAssumptions, energy: '0.1', labor: '0.2' } }, 1, 'decimal addition check');
  assert.equal(summarizeMgoCostWorksheet(decimalPair).subtotal, '0.3');
  const large = buildMgoCostWorksheet({ ...input, batchCostAssumptions: { ...blankAssumptions, 'input-materials': '9'.repeat(80), energy: '1' } }, 1, 'bounded large decimal check');
  assert.equal(summarizeMgoCostWorksheet(large).subtotal, `1${'0'.repeat(80)}`);
});

test('derived subtotal preserves unknowns, requires currency, and rejects invalid worksheet sources', () => {
  const none = buildMgoCostWorksheet({ currency: 'CAD', priceDate: null, location: null, batchCostAssumptions: blankAssumptions }, 1, '');
  const noEntries = summarizeMgoCostWorksheet(none);
  assert.equal(noEntries.status, 'no-entered-assumptions');
  assert.equal(noEntries.subtotal, null);
  assert.deepEqual(noEntries.coveredCategories, []);
  assert.deepEqual(noEntries.missingCategories, [...mgoCostCategories]);
  assert.deepEqual(noEntries.missingContext, ['price-date', 'location']);
  assert.ok(noEntries.missingProcessBasis.includes('actual-recovered-MgO-mass'));

  const partialInput = { currency: 'USD', priceDate: null, location: 'Calgary, AB', batchCostAssumptions: {
    ...blankAssumptions, 'input-materials': '0', energy: '2.50',
  } };
  const partial = buildMgoCostWorksheet(partialInput, 1, 'zero is an explicit user assumption, not missing');
  const partialSummary = summarizeMgoCostWorksheet(partial);
  assert.equal(partialSummary.subtotal, '2.5');
  assert.deepEqual(partialSummary.coveredCategories, ['input-materials', 'energy']);
  assert.deepEqual(partialSummary.missingContext, ['price-date']);

  const unknownCurrency = buildMgoCostWorksheet({ ...partialInput, currency: null }, 1, 'Explicit zero cost assumption remains explicit while currency is unknown.');
  const currencySummary = summarizeMgoCostWorksheet(unknownCurrency);
  assert.equal(currencySummary.status, 'currency-unknown');
  assert.equal(currencySummary.subtotal, null);
  assert.deepEqual(currencySummary.coveredCategories, ['input-materials', 'energy']);

  const allZero = buildMgoCostWorksheet({ currency: 'CAD', priceDate: '2026-12-13', location: 'Edmonton, AB',
    batchCostAssumptions: Object.fromEntries(mgoCostCategories.map(category => [category, '0'])) }, 1, 'Explicit synthetic zero assumptions for every category.');
  const zeroSummary = summarizeMgoCostWorksheet(allZero);
  assert.equal(zeroSummary.subtotal, '0');
  assert.deepEqual(zeroSummary.missingCategories, []);
  assert.ok(zeroSummary.missingProcessBasis.includes('actual-recovered-MgO-mass'));
  assert.equal(allZero.result.costTotal, null);
  assert.equal(allZero.result.financiallyRankable, false);

  const invalid = structuredClone(partial);
  invalid.batchCostAssumptions[0].value = 1;
  const invalidSummary = summarizeMgoCostWorksheet(invalid);
  assert.equal(invalidSummary.validSource, false);
  assert.equal(invalidSummary.status, 'invalid-source');
  assert.equal(invalidSummary.subtotal, null);
});

test('candidate UI and session use the existing saved-project route without evaluating a paper cost', async () => {
  const base = new URL('../', import.meta.url);
  const [workbench, session, panel] = await Promise.all([
    readFile(new URL('apps/headless/src/r1-workbench.ts', base), 'utf8'),
    readFile(new URL('apps/headless/src/workbench-session.ts', base), 'utf8'),
    readFile(new URL('apps/web/src/shared-material-study.tsx', base), 'utf8'),
  ]);
  assert.match(workbench, /saveMgoLiteratureRouteReference/);
  assert.match(workbench, /appendAuthoredRecords\(expectedProjectRevision, additions\)/);
  assert.match(workbench, /refreshMgoProcessReadback/);
  assert.equal((workbench.match(/validateMgoCostWorksheetHistory\(authored\)/g) ?? []).length, 2);
  assert.match(workbench, /prepareMgoCostWorksheetAppend\(worksheetHistory, input, rationale\)/);
  assert.match(session, /saveMgoLiteratureRouteReference/);
  assert.match(session, /mgoProcessCostWorksheets/);
  assert.match(panel, /session\.saveMgoLiteratureRouteReference/);
  assert.match(panel, /No process or cost evaluation was run/);
  assert.match(panel, /initializeMgoCostWorksheetForm\(latest\)/);
  assert.match(panel, /hydratedMgoProjects/);
  assert.match(panel, /editedMgoProjects/);
  assert.match(panel, /summarizeMgoCostWorksheet\(worksheet\)/);
  assert.match(panel, /Sum of entered assumptions · partial subtotal/);
  assert.match(panel, /No monetary subtotal shown: enter an explicit currency/);
  assert.doesNotMatch(workbench + session + panel, /EconomicsEngine\.evaluate|financialRankable\s*[:=]\s*true/);
});
