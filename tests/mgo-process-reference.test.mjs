import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { mgoEiaPriceReferenceSaveContextNotice, saveMgoEiaIndustrialPriceReference } from '../apps/headless/src/mgo-eia-reference-save.ts';
import { mgoSupplierPriceReferenceSaveContextNotice, saveMgoSupplierCataloguePriceReference } from '../apps/headless/src/mgo-supplier-price-reference-save.ts';
import { assertMgoPhaseFormCallerContext, assertMgoRouteCallerContext, buildMgoCostWorksheet, buildMgoLiteratureRouteReference, buildMgoRouteCostScenarioComparison, buildMgoPhaseFormObservation, createBlankMgoCostScenarioCases, initializeMgoCostWorksheetForm, mgoCostCategories, mgoDolomiteRouteReferenceId, mgoEiaIndustrialPriceReferenceId, mgoSupplierCataloguePriceReferenceId, mgoSupplierCataloguePriceReferenceKind, mgoRouteReferenceId, planMgoEiaIndustrialPriceReferenceAppend, planMgoSupplierCataloguePriceReferenceAppend, planMgoPhaseFormObservationAppend, planVerifiedMgoRouteCostScenarioComparisonAppend, prepareMgoCostWorksheetAppend, prepareMgoRouteCostScenarioComparisonAppend, resolveMgoEiaIndustrialPriceReferences, resolveMgoSupplierCataloguePriceReferences, resolveMgoLiteratureRouteReferences, resolveMgoPhaseFormObservations, resolveMgoRouteCostScenarioComparisons, sealMgoEiaIndustrialPriceReference, sealMgoSupplierCataloguePriceReference, sealMgoLiteratureRouteReference, sealMgoRouteCostScenarioComparison, summarizeMgoCostScenarios, summarizeMgoRouteCostScenarioComparison, summarizeMgoCostWorksheet, validateMgoCostWorksheet, validateMgoCostWorksheetHistory, validateMgoRouteCostScenarioComparison, validateMgoRouteCostScenarioComparisonHistory, verifyMgoEiaIndustrialPriceReference, verifyMgoSupplierCataloguePriceReference, verifyMgoLiteratureRouteReference, verifyMgoPhaseFormObservation, verifyMgoRouteCostScenarioComparison } from '../packages/data/src/mgo-process-reference.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { mgoEiaMassachusettsPriceReferenceId } from '../packages/data/src/mgo-process-reference.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { buildStudyProcessReferenceLink } from '../packages/data/src/study-process-reference-link.ts';

const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const blankAssumptions = Object.fromEntries(mgoCostCategories.map(category => [category, null]));
const emptyInput = { currency: null, priceDate: null, location: null, batchCostAssumptions: blankAssumptions };

// Test-only wiring fixture; this is not FinancialArithmetic, Decimal.js, or native R1 numerical proof.
const TestOnlyAccountingPort = Object.freeze({
  parts(value) { const [whole, fraction = ''] = value.split('.'); return { whole: BigInt(whole), fraction }; },
  scaled(value, scale) { const { whole, fraction } = this.parts(value); return whole * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0') || '0'); },
  render(value, scale) { const sign = value < 0n ? '-' : ''; const absolute = value < 0n ? -value : value; const factor = 10n ** BigInt(scale), whole = (absolute / factor).toString(), fraction = (absolute % factor).toString().padStart(scale, '0').replace(/0+$/, ''); return `${sign}${fraction ? `${whole}.${fraction}` : whole}`; },
  add(a, b) { const scale = Math.max((a.split('.')[1] ?? '').length, (b.split('.')[1] ?? '').length); return this.render(this.scaled(a, scale) + this.scaled(b, scale), scale); },
  sub(a, b) { const scale = Math.max((a.split('.')[1] ?? '').length, (b.split('.')[1] ?? '').length); return this.render(this.scaled(a, scale) - this.scaled(b, scale), scale); },
  mul(a, b) { const aScale = (a.split('.')[1] ?? '').length, bScale = (b.split('.')[1] ?? '').length; return this.render(this.scaled(a, aScale) * this.scaled(b, bScale), aScale + bScale); },
  compare(a, b) { const scale = Math.max((a.split('.')[1] ?? '').length, (b.split('.')[1] ?? '').length); const left = this.scaled(a, scale), right = this.scaled(b, scale); return left < right ? -1 : left > right ? 1 : 0; },
  div(a, b) { const scale = 6, aScale = (a.split('.')[1] ?? '').length, bScale = (b.split('.')[1] ?? '').length; const numerator = this.scaled(a, aScale), denominator = this.scaled(b, bScale); return this.render(numerator * 10n ** BigInt(scale + bScale) / (denominator * 10n ** BigInt(aScale)), scale); },
});
// Test-only schema-port wiring: production R1 supplies the generated Provenance validator.
const TestEconomicContracts = Object.freeze({ validateProvenance(value) {
  return Boolean(value && value.origin === 'user_input' && value.extraction === 'manually_transcribed' && value.review === 'reviewed_source'
    && value.phaseMatch === 'unresolved' && Array.isArray(value.sources) && value.sources.length === 1
    && value.sources[0]?.id === mgoEiaIndustrialPriceReferenceId && value.sources[0]?.snapshotHash === 'f2ed2a09d13bf9043c52605bedb8f97a3a9c95ef31bb4aa5525bd1649a33da6a'
    && value.methodId === 'eia:table-2-7-average-price' && Array.isArray(value.limitations));
} });
const basisAssumption = value => ({ status: 'user-assumption', value, rationale: 'Synthetic declared basis for wiring test.' });
const unknownBasis = () => ({ status: 'unknown', rationale: '' });
const costAssumption = value => ({ status: 'user-assumption', value, rationale: 'Synthetic amount for wiring test.' });
const costsFor = (values = ['1', '2', '3']) => Object.fromEntries(mgoCostCategories.map(category => [category,
  { low: costAssumption(values[0]), base: costAssumption(values[1]), high: costAssumption(values[2]) }]));
const completeScenarioBasis = () => ({
  routeScope: basisAssumption('Batch II fraction II documentary route'), batchInputMaterial: basisAssumption('commercial MgO'),
  batchInputQuantity: basisAssumption('180'), batchInputUnit: basisAssumption('g'), productForm: basisAssumption('powder'),
  productGrade: basisAssumption('user-defined grade A'), qualityBasis: basisAssumption('same assumed specification'),
  scaleBasis: basisAssumption('one declared study batch'), utilizationBasis: basisAssumption('one batch per period'),
  yieldBasis: basisAssumption('user-assumed accepted output only'), energyBasis: basisAssumption('same explicitly assumed energy basis'),
  annualOutput: { status: 'one-off', rationale: 'Synthetic fixture explicitly describes one-off cases.' },
});
const makeScenarioCase = (id, overrides = {}) => ({ id, label: id === 'case-a' ? 'Low-cost conditional case' : 'Base-cost conditional case',
  assumptionsNote: 'Synthetic user-authored assumptions for arithmetic wiring only.', basis: completeScenarioBasis(), assumedAcceptedOutputKg: unknownBasis(), costs: costsFor(), ...overrides });
const scenarioInput = (cases, root = {}) => ({ currency: 'CAD', priceDate: '2026-12-13', location: 'Edmonton, AB', batchCostAssumptions: blankAssumptions, scenarioCases: cases, ...root });
const routeComparisonInput = (routeA, routeB, scenarioOverrides = {}, capitalA = basisAssumption('same user-declared allocation basis'), capitalB = basisAssumption('same user-declared allocation basis')) => {
  const common = [makeScenarioCase('case-a', { assumedAcceptedOutputKg: basisAssumption('2') }), makeScenarioCase('case-b', { assumedAcceptedOutputKg: basisAssumption('4'), costs: costsFor(['2', '3', '4']) })];
  const scenarios = common.map((item, index) => ({ ...item, ...(scenarioOverrides[index] ?? {}) }));
  return { projectId: 'project:route-cost-test', currency: 'CAD', priceDate: '2026-12-13', location: 'Edmonton, AB', rationale: 'Synthetic conditional accounting fixture; not attributed to either paper.', cases: scenarios.map((scenario, index) => ({
    id: scenario.id, scenario, routeReference: index === 0 ? routeA : routeB, equipmentCapitalAllocationBasis: index === 0 ? capitalA : capitalB,
  })) };
};
const userEnergyUse = (reference, quantities = ['500', '1000', '1500'], overrides = {}) => ({
  sourceReference: { id: reference.id, bindingSHA256: reference.bindingSHA256 },
  currencyMapping: { status: 'user-assumption', targetCurrency: 'USD', sourceCentsPerCurrencyUnit: '100', rationale: 'Synthetic explicit unit mapping; test only.' },
  periodApplicability: { status: 'user-assumption', value: 'Hypothetical use of the annual average for this scenario date.', rationale: 'Synthetic period mapping; test only.' },
  locationApplicability: { status: 'user-assumption', value: 'Hypothetical use of the national value for this scenario location.', rationale: 'Synthetic location mapping; test only.' },
  assumedEnergyKwh: Object.fromEntries(['low', 'base', 'high'].map((variant, index) => [variant, { status: 'user-assumption', quantity: quantities[index], unit: 'kWh', rationale: 'Synthetic positive energy input; test only.' }])),
  ...overrides,
});
const unknownEnergyCosts = costs => ({ ...costs, energy: { low: { status: 'unknown', rationale: '' }, base: { status: 'unknown', rationale: '' }, high: { status: 'unknown', rationale: '' } } });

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

test('separate dolomite powder route retains its source ratio and attribution without altering the Batch II canonical record', async () => {
  const legacyBody = canonicalPackJson(buildMgoLiteratureRouteReference());
  assert.equal(Buffer.byteLength(legacyBody, 'utf8'), 5603);
  assert.equal(await hashText(legacyBody), '17f473ce6c811236e5bcf9e75d4213457d2eac6b2462add00cf0eb3a7f43e61b');
  assert.doesNotThrow(() => assertMgoRouteCallerContext('project:mgo-reference-test', 2, 'project:mgo-reference-test', 2));
  assert.throws(() => assertMgoRouteCallerContext('project:stale', 2, 'project:mgo-reference-test', 2), /stale or different project revision/i);
  assert.throws(() => assertMgoRouteCallerContext('project:mgo-reference-test', 1, 'project:mgo-reference-test', 2), /stale or different project revision/i);
  assert.throws(() => buildMgoLiteratureRouteReference('unregistered-route'), /Unknown MgO documentary route identity/);
  const batchII = await sealMgoLiteratureRouteReference(hashText);
  const alternative = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  assert.equal(alternative.id, mgoDolomiteRouteReferenceId);
  assert.equal(await verifyMgoLiteratureRouteReference(batchII, hashText), true);
  assert.equal(await verifyMgoLiteratureRouteReference(alternative, hashText), true);
  assert.equal(alternative.source.doi, '10.2298/JMMB220406005B');
  assert.equal(alternative.source.license, 'CC BY-SA 4.0');
  assert.match(alternative.source.attributionNotice, /identify changes; no endorsement/);
  assert.equal(alternative.route.oxideOutput.recoveryRate.value, '97.2');
  assert.equal(alternative.route.oxideOutput.recoveryRate.numerator, 'm2: MgO mass in synthesized powder');
  assert.equal(alternative.route.oxideOutput.recoveryRate.denominator, 'm1: MgO mass in dolomite ore');
  assert.equal(alternative.route.oxideOutput.absoluteRecoveredMass, null);
  assert.equal(alternative.route.oxideOutput.acceptedMass, null);
  assert.match(alternative.route.oxideOutput.crystalliteSize.method, /distinct from particle size/);
  assert.equal(alternative.identity.task0Join, 'not-admitted');
  assert.equal(alternative.identity.sourceSpecimenJoin, 'unknown');

  const both = await resolveMgoLiteratureRouteReferences([batchII, alternative], hashText);
  assert.deepEqual(both.routes.map(value => value.id), [mgoRouteReferenceId, mgoDolomiteRouteReferenceId]);
  assert.equal(both.issues.length, 0);
  const duplicate = await resolveMgoLiteratureRouteReferences([batchII, alternative, structuredClone(alternative)], hashText);
  assert.deepEqual(duplicate.routes.map(value => value.id), [mgoRouteReferenceId]);
  assert.equal(duplicate.issues.length, 1);
  assert.match(duplicate.issues[0].reason, /Duplicate immutable route/);

  const resealedWrongScope = structuredClone(alternative);
  resealedWrongScope.route.oxideOutput.recoveryRate.denominator = 'MgO mass in synthesized powder';
  const { bindingSHA256, ...body } = resealedWrongScope;
  resealedWrongScope.bindingSHA256 = await hashText(canonicalPackJson(body));
  assert.equal(await verifyMgoLiteratureRouteReference(resealedWrongScope, hashText), false, 'digest alone cannot authorize changed source facts');
  const mislabeled = structuredClone(alternative);
  mislabeled.id = mgoRouteReferenceId;
  const { bindingSHA256: oldDigest, ...mislabeledBody } = mislabeled;
  mislabeled.bindingSHA256 = await hashText(canonicalPackJson(mislabeledBody));
  assert.equal(await verifyMgoLiteratureRouteReference(mislabeled, hashText), false, 'alternative facts cannot be relabeled as Batch II');
  await assert.rejects(() => buildMgoPhaseFormObservation('project:mgo-reference-test', alternative, hashText), /Batch II fraction-II route reference is required/i);
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, 'test only');
  assert.equal(worksheet.routeReferenceId, mgoRouteReferenceId, 'the existing worksheet remains explicitly Batch II-bound');
  assert.equal(worksheet.result.financiallyRankable, false);
  assert.equal(worksheet.result.costPerAcceptedKg, null);
});

test('phase/form observation is fixed to bounded Batch II source facts and refuses tampered facts', async () => {
  const route = await sealMgoLiteratureRouteReference(hashText);
  const observation = await buildMgoPhaseFormObservation('project:mgo-reference-test', route, hashText);
  assert.equal(await verifyMgoPhaseFormObservation(observation, hashText), true);
  assert.equal(observation.route.id, route.id);
  assert.equal(observation.route.bindingSHA256, route.bindingSHA256);
  assert.equal(observation.observation.phase.label, 'periclase');
  assert.equal(observation.observation.phase.method, 'XRD');
  assert.match(observation.observation.phase.reportedScope, /673 K and above, including MgO-873/);
  assert.equal(observation.observation.size.crystalliteDimension, '9.9');
  assert.match(observation.observation.size.crystalliteMethod, /not particle size/);
  assert.equal(observation.observation.size.precursorHydroxideGrainRange, '0.16-0.40');
  assert.match(observation.observation.size.precursorSizeScope, /not final MgO particle size/);
  assert.equal(observation.observation.admission.computedStructureJoin, 'not-admitted');
  assert.ok(observation.observation.unknowns.includes('final MgO particle-size distribution'));
  observation.observation.form.description = 'caller-mutated value';
  const freshObservation = await buildMgoPhaseFormObservation('project:mgo-reference-test', route, hashText);
  assert.match(freshObservation.observation.form.description, /final accepted cut and grade unknown/);
  assert.equal(await verifyMgoPhaseFormObservation(freshObservation, hashText), true, 'caller mutation cannot alter the fixed source template');
  const tampered = structuredClone(freshObservation);
  tampered.observation.phase.reportedScope = 'same physical specimen as JVASP-116';
  const { bindingSHA256, ...body } = tampered;
  tampered.bindingSHA256 = await hashText(canonicalPackJson(body));
  assert.equal(await verifyMgoPhaseFormObservation(tampered, hashText), false, 'a freshly resealed invented claim is rejected by the fixed source contract');
});

test('phase/form resolver rejects re-sealed wrong-route, cross-project and duplicate records', async () => {
  const route = await sealMgoLiteratureRouteReference(hashText);
  const valid = await buildMgoPhaseFormObservation('project:mgo-reference-test', route, hashText);
  const wrongRoute = structuredClone(valid);
  wrongRoute.route.bindingSHA256 = '0'.repeat(64);
  wrongRoute.id = `mgo-phase-form-literature-observation:${wrongRoute.route.bindingSHA256}`;
  const { bindingSHA256: _oldWrongHash, ...wrongRouteBody } = wrongRoute;
  wrongRoute.bindingSHA256 = await hashText(canonicalPackJson(wrongRouteBody));
  assert.equal(await verifyMgoPhaseFormObservation(wrongRoute, hashText), true);
  const wrongRouteResult = await resolveMgoPhaseFormObservations([wrongRoute], 'project:mgo-reference-test', [route], hashText);
  assert.equal(wrongRouteResult.observations.length, 0);
  assert.match(wrongRouteResult.issues[0].reason, /route is missing/);
  const crossProject = await buildMgoPhaseFormObservation('project:other', route, hashText);
  const crossResult = await resolveMgoPhaseFormObservations([crossProject], 'project:mgo-reference-test', [route], hashText);
  assert.equal(crossResult.observations.length, 0);
  assert.match(crossResult.issues[0].reason, /another project/);
  const duplicate = await resolveMgoPhaseFormObservations([valid, valid], 'project:mgo-reference-test', [route], hashText);
  assert.equal(duplicate.observations.length, 0);
  assert.equal(duplicate.issues.length, 2);
});

test('production caller-context guard rejects stale project and revision before append while allowing current selection', async () => {
  const route = await sealMgoLiteratureRouteReference(hashText);
  const sameRouteInA = structuredClone(route), sameRouteInB = structuredClone(route);
  assert.equal(sameRouteInA.bindingSHA256, sameRouteInB.bindingSHA256, 'both projects can carry the same fixed route digest');
  const untouchedSavedBytes = JSON.stringify([sameRouteInB]);
  assert.throws(() => assertMgoPhaseFormCallerContext('project:A', 4, 'project:B', 4), { code: 'VALIDATION_FAILED' },
    'an A-rendered callback is rejected against B even when the route digest is identical');
  assert.equal(JSON.stringify([sameRouteInB]), untouchedSavedBytes, 'rejection leaves the active project route bytes untouched');
  assert.throws(() => assertMgoPhaseFormCallerContext('project:A', 4, 'project:A', 5), { code: 'VALIDATION_FAILED' },
    'an older revision from the same project is rejected');
  assert.throws(() => assertMgoPhaseFormCallerContext('project:A', '4', 'project:A', 4), { code: 'VALIDATION_FAILED' },
    'non-numeric revision context is rejected');
  assert.doesNotThrow(() => assertMgoPhaseFormCallerContext('project:B', 4, 'project:B', 4), 'current project and revision are accepted');
});

test('phase/form observation append preserves legacy bytes, enforces CAS, reopens and is idempotent', async () => {
  const hash = async value => hashText(value);
  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash, timestamp: () => '2026-12-14T01:00:00.000Z', contracts: {
    validateSourceSnapshot: () => true, validateInputSnapshot: () => true,
  } });
  const sourceText = 'export default async function main() {}';
  const inputText = '{}';
  const initial = { source: { documentId: 'document:reference', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hash('input-schema'), inputs: {}, hash: await hash(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, 'project:mgo-phase-form-test', 'MgO phase/form test', initial);
  const route = await sealMgoLiteratureRouteReference(hashText);
  const legacyStudy = { kind: 'shared-material-study', bindingSHA256: '1'.repeat(64),
    pack: { id: 'fixture:registered-real-pack', version: 'v1', manifestSHA256: '3'.repeat(64) },
    material: { formulaLabel: 'MgO', phaseId: 'phase:mgo-fixture', structureId: 'structure:mgo-fixture', structureSHA256: '4'.repeat(64) } };
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, 'legacy worksheet remains unchanged');
  const legacyLink = await buildStudyProcessReferenceLink('project:mgo-phase-form-test', legacyStudy, route, worksheet, hashText);
  const legacy = [route, legacyStudy, legacyLink, worksheet];
  await project.appendAuthoredRecords(1, legacy);
  const legacyBytes = legacy.map(value => JSON.stringify(value));
  const plannedAtRevision2 = await planMgoPhaseFormObservationAppend(project.document.authoredRecords, project.state.project.id, route, hashText);
  assert.equal(plannedAtRevision2.created, true);
  await project.appendAuthoredRecords(2, [{ kind: 'unrelated-concurrent-record', marker: 'advances CAS revision' }]);
  await assert.rejects(project.appendAuthoredRecords(2, [plannedAtRevision2.record]), { code: 'REVISION_CONFLICT' });
  assert.deepEqual(project.document.authoredRecords.slice(0, legacy.length).map(value => JSON.stringify(value)), legacyBytes);

  const plan = await planMgoPhaseFormObservationAppend(project.document.authoredRecords, project.state.project.id, route, hashText);
  assert.equal(plan.created, true);
  const saved = await project.appendAuthoredRecords(project.state.project.revision, [plan.record]);
  assert.equal(saved.state.project.revision, 4);
  assert.deepEqual(project.document.authoredRecords.slice(0, legacy.length).map(value => JSON.stringify(value)), legacyBytes);
  const reopened = await store.open('project:mgo-phase-form-test');
  const records = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.deepEqual(records.slice(0, legacy.length).map(value => JSON.stringify(value)), legacyBytes);
  const resolved = await resolveMgoPhaseFormObservations(records, reopened.project.id, [route], hashText);
  assert.equal(resolved.observations.length, 1);
  assert.equal(resolved.issues.length, 0);
  const duplicatePlan = await planMgoPhaseFormObservationAppend(records, reopened.project.id, route, hashText);
  assert.equal(duplicatePlan.created, false);
  assert.equal(JSON.stringify(duplicatePlan.record), JSON.stringify(resolved.observations[0]));
  const beforeConfirm = records.length;
  const confirmation = await project.appendAuthoredRecords(reopened.project.revision, []);
  assert.equal(confirmation.state.project.revisions.at(-1).document.authoredRecords.length, beforeConfirm);
});

test('R1 and UI candidate bind an explicit observation action to validated route readback', async () => {
  const [r1, session, panel] = await Promise.all([
    readFile(new URL('../apps/headless/src/r1-workbench.ts', import.meta.url), 'utf8'),
    readFile(new URL('../apps/headless/src/workbench-session.ts', import.meta.url), 'utf8'),
    readFile(new URL('../apps/web/src/shared-material-study.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(r1, /planMgoPhaseFormObservationAppend/);
  assert.match(r1, /refreshMgoProcessReadback/);
  assert.match(r1, /resolveMgoPhaseFormObservations/);
  assert.match(r1, /async saveMgoPhaseFormObservation\(renderedProjectId: string, renderedProjectRevision: number, routeBindingSHA256: string\)/);
  assert.match(session, /saveMgoPhaseFormObservation\(renderedProjectId: string, renderedProjectRevision: number, routeBindingSHA256: string\)/);
  assert.match(session, /assertMgoPhaseFormCallerContext\(renderedProjectId, renderedProjectRevision, activeProject\.id, activeProject\.revision\)/);
  assert.match(session, /this\.#r1!\.saveMgoPhaseFormObservation\(renderedProjectId, renderedProjectRevision, routeBindingSHA256\)/,
    'the session forwards the rendered context unchanged to R1');
  assert.match(panel, /saveMgoPhaseFormObservation\(project\.id, project\.revision, routeDigest\)/);
  assert.match(panel, /session\.saveMgoPhaseFormObservation\(renderedProjectId, renderedProjectRevision, routeBindingSHA256\)/);
  assert.match(panel, /const routeDigest = typeof reference\.bindingSHA256 === 'string'/);
  assert.match(panel, /mgoProcessPhaseFormObservations/);
  assert.match(panel, /particle-size distribution/);
  const method = r1.slice(r1.indexOf('async saveMgoPhaseFormObservation('), r1.indexOf('\n  validateInputs('));
  assert.ok(method.indexOf('assertMgoPhaseFormCallerContext(renderedProjectId, renderedProjectRevision, before.id, before.revision)')
    < method.indexOf('await verifyMgoLiteratureRouteReference'), 'R1 checks rendered context before awaiting route validation');
  assert.ok(method.lastIndexOf('assertMgoPhaseFormCallerContext') < method.indexOf('appendAuthoredRecords'), 'R1 rechecks context immediately before CAS append');
});

test('missing process and cost inputs abstain and remain non-rankable', () => {
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, '');
  assert.equal(Buffer.byteLength(JSON.stringify(worksheet)), 2609);
  assert.equal(createHash('sha256').update(JSON.stringify(worksheet)).digest('hex'), '14370555c9538cdf2c9728239854b97068aa1b1000b7a0fbd83ffe12771f70f5');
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

test('authoredRecords export/import/reopen preserve both source routes while phase claims stay project-bound', async () => {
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
  const alternative = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const phaseForm = await buildMgoPhaseFormObservation('project:mgo-reference-test', route, hashText);
  const worksheet = buildMgoCostWorksheet(emptyInput, 1, '');
  const costComparison = await sealMgoRouteCostScenarioComparison({ ...routeComparisonInput({ id: route.id, bindingSHA256: route.bindingSHA256 },
    { id: alternative.id, bindingSHA256: alternative.bindingSHA256 }), projectId: 'project:mgo-reference-test' }, 1, TestOnlyAccountingPort, hashText);
  const appended = await project.appendAuthoredRecords(1, [route, alternative, worksheet, phaseForm, costComparison]);
  assert.equal(appended.state.project.revision, 2);
  assert.equal(appended.accepted, 'unsaved-memory');
  await assert.rejects(() => project.appendAuthoredRecords(1, [alternative]), error => error.code === 'REVISION_CONFLICT');
  const reopened = await store.open('project:mgo-reference-test');
  const records = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.equal(records.length, 5);
  assert.equal(await verifyMgoLiteratureRouteReference(records[0], hashText), true);
  assert.equal(await verifyMgoLiteratureRouteReference(records[1], hashText), true);
  assert.equal(validateMgoCostWorksheet(records[2]), true);
  assert.equal(await verifyMgoPhaseFormObservation(records[3], hashText), true);
  assert.equal(validateMgoRouteCostScenarioComparisonHistory(records, TestOnlyAccountingPort).valid, true);
  assert.equal((await resolveMgoRouteCostScenarioComparisons(records, 'project:mgo-reference-test', TestOnlyAccountingPort, hashText)).comparisons.length, 1);
  const exported = await store.export('project:mgo-reference-test');
  const clone = await store.import(exported, 'project:mgo-reference-clone');
  const cloneRecords = clone.project.revisions.at(-1).document.authoredRecords;
  assert.equal(clone.project.id, 'project:mgo-reference-clone');
  assert.deepEqual(cloneRecords, records, 'portable project import preserves exact authored record JSON');
  assert.equal(await verifyMgoLiteratureRouteReference(cloneRecords[0], hashText), true);
  assert.equal(await verifyMgoLiteratureRouteReference(cloneRecords[1], hashText), true);
  const clonePhase = await resolveMgoPhaseFormObservations(cloneRecords, clone.project.id, [cloneRecords[0]], hashText);
  assert.equal(clonePhase.observations.length, 0, 'the copied Batch II phase observation stays tied to the originating project');
  assert.equal(clonePhase.issues.length, 1);
  const cloneRoutes = await resolveMgoLiteratureRouteReferences(cloneRecords, hashText);
  assert.equal(cloneRoutes.routes.length, 2, 'source-bound route records remain verifiable in the imported copy');
  const cloneCostComparisons = await resolveMgoRouteCostScenarioComparisons(cloneRecords, clone.project.id, TestOnlyAccountingPort, hashText);
  assert.equal(cloneCostComparisons.comparisons.length, 0, 'the copied cost comparison stays project-bound and inert without automatic relinking');
  assert.equal(cloneCostComparisons.issues[0].status, 'inactive-project');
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

test('two-case scenarios validate, persist, compare declared assumptions, and keep empirical outputs unknown', async () => {
  const cases = [makeScenarioCase('case-a'), makeScenarioCase('case-b', { costs: costsFor(['2', '3', '4']) })];
  const legacyValues = Object.fromEntries(mgoCostCategories.map((category, index) => [category, String(index + 1) + '.25']));
  const input = scenarioInput(cases, { batchCostAssumptions: legacyValues });
  const worksheet = buildMgoCostWorksheet(input, 1, 'Synthetic fixture only; no paper price or yield attribution.', TestOnlyAccountingPort);
  const bytesBefore = JSON.stringify(worksheet), history = validateMgoCostWorksheetHistory([worksheet], TestOnlyAccountingPort);
  assert.equal(history.valid, true);
  const summary = summarizeMgoCostScenarios(worksheet, TestOnlyAccountingPort);
  assert.deepEqual(summary.cases.map(item => item.variants.base.sumOfEnteredAssumptions), ['14', '21']);
  assert.equal(summary.comparisons[1].status, 'per-declared-batch');
  assert.equal(summary.comparisons[1].differenceBMinusA, '7');
  assert.equal(summary.storedCostTotal, null);
  assert.equal(summary.storedCostPerAcceptedKg, null);
  assert.equal(summary.financiallyRankable, false);
  assert.equal(worksheet.reportedRouteOutput.status, 'unknown');
  assert.equal(worksheet.result.costTotal, null);
  assert.equal(worksheet.result.costPerAcceptedKg, null);
  assert.equal(JSON.stringify(worksheet), bytesBefore);
  assert.equal(summarizeMgoCostWorksheet(worksheet).validSource, false, 'scenario worksheet validation requires injected arithmetic');
  assert.equal(summarizeMgoCostWorksheet(worksheet, TestOnlyAccountingPort).validSource, true);
  const form = initializeMgoCostWorksheetForm(worksheet, TestOnlyAccountingPort);
  assert.deepEqual({ currency: form.currency, priceDate: form.priceDate, location: form.location, rationale: form.rationale, batchCostAssumptions: form.batchCostAssumptions },
    { currency: 'CAD', priceDate: '2026-12-13', location: 'Edmonton, AB', rationale: 'Synthetic fixture only; no paper price or yield attribution.', batchCostAssumptions: legacyValues });
  assert.deepEqual(form.scenarioCases, cases, 'arithmetic-aware form hydration preserves both cases and all nested declarations');
  const mutableCases = structuredClone(cases), isolated = buildMgoCostWorksheet(scenarioInput(mutableCases), 1, 'Isolated input snapshot.', TestOnlyAccountingPort);
  const isolatedBytes = JSON.stringify(isolated); mutableCases[0].costs.energy.base = '99';
  assert.equal(JSON.stringify(isolated), isolatedBytes, 'builder output must not alias caller-owned nested scenario objects');
  const appended = prepareMgoCostWorksheetAppend(validateMgoCostWorksheetHistory([], TestOnlyAccountingPort), input,
    'Synthetic user-authored assumptions for arithmetic wiring only.', TestOnlyAccountingPort);
  const repeat = prepareMgoCostWorksheetAppend(validateMgoCostWorksheetHistory([appended.worksheet], TestOnlyAccountingPort), input,
    'Synthetic user-authored assumptions for arithmetic wiring only.', TestOnlyAccountingPort);
  assert.equal(appended.created, true);
  assert.equal(repeat.created, false);
  assert.equal(repeat.worksheet.id, appended.worksheet.id);

  const backend = new MemoryProjectBackend();
  const hash = async value => hashText(value);
  const store = new ProjectStore(backend, { hash, timestamp: () => '2026-12-13T14:00:00.000Z', contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:scenario', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hash('input-schema'), inputs: {}, hash: await hash(inputText) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, 'project:mgo-scenario-test', 'MgO conditional scenario test', initial);
  await project.appendAuthoredRecords(1, [worksheet]);
  await assert.rejects(() => project.appendAuthoredRecords(1, [worksheet]), error => error.code === 'REVISION_CONFLICT');
  const reopened = await store.open('project:mgo-scenario-test');
  const saved = reopened.project.revisions.at(-1).document.authoredRecords[0];
  assert.equal(validateMgoCostWorksheet(saved, TestOnlyAccountingPort), true);
  assert.equal(JSON.stringify(saved), bytesBefore);
  assert.equal(validateMgoCostWorksheet(saved), false, 'scenario validation requires injected production arithmetic');
  const reopenedForm = initializeMgoCostWorksheetForm(saved, TestOnlyAccountingPort);
  assert.equal(reopenedForm.currency, 'CAD'); assert.equal(reopenedForm.priceDate, '2026-12-13'); assert.equal(reopenedForm.location, 'Edmonton, AB');
  assert.equal(reopenedForm.rationale, 'Synthetic fixture only; no paper price or yield attribution.');
  assert.deepEqual(reopenedForm.batchCostAssumptions, legacyValues);
  assert.deepEqual(reopenedForm.scenarioCases, cases);
});

test('scenario history rejects pairwise order, non-string, invalid bases, and missing coverage without defaults', () => {
  const blankCases = createBlankMgoCostScenarioCases();
  assert.deepEqual(blankCases.map(item => item.basis.batchInputMaterial.status), ['unknown', 'unknown']);
  assert.deepEqual(blankCases.map(item => item.basis.annualOutput.status), ['unknown', 'unknown']);
  assert.deepEqual(blankCases.map(item => item.costs.energy.base.status), ['unknown', 'unknown']);
  const valid = [makeScenarioCase('case-a'), makeScenarioCase('case-b')];
  const validRecord = buildMgoCostWorksheet(scenarioInput(valid), 1, 'Explicit synthetic user assumptions.', TestOnlyAccountingPort);
  assert.equal(validateMgoCostWorksheet(validRecord, TestOnlyAccountingPort), true);
  const malformed = structuredClone(valid);
  malformed[0].costs.energy.low = costAssumption('3'); malformed[0].costs.energy.base = costAssumption('2');
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(malformed), 1, 'note', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const numeric = structuredClone(valid); numeric[0].costs.energy.base = { status: 'user-assumption', value: 2, rationale: 'bad value type' };
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(numeric), 1, 'note', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const literalUnknown = structuredClone(valid); literalUnknown[0].basis.routeScope = basisAssumption('unknown');
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(literalUnknown), 1, 'note', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const zeroBatch = structuredClone(valid); zeroBatch[0].basis.batchInputQuantity = basisAssumption('0.00');
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(zeroBatch), 1, 'note', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const pairwise = structuredClone(valid); pairwise[0].costs.energy.low = costAssumption('3'); pairwise[0].costs.energy.base = { status: 'unknown', rationale: '' }; pairwise[0].costs.energy.high = costAssumption('2');
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(pairwise), 1, 'note', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const noRationale = structuredClone(valid); noRationale[0].costs.energy.low = { status: 'user-assumption', value: '0.00', rationale: '' };
  assert.throws(() => buildMgoCostWorksheet(scenarioInput(noRationale), 1, '', TestOnlyAccountingPort), error => error.code === 'VALIDATION_FAILED');
  const missing = structuredClone(valid); missing[1].costs.energy.base = { status: 'unknown', rationale: '' };
  const partial = buildMgoCostWorksheet(scenarioInput(missing), 1, 'unknown stays null', TestOnlyAccountingPort);
  const summary = summarizeMgoCostScenarios(partial, TestOnlyAccountingPort);
  assert.equal(summary.cases[1].variants.base.sumOfEnteredAssumptions, '12');
  assert.equal(summary.cases[1].variants.base.missingCategories.includes('energy'), true);
  assert.equal(summary.comparisons[1].status, 'abstained');
  const unknownBoth = structuredClone(valid); unknownBoth[0].basis.batchInputMaterial = unknownBasis(); unknownBoth[1].basis.batchInputMaterial = unknownBasis();
  const unknownBothSummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(unknownBoth), 1, 'Unknown material basis is intentional.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.ok(unknownBothSummary.comparisons.every(item => item.status === 'abstained'));
  const unknownKnown = structuredClone(valid); unknownKnown[0].basis.annualOutput = { status: 'unknown', rationale: 'Annual context not reported.' };
  const unknownKnownSummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(unknownKnown), 1, 'Unknown annual context remains explicit.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.ok(unknownKnownSummary.comparisons.every(item => item.status === 'abstained'));
  const unknownVsKnown = structuredClone(valid); unknownVsKnown[0].basis.routeScope = unknownBasis();
  const unknownVsKnownSummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(unknownVsKnown), 1, 'Route scope is unknown in case A.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.ok(unknownVsKnownSummary.comparisons.every(item => item.status === 'abstained'));
  const annualUnknown = structuredClone(valid); annualUnknown[0].basis.annualOutput = { status: 'unknown', rationale: '' };
  annualUnknown[0].assumedAcceptedOutputKg = basisAssumption('2'); annualUnknown[1].assumedAcceptedOutputKg = basisAssumption('4');
  const annualUnknownSummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(annualUnknown), 1, 'Annual context is not supplied.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.ok(annualUnknownSummary.comparisons.every(item => item.status === 'abstained'), 'unknown annual context blocks both batch and normalized comparisons');
  const noCurrency = buildMgoCostWorksheet(scenarioInput(valid, { currency: null }), 1, 'note', TestOnlyAccountingPort);
  assert.equal(summarizeMgoCostScenarios(noCurrency, TestOnlyAccountingPort).cases[0].variants.base.sumOfEnteredAssumptions, null);
});

test('scenario comparison uses an assumed output only for a compatible declared functional product basis', () => {
  const outputOnly = [makeScenarioCase('case-a', { assumedAcceptedOutputKg: basisAssumption('2') }), makeScenarioCase('case-b', { assumedAcceptedOutputKg: basisAssumption('4') })];
  const outputOnlySummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(outputOnly), 1, 'Different user-assumed output quantities.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.equal(outputOnlySummary.comparisons[1].status, 'per-user-assumed-output-kg');
  const cases = [makeScenarioCase('case-a', { basis: { ...completeScenarioBasis(), batchInputQuantity: basisAssumption('100') }, assumedAcceptedOutputKg: basisAssumption('2') }),
    makeScenarioCase('case-b', { basis: { ...completeScenarioBasis(), batchInputQuantity: basisAssumption('200') }, assumedAcceptedOutputKg: basisAssumption('4') })];
  const normalized = buildMgoCostWorksheet(scenarioInput(cases), 1, 'Explicit assumed output kilograms only; actual output stays unknown.', TestOnlyAccountingPort);
  const normalizedSummary = summarizeMgoCostScenarios(normalized, TestOnlyAccountingPort);
  assert.equal(normalizedSummary.comparisons[1].status, 'per-user-assumed-output-kg');
  assert.equal(normalizedSummary.comparisons[1].differenceBMinusA, '-3.5');
  const incompatible = structuredClone(cases); incompatible[1].basis.productGrade = basisAssumption('different assumed grade');
  const abstained = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(incompatible), 1, 'Different output grade.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.equal(abstained.comparisons[1].status, 'abstained');
  const incompatibleRoute = structuredClone(cases); incompatibleRoute[1].basis.routeScope = basisAssumption('Different route declaration');
  const differentRouteSummary = summarizeMgoCostScenarios(buildMgoCostWorksheet(scenarioInput(incompatibleRoute), 1, 'Route cases differ.', TestOnlyAccountingPort), TestOnlyAccountingPort);
  assert.equal(differentRouteSummary.comparisons[1].status, 'per-user-assumed-output-kg');
});

test('source-bound route comparisons preserve route identity, abstain on missing allocation, and reopen only with same-project route bindings', async () => {
  const batchII = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const reference = route => ({ id: route.id, bindingSHA256: route.bindingSHA256 });
  const crossRouteInput = routeComparisonInput(reference(batchII), reference(dolomite));
  const prepared = prepareMgoRouteCostScenarioComparisonAppend(validateMgoRouteCostScenarioComparisonHistory([], TestOnlyAccountingPort), crossRouteInput, TestOnlyAccountingPort);
  assert.equal(prepared.created, true);
  const sealed = await sealMgoRouteCostScenarioComparison(crossRouteInput, 1, TestOnlyAccountingPort, hashText);
  const secondPrepare = prepareMgoRouteCostScenarioComparisonAppend(validateMgoRouteCostScenarioComparisonHistory([sealed], TestOnlyAccountingPort), crossRouteInput, TestOnlyAccountingPort);
  assert.equal(secondPrepare.created, false, 'repeating unchanged current input is idempotent');
  assert.equal(prepareMgoRouteCostScenarioComparisonAppend(validateMgoRouteCostScenarioComparisonHistory([sealed], TestOnlyAccountingPort),
    { ...crossRouteInput, rationale: 'A different user assumption note.' }, TestOnlyAccountingPort).record.version, 2);
  assert.equal(validateMgoRouteCostScenarioComparison(sealed, TestOnlyAccountingPort), true);
  assert.equal(await verifyMgoRouteCostScenarioComparison(sealed, TestOnlyAccountingPort, hashText), true);
  const crossSummary = summarizeMgoRouteCostScenarioComparison(sealed, TestOnlyAccountingPort);
  assert.equal(crossSummary.comparisons[1].status, 'per-user-assumed-output-kg');
  assert.equal(crossSummary.comparisons[1].differenceBMinusA, '-1.75');
  assert.equal(crossSummary.storedCostTotal, null); assert.equal(crossSummary.storedCostPerAcceptedKg, null); assert.equal(crossSummary.financiallyRankable, false);
  const resolved = await resolveMgoRouteCostScenarioComparisons([sealed, batchII, dolomite], 'project:route-cost-test', TestOnlyAccountingPort, hashText);
  assert.equal(resolved.comparisons.length, 1); assert.equal(resolved.issues.length, 0);
  assert.equal((await resolveMgoRouteCostScenarioComparisons([sealed, batchII], 'project:route-cost-test', TestOnlyAccountingPort, hashText)).comparisons.length, 0,
    'a copied project without the route records does not rebind its comparison');
  assert.equal((await resolveMgoRouteCostScenarioComparisons([sealed, batchII, dolomite], 'project:clone', TestOnlyAccountingPort, hashText)).comparisons.length, 0,
    'copying the comparison and identical source records to another project leaves the original project-bound record inert');
  assert.equal(validateMgoRouteCostScenarioComparisonHistory([await sealMgoRouteCostScenarioComparison(crossRouteInput, 2, TestOnlyAccountingPort, hashText)], TestOnlyAccountingPort).valid, false,
    'history beginning at version two is rejected rather than auto-repaired');
  assert.equal(validateMgoRouteCostScenarioComparisonHistory([sealed, sealed], TestOnlyAccountingPort).valid, false, 'duplicate versions remain invalid');

  const sameRouteCases = routeComparisonInput(reference(batchII), reference(batchII)).cases.map((entry, index) => ({ ...entry,
    scenario: { ...entry.scenario, assumedAcceptedOutputKg: basisAssumption('2'), ...(index === 1 ? { costs: costsFor(['2', '3', '4']) } : {}) } }));
  const sameRouteInput = { ...crossRouteInput, cases: sameRouteCases };
  const sameRouteRecord = await sealMgoRouteCostScenarioComparison(sameRouteInput, 1, TestOnlyAccountingPort, hashText);
  assert.equal(summarizeMgoRouteCostScenarioComparison(sameRouteRecord, TestOnlyAccountingPort).comparisons[1].status, 'per-declared-batch');

  const unknownKg = crossRouteInput.cases.map(entry => ({ ...entry, scenario: { ...entry.scenario, assumedAcceptedOutputKg: unknownBasis() } }));
  assert.equal(summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: unknownKg }, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort).comparisons[1].status, 'abstained');
  const unknownCapital = await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: routeComparisonInput(reference(batchII), reference(dolomite), {}, unknownBasis()).cases }, 1, TestOnlyAccountingPort, hashText);
  assert.ok(summarizeMgoRouteCostScenarioComparison(unknownCapital, TestOnlyAccountingPort).comparisons.every(item => item.status === 'abstained'));
  const wrongGrade = crossRouteInput.cases.map((entry, index) => index ? { ...entry, scenario: { ...entry.scenario, basis: { ...entry.scenario.basis, productGrade: basisAssumption('different assumed grade') } } } : entry);
  assert.ok(summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: wrongGrade }, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort).comparisons.every(item => item.status === 'abstained'));
  const wrongForm = crossRouteInput.cases.map((entry, index) => index ? { ...entry, scenario: { ...entry.scenario, basis: { ...entry.scenario.basis, productForm: basisAssumption('different assumed form') } } } : entry);
  assert.ok(summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: wrongForm }, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort).comparisons.every(item => item.status === 'abstained'), 'different product form independently abstains');
  const wrongQuality = crossRouteInput.cases.map((entry, index) => index ? { ...entry, scenario: { ...entry.scenario, basis: { ...entry.scenario.basis, qualityBasis: basisAssumption('different assumed quality basis') } } } : entry);
  assert.ok(summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: wrongQuality }, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort).comparisons.every(item => item.status === 'abstained'), 'different quality basis independently abstains');
  const missingCategory = crossRouteInput.cases.map((entry, index) => index ? { ...entry, scenario: { ...entry.scenario, costs: { ...entry.scenario.costs, energy: { ...entry.scenario.costs.energy, high: { status: 'unknown', rationale: 'Synthetic missing amount.' } } } } } : entry);
  assert.equal(summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison({ ...crossRouteInput, cases: missingCategory }, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort).comparisons[2].status, 'abstained');
  const resealedWrongRoute = structuredClone(sealed);
  resealedWrongRoute.cases[1].routeReference.bindingSHA256 = '0'.repeat(64);
  const { bindingSHA256: _oldDigest, ...wrongBody } = resealedWrongRoute;
  const forgedSelfDigest = { ...wrongBody, bindingSHA256: await hashText(canonicalPackJson(wrongBody)) };
  assert.equal(validateMgoRouteCostScenarioComparison(forgedSelfDigest, TestOnlyAccountingPort), true);
  assert.equal((await resolveMgoRouteCostScenarioComparisons([forgedSelfDigest, batchII, dolomite], 'project:route-cost-test', TestOnlyAccountingPort, hashText)).comparisons.length, 0,
    're-sealing a comparison cannot authorize a route digest absent from the current project');
  const tampered = structuredClone(sealed); tampered.location = 'Elsewhere';
  assert.equal(await verifyMgoRouteCostScenarioComparison(tampered, TestOnlyAccountingPort, hashText), false);

  const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, { hash: hashText, timestamp: () => '2026-12-14T11:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:route-cost', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, 'project:route-cost-test', 'Route cost comparison', initial);
  await project.appendAuthoredRecords(1, [batchII, dolomite, sealed]);
  await assert.rejects(() => project.appendAuthoredRecords(1, [sealed]), error => error.code === 'REVISION_CONFLICT');
  const reopened = await store.open('project:route-cost-test');
  const savedRecords = reopened.project.revisions.at(-1).document.authoredRecords;
  const savedComparison = savedRecords.find(value => value.kind === 'mgo-route-cost-scenario-comparison');
  assert.equal(JSON.stringify(savedComparison), JSON.stringify(sealed));
  assert.equal(validateMgoRouteCostScenarioComparisonHistory(savedRecords, TestOnlyAccountingPort).valid, true);
  assert.equal((await resolveMgoRouteCostScenarioComparisons(savedRecords, 'project:route-cost-test', TestOnlyAccountingPort, hashText)).comparisons.length, 1);
});

test('verified comparison history rejects corrupt or stale active bindings before append planning', async () => {
  const batchII = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const reference = route => ({ id: route.id, bindingSHA256: route.bindingSHA256 });
  const projectId = 'project:verified-route-cost';
  const input = { ...routeComparisonInput(reference(batchII), reference(dolomite)), projectId };
  const routes = [batchII, dolomite];
  const saved = await sealMgoRouteCostScenarioComparison(input, 1, TestOnlyAccountingPort, hashText);
  const corrupted = structuredClone(saved);
  corrupted.bindingSHA256 = corrupted.bindingSHA256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
  const corruptHistory = [...routes, corrupted];
  const beforeBytes = JSON.stringify(corruptHistory);
  const changedInput = { ...input, rationale: 'A changed user assumption must not bypass corrupt saved history.' };
  for (const attempt of [input, changedInput]) {
    await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend(corruptHistory, projectId, attempt, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
    const readback = await resolveMgoRouteCostScenarioComparisons(corruptHistory, projectId, TestOnlyAccountingPort, hashText);
    assert.deepEqual(readback.comparisons, [], 'corrupt saved digest withholds all active rows');
    assert.deepEqual(readback.summaries, [], 'corrupt saved digest withholds every active summary');
    assert.equal(JSON.stringify(corruptHistory), beforeBytes, 'validation never repairs or rewrites saved bytes');
  }

  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash: hashText, timestamp: () => '2026-12-14T12:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:verified-history', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: corruptHistory, preferences: {} };
  const project = await WorkbenchProjectSession.open(store, projectId, 'Verified history gate', initial);
  const originalRevision = project.state.project.revision;
  const originalProjectBytes = JSON.stringify(project.document.authoredRecords);
  await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend(project.document.authoredRecords, projectId, changedInput, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  assert.equal(project.state.project.revision, originalRevision, 'the production planning helper rejects before any append can change project revision');
  assert.equal(JSON.stringify(project.document.authoredRecords), originalProjectBytes);

  const staleBinding = { ...routeComparisonInput(reference(batchII), { id: dolomite.id, bindingSHA256: '0'.repeat(64) }), projectId };
  for (const { invalidInput, availableRoutes } of [{ invalidInput: staleBinding, availableRoutes: routes }, { invalidInput: input, availableRoutes: [batchII] }]) {
    const invalidSaved = await sealMgoRouteCostScenarioComparison(invalidInput, 1, TestOnlyAccountingPort, hashText);
    assert.equal(validateMgoRouteCostScenarioComparison(invalidSaved, TestOnlyAccountingPort), true, 'fixture is structurally valid');
    assert.equal(await verifyMgoRouteCostScenarioComparison(invalidSaved, TestOnlyAccountingPort, hashText), true, 'fixture has a valid self-digest');
    const invalidHistory = [...availableRoutes, invalidSaved];
    const active = await resolveMgoRouteCostScenarioComparisons(invalidHistory, projectId, TestOnlyAccountingPort, hashText);
    assert.deepEqual(active.comparisons, []);
    assert.deepEqual(active.summaries, [], 'stale or missing active route binding withholds all active output');
    await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend(invalidHistory, projectId, input, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  }

  const laterValid = await sealMgoRouteCostScenarioComparison({ ...input, rationale: 'Later record cannot mask older corruption.' }, 2, TestOnlyAccountingPort, hashText);
  const invalidThenValid = [...routes, corrupted, laterValid];
  assert.equal(validateMgoRouteCostScenarioComparisonHistory(invalidThenValid, TestOnlyAccountingPort).valid, true, 'structural checks pass so digest verification is decisive');
  const noPartialReadback = await resolveMgoRouteCostScenarioComparisons(invalidThenValid, projectId, TestOnlyAccountingPort, hashText);
  assert.deepEqual(noPartialReadback.comparisons, []);
  assert.deepEqual(noPartialReadback.summaries, [], 'a later valid row cannot be shown after earlier history corruption');

  const copied = await sealMgoRouteCostScenarioComparison({ ...input, projectId: 'project:original-copy' }, 1, TestOnlyAccountingPort, hashText);
  const copiedHistory = [...routes, copied];
  const copiedBytes = JSON.stringify(copied);
  const currentProjectPlan = await planVerifiedMgoRouteCostScenarioComparisonAppend(copiedHistory, projectId, input, TestOnlyAccountingPort, hashText);
  assert.equal(currentProjectPlan.created, true);
  assert.equal(currentProjectPlan.record.version, 2, 'explicit current-project action is allowed beside valid copied history without relinking it');
  const copiedReadback = await resolveMgoRouteCostScenarioComparisons(copiedHistory, projectId, TestOnlyAccountingPort, hashText);
  assert.deepEqual(copiedReadback.comparisons, []);
  assert.equal(copiedReadback.issues[0].status, 'inactive-project');
  assert.equal(JSON.stringify(copiedHistory[2]), copiedBytes, 'copied record remains unchanged and inert');

  const base = new URL('../', import.meta.url);
  const workbench = await readFile(new URL('apps/headless/src/r1-workbench.ts', base), 'utf8');
  const saveStart = workbench.indexOf('async saveMgoRouteCostScenarioComparison(');
  const saveEnds = ['async saveMgoEiaIndustrialPriceReference(', 'async saveMgoPhaseFormObservation(']
    .map(marker => workbench.indexOf(marker, saveStart)).filter(index => index >= 0);
  const saveEnd = Math.min(...saveEnds);
  const saveBody = workbench.slice(saveStart, saveEnd);
  assert.ok(saveBody.includes('planVerifiedMgoRouteCostScenarioComparisonAppend('));
  assert.ok(saveBody.indexOf('planVerifiedMgoRouteCostScenarioComparisonAppend(') < saveBody.indexOf('appendAuthoredRecords('), 'R1 uses the verified history planner before append');
  assert.ok(saveBody.lastIndexOf('ensureActive();') < saveBody.indexOf('appendAuthoredRecords('), 'R1 rechecks rendered context before append');
});

test('candidate UI and session use the existing saved-project route without evaluating a paper cost', async () => {
  const base = new URL('../', import.meta.url);
  const [workbench, session, helper, supplierHelper, panel, editor] = await Promise.all([
    readFile(new URL('apps/headless/src/r1-workbench.ts', base), 'utf8'),
    readFile(new URL('apps/headless/src/workbench-session.ts', base), 'utf8'),
    readFile(new URL('apps/headless/src/mgo-eia-reference-save.ts', base), 'utf8'),
    readFile(new URL('apps/headless/src/mgo-supplier-price-reference-save.ts', base), 'utf8'),
    readFile(new URL('apps/web/src/shared-material-study.tsx', base), 'utf8'),
    readFile(new URL('apps/web/src/mgo-cost-scenario-editor.tsx', base), 'utf8'),
  ]);
  assert.match(workbench, /saveMgoLiteratureRouteReference/);
  assert.match(workbench, /appendAuthoredRecords\(renderedProjectRevision, additions\)/);
  assert.match(workbench, /refreshMgoProcessReadback/);
  assert.equal((workbench.match(/validateMgoCostWorksheetHistory\(authored, money\)/g) ?? []).length, 2);
  assert.match(workbench, /prepareMgoCostWorksheetAppend\(worksheetHistory, input, rationale, money\)/);
  assert.match(workbench, /summarizeMgoCostScenarios\(worksheet, money\)/);
  assert.match(workbench, /initializeMgoCostWorksheetForm\(worksheet, money\)/);
  assert.match(workbench, /saveMgoRouteCostScenarioComparison/);
  assert.match(workbench, /saveMgoEiaIndustrialPriceReference/);
  assert.match(workbench, /saveMgoSupplierCataloguePriceReference/);
  assert.match(workbench, /resolveMgoSupplierCataloguePriceReferences/);
  assert.match(workbench, /resolveMgoEiaIndustrialPriceReferences/);
  const priceSaveStart = workbench.indexOf('async saveMgoEiaIndustrialPriceReference(');
  const priceSaveEnd = workbench.indexOf('async saveMgoPhaseFormObservation(', priceSaveStart);
  const priceSaveBody = workbench.slice(priceSaveStart, priceSaveEnd);
  assert.match(priceSaveBody, /return saveMgoEiaIndustrialPriceReference\(/, 'R1 delegates to the tested production save helper');
  assert.match(priceSaveBody, /appendAuthoredRecords: \(expectedRevision, additions\) => this\.project\.appendAuthoredRecords\(expectedRevision, additions\)/,
    'R1 supplies its existing revision-CAS append port');
  const helperAppend = helper.indexOf('const appended = await port.appendAuthoredRecords(');
  assert.ok(helper.indexOf('planMgoEiaIndustrialPriceReferenceAppend(') < helperAppend, 'the shared helper validates both history plans before append');
  assert.ok(helper.slice(0, helperAppend).includes('port.ensureActive();'), 'the shared helper checks active caller context before append');
  assert.match(helper.slice(0, helperAppend), /assertMgoRouteCallerContext\(/, 'the helper checks caller project and revision before append');
  assert.doesNotMatch(helper.slice(helperAppend), /port\.ensureActive\(\)|assertMgoRouteCallerContext\(/,
    'postcommit context changes do not convert a completed append into a no-save failure');
  assert.match(helper, /const expectedRevision = port\.renderedProjectRevision \+ \(planned\.created \? 1 : 0\)/);
  assert.match(helper, /await port\.refreshReadback\(\)/);
  assert.match(helper, /saved bytes were not rolled back/);
  assert.match(supplierHelper, /planMgoSupplierCataloguePriceReferenceAppend/);
  assert.match(supplierHelper, /const appended = await port\.appendAuthoredRecords\(/);
  assert.match(supplierHelper, /await port\.refreshReadback\(\)/);
  assert.match(supplierHelper, /saved bytes were not rolled back/);
  assert.match(workbench, /resolveMgoRouteCostScenarioComparisons\(authored, refreshProjectId/);
  assert.match(session, /saveMgoLiteratureRouteReference/);
  assert.match(session, /saveMgoRouteCostScenarioComparison/);
  assert.match(session, /saveMgoEiaIndustrialPriceReference/);
  assert.match(session, /saveMgoSupplierCataloguePriceReference/);
  assert.match(session, /const contextChanged = this\.\#disposed \|\| this\.\#r1 !== activeR1 \|\| this\.\#snapshot\.project\?\.id !== renderedProjectId/);
  assert.match(session, /mgoEiaPriceReferenceSaveContextNotice\(saved\.state\.project\.id, saved\.state\.project\.revision, contextChanged\)/);
  assert.match(session, /mgoProcessEiaPriceReferences/);
  assert.match(session, /mgoProcessSupplierPriceReferences/);
  assert.match(session, /mgoProcessCostWorksheets/);
  assert.match(session, /mgoProcessCostSubtotalSummaries/);
  assert.match(session, /mgoProcessCostWorksheetForms/);
  assert.match(panel, /session\.saveMgoLiteratureRouteReference/);
  assert.match(panel, /session\.saveMgoRouteCostScenarioComparison/);
  assert.match(panel, /session\.saveMgoEiaIndustrialPriceReference/);
  assert.match(panel, /session\.saveMgoSupplierCataloguePriceReference/);
  assert.match(panel, /Use saved EIA benchmark in this case/);
  assert.match(panel, /mgo-supplier-pack-benchmark/);
  assert.match(panel, /Use the saved listing in this case/);
  assert.match(panel, /Hypothetical procurement only · assumed listed packs/);
  assert.match(panel, /not a utility quote, site rate or MgO process measurement/);
  assert.match(panel, /mgo-route-cost-comparison-editor/);
  assert.match(panel, /missing \{missing\.length \? missing\.join\(', '\) : 'none'\}/);
  assert.match(panel, /Optional two-case low\/base\/high assumptions/);
  assert.match(panel, /mgoProcessScenarioSummaries/);
  const resetStart = panel.indexOf('if (routeCostOwnerProject.current !== project.id)');
  const resetEnd = panel.indexOf('}, [project.id]);', resetStart);
  assert.ok(resetStart >= 0 && resetEnd > resetStart && panel.slice(resetStart, resetEnd).includes('setEnergyBenchmarkUses([null, null])'),
    'case-level source-price assumptions are cleared when the active project changes');
  assert.match(panel, /savedMgoForm\(project, latest\)/);
  assert.match(panel, /MgoCostScenarioEditor/);
  const processFlowStart = panel.indexOf('<section aria-label="MgO conditional process-flow model"');
  const processFlowEnd = panel.indexOf('{project.mgoProcessCostWorksheets.map', processFlowStart);
  assert.ok(processFlowStart >= 0 && processFlowEnd > processFlowStart, 'process-flow editor remains a bounded panel');
  const processFlowPanel = panel.slice(processFlowStart, processFlowEnd);
  assert.doesNotMatch(processFlowPanel, /scenarioCasesJson|<textarea/u,
    'process-flow inputs are not exposed as a raw scenario JSON editor');
  assert.match(processFlowPanel, /type="file" accept="\.json,application\/json"/,
    'the process scenario is imported as bounded JSON data, not edited as raw JSON text');
  assert.match(panel, /hydratedMgoProjects/);
  assert.match(panel, /editedMgoProjects/);
  assert.match(panel, /summarizeMgoCostWorksheet\(worksheet\)/);
  assert.match(panel, /Sum of entered assumptions · partial subtotal/);
  assert.match(panel, /No monetary subtotal shown: enter an explicit currency/);
  assert.match(editor, /batchInputMaterial/);
  assert.match(editor, /Unknown/);
  assert.match(editor, /low ≤ base ≤ high/);
  assert.match(editor, /Annual output context/);
  assert.match(editor, /onChange=\{event => onChange\(setTextBasis\(value, event\.currentTarget\.value\)\)\}/,
    'editing a declared basis value must call the parent controlled-state callback');
  assert.doesNotMatch(editor, /onChange=\{event => setTextBasis\(/);
  assert.match(editor, /<label htmlFor=\{`\$\{id\}-status`\}>Annual output context<\/label>\s*<select id=\{`\$\{id\}-status`\}/);
  assert.match(editor, /<label htmlFor=\{`\$\{id\}-status`\}>Accepted output kg for conditional normalization<\/label>\s*<select id=\{`\$\{id\}-status`\}/);
  assert.match(editor, /<label htmlFor=\{id\}>Amount<\/label>\s*<input id=\{id\}/);
  assert.doesNotMatch(workbench + session + panel + editor, /EconomicsEngine\.evaluate|financialRankable\s*[:=]\s*true|decimal\.js/);
});

test('shared EIA save helper enforces preappend revision guards and reports persisted outcomes truthfully', async () => {
  const makeFixture = async projectId => {
    const projectBackend = new MemoryProjectBackend();
    const store = new ProjectStore(projectBackend, { hash: hashText, timestamp: () => '2026-12-14T14:00:00.000Z',
      contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
    const sourceText = 'export default async function main() {}', inputText = '{}';
    const initial = { source: { documentId: `document:${projectId}`, revision: 1, source: sourceText, hash: await hashText(sourceText) },
      input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
      packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
    const project = await WorkbenchProjectSession.open(store, projectId, 'EIA R1 save test', initial);
    const makePort = (renderedRevision, overrides = {}) => ({
      renderedProjectId: projectId, renderedProjectRevision: renderedRevision,
      getState: () => project.state,
      getAuthoredRecords: () => project.document.authoredRecords,
      appendAuthoredRecords: (expectedRevision, additions) => project.appendAuthoredRecords(expectedRevision, additions),
      refreshReadback: async () => (await resolveMgoEiaIndustrialPriceReferences(project.document.authoredRecords, project.state.project.id, TestEconomicContracts, hashText)).references,
      contracts: TestEconomicContracts, hashText, ensureActive: () => {}, ...overrides,
    });
    return { project, projectBackend, store, makePort };
  };

  const projectId = 'project:eia-r1-postcommit';
  const direct = await makeFixture(projectId);
  const first = await saveMgoEiaIndustrialPriceReference(direct.makePort(1));
  assert.equal(first.created, true);
  assert.equal(first.state.project.revision, 2, 'first source-reference append advances the committed project revision');
  const originalReference = direct.project.document.authoredRecords.find(value => value.kind === 'mgo-economic-source-price-reference');
  assert.ok(originalReference);
  const second = await saveMgoEiaIndustrialPriceReference(direct.makePort(2));
  assert.equal(second.created, false, 'unchanged source reference confirms idempotently');
  assert.equal(second.state.project.revision, 2, 'idempotent confirmation does not add a revision');
  await assert.rejects(() => saveMgoEiaIndustrialPriceReference(direct.makePort(1)), error => error.code === 'VALIDATION_FAILED',
    'a stale rendered revision fails before append');
  assert.equal(JSON.stringify(direct.project.document.authoredRecords.find(value => value.kind === 'mgo-economic-source-price-reference')), JSON.stringify(originalReference));

  const racing = await makeFixture('project:eia-r1-precommit-race');
  let injectedRevision = false;
  const racingHash = async text => {
    const hash = await hashText(text);
    if (!injectedRevision) {
      injectedRevision = true;
      await racing.project.appendAuthoredRecords(1, [{ kind: 'test-concurrent-revision', marker: 'precommit mutation' }]);
    }
    return hash;
  };
  await assert.rejects(() => saveMgoEiaIndustrialPriceReference(racing.makePort(1, { hashText: racingHash })),
    error => error.code === 'VALIDATION_FAILED', 'revision changes during async planning are rejected before the price-reference append');
  assert.equal(racing.project.state.project.revision, 2);
  assert.equal(racing.project.document.authoredRecords.some(value => value.kind === 'mgo-economic-source-price-reference'), false);

  const switched = await makeFixture('project:eia-r1-post-switch');
  let active = true, persisted = false;
  const switchedPort = switched.makePort(1, {
    ensureActive: () => { if (!active) throw Object.assign(new Error('inactive before append'), { code: 'REVISION_CONFLICT' }); },
    appendAuthoredRecords: async (expectedRevision, additions) => {
      const result = await switched.project.appendAuthoredRecords(expectedRevision, additions);
      if (additions.some(value => value.kind === 'mgo-economic-source-price-reference')) { persisted = true; active = false; }
      return result;
    },
  });
  const saveResult = await saveMgoEiaIndustrialPriceReference(switchedPort);
  assert.equal(persisted, true);
  assert.equal(saveResult.created, true);
  assert.equal(saveResult.state.project.revision, 2);
  assert.match(mgoEiaPriceReferenceSaveContextNotice(saveResult.state.project.id, saveResult.state.project.revision, !active),
    /EIA price-reference save completed in project project:eia-r1-post-switch at revision 2/u,
    'the existing session notice can truthfully describe a postcommit context change');
  const reopened = await switched.store.open('project:eia-r1-post-switch');
  assert.equal(reopened.project.revisions.at(-1).document.authoredRecords.filter(value => value.kind === 'mgo-economic-source-price-reference').length, 1,
    'the original project retains the committed reference after the active session is disposed');

  const readbackFailure = await makeFixture('project:eia-readback-failure');
  await assert.rejects(() => saveMgoEiaIndustrialPriceReference(readbackFailure.makePort(1, { refreshReadback: async () => [] })),
    error => error.code === 'DEPENDENCY_UNAVAILABLE' && /save completed at revision 2/u.test(error.message) && /not rolled back/u.test(error.message),
    'postcommit readback failure reports that persistence completed rather than claiming no save');
  assert.equal(readbackFailure.project.document.authoredRecords.filter(value => value.kind === 'mgo-economic-source-price-reference').length, 1);
});

test('EIA source-price reference binds to current project and yields only conditional energy accounting', async () => {
  const projectId = 'project:eia-source-price';
  const batchII = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const sourcePlan = await planMgoEiaIndustrialPriceReferenceAppend([], projectId, TestEconomicContracts, hashText);
  assert.equal(sourcePlan.created, true);
  const reference = sourcePlan.record;
  assert.equal(reference.value, '8.51');
  assert.equal(reference.unit, 'cents per kilowatthour');
  assert.equal(reference.dataPeriod, 'calendar year 2025');
  assert.equal(reference.releaseDate, '2026-10-21');
  assert.deepEqual(reference.uncertainty, { status: 'unknown', reason: 'No uncertainty interval is stated for this row.' });
  assert.equal(reference.projectId, projectId);
  assert.equal(await verifyMgoEiaIndustrialPriceReference(reference, TestEconomicContracts, hashText), true);
  const changedFact = structuredClone(reference); changedFact.value = '8.50';
  changedFact.bindingSHA256 = await hashText(canonicalPackJson(Object.fromEntries(Object.entries(changedFact).filter(([key]) => key !== 'bindingSHA256'))));
  assert.equal(await verifyMgoEiaIndustrialPriceReference(changedFact, TestEconomicContracts, hashText), false, 'resealing a changed value does not make it the approved source template');
  const idempotentSource = await planMgoEiaIndustrialPriceReferenceAppend([reference], projectId, TestEconomicContracts, hashText);
  assert.equal(idempotentSource.created, false);
  assert.equal(JSON.stringify(idempotentSource.record), JSON.stringify(reference));

  const routeRef = route => ({ id: route.id, bindingSHA256: route.bindingSHA256 });
  const input = routeComparisonInput(routeRef(batchII), routeRef(dolomite));
  input.projectId = projectId; input.currency = 'USD'; input.priceDate = '2025-12-31'; input.location = 'United States national benchmark scenario';
  input.cases = input.cases.map((item, index) => ({ ...item,
    scenario: { ...item.scenario, costs: unknownEnergyCosts(item.scenario.costs) },
    energyBenchmarkUse: userEnergyUse(reference, index === 0 ? ['500', '1000', '1500'] : ['1000', '2000', '3000']),
  }));
  const comparison = await sealMgoRouteCostScenarioComparison(input, 1, TestOnlyAccountingPort, hashText);
  const recordsBeforeComparison = [batchII, dolomite, reference].map(value => JSON.stringify(value));
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend([batchII, dolomite, reference], projectId, input,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.equal(plan.created, true);

  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash: hashText, timestamp: () => '2026-12-14T14:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:eia-price', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, projectId, 'EIA source-price test', initial);
  await project.appendAuthoredRecords(1, [batchII, dolomite, reference]);
  await project.appendAuthoredRecords(2, [comparison]);
  const reopened = await store.open(projectId);
  const saved = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.deepEqual(saved.slice(0, 3).map(value => JSON.stringify(value)), recordsBeforeComparison, 'previous route and source-reference bytes remain unchanged');
  assert.equal(JSON.stringify(saved[3]), JSON.stringify(comparison));
  const resolved = await resolveMgoRouteCostScenarioComparisons(saved, projectId, TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.equal(resolved.comparisons.length, 1);
  const savedSummary = resolved.summaries[0].summary;
  assert.equal(savedSummary.storedCostTotal, null);
  assert.equal(savedSummary.storedCostPerAcceptedKg, null);
  assert.equal(savedSummary.financiallyRankable, false);
  assert.equal(savedSummary.sourceEnergyEstimates[0].variants.base.amount, '85.1');
  assert.equal(savedSummary.sourceEnergyEstimates[1].variants.base.amount, '170.2');
  assert.equal(savedSummary.sourceEnergyEstimates[0].variants.base.currency, 'USD');
  assert.equal(savedSummary.cases[0].variants.base.missingCategories.includes('energy'), true, 'source-derived energy stays distinct from entered cost assumptions');

  const missingReferenceHistory = saved.filter((_, index) => index !== 2);
  const missingReferenceReadback = await resolveMgoRouteCostScenarioComparisons(missingReferenceHistory, projectId, TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(missingReferenceReadback.comparisons, [], 'a price-bearing comparison cannot resolve after its source reference is removed');
  assert.ok(missingReferenceReadback.issues.some(issue => issue.status === 'invalid-price-reference'));
  await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend(missingReferenceHistory, projectId, input,
    TestOnlyAccountingPort, hashText, TestEconomicContracts), error => error.code === 'VALIDATION_FAILED');

  const wrongCurrency = structuredClone(input); wrongCurrency.currency = 'CAD';
  const currencySummary = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(wrongCurrency, 1, TestOnlyAccountingPort, hashText),
    TestOnlyAccountingPort, [reference]);
  assert.equal(currencySummary.sourceEnergyEstimates[0].variants.base.status, 'abstained');
  const unknownPeriod = structuredClone(input); unknownPeriod.cases[0].energyBenchmarkUse.periodApplicability = { status: 'unknown', rationale: '' };
  const periodSummary = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(unknownPeriod, 1, TestOnlyAccountingPort, hashText),
    TestOnlyAccountingPort, [reference]);
  assert.equal(periodSummary.sourceEnergyEstimates[0].variants.base.status, 'abstained');
  const zeroEnergy = structuredClone(input); zeroEnergy.cases[0].energyBenchmarkUse.assumedEnergyKwh.base.quantity = '0';
  const zeroSummary = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(zeroEnergy, 1, TestOnlyAccountingPort, hashText),
    TestOnlyAccountingPort, [reference]);
  assert.equal(zeroSummary.sourceEnergyEstimates[0].variants.base.status, 'abstained');
  const unsupportedUnit = structuredClone(input); unsupportedUnit.cases[0].energyBenchmarkUse.assumedEnergyKwh.base.unit = 'MWh';
  const unitSummary = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(unsupportedUnit, 1, TestOnlyAccountingPort, hashText),
    TestOnlyAccountingPort, [reference]);
  assert.equal(unitSummary.sourceEnergyEstimates[0].variants.base.status, 'abstained');

  const wrongBindingInput = structuredClone(input); wrongBindingInput.cases[0].energyBenchmarkUse.sourceReference.bindingSHA256 = '0'.repeat(64);
  const wrongBindingRecord = await sealMgoRouteCostScenarioComparison(wrongBindingInput, 2, TestOnlyAccountingPort, hashText);
  const wrongBindingReadback = await resolveMgoRouteCostScenarioComparisons([...saved.slice(0, 4), wrongBindingRecord], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(wrongBindingReadback.comparisons, [], 'valid comparison digest cannot authorize a stale source-reference hash');
  assert.ok(wrongBindingReadback.issues.some(issue => issue.status === 'invalid-price-reference'));
  await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend(saved.slice(0, 3), projectId, wrongBindingInput,
    TestOnlyAccountingPort, hashText, TestEconomicContracts), error => error.code === 'VALIDATION_FAILED');
  const alteredSourceHistory = [...saved.slice(0, 2), changedFact, saved[3]];
  const alteredSourceReadback = await resolveMgoRouteCostScenarioComparisons(alteredSourceHistory, projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(alteredSourceReadback.comparisons, [], 'source-template tampering withholds all price-bearing comparison output');
  assert.ok(alteredSourceReadback.issues.some(issue => issue.status === 'invalid-price-reference'));
  const otherProjectReference = await sealMgoEiaIndustrialPriceReference('project:other-eia-price', TestEconomicContracts, hashText);
  const crossProjectInput = structuredClone(input);
  crossProjectInput.cases[0].energyBenchmarkUse.sourceReference = { id: otherProjectReference.id, bindingSHA256: otherProjectReference.bindingSHA256 };
  const crossProjectComparison = await sealMgoRouteCostScenarioComparison(crossProjectInput, 1, TestOnlyAccountingPort, hashText);
  const crossProjectReadback = await resolveMgoRouteCostScenarioComparisons([...saved.slice(0, 2), otherProjectReference, crossProjectComparison], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(crossProjectReadback.comparisons, [], 'a valid source record bound to another project cannot be applied here');
  await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend([...saved.slice(0, 2), otherProjectReference], projectId, crossProjectInput,
    TestOnlyAccountingPort, hashText, TestEconomicContracts), error => error.code === 'VALIDATION_FAILED');
});

test('state EIA reference coexists with the national record and binds conditional accounting', async () => {
  // The schema port is deliberately restricted to the two reviewed EIA templates.
  const contracts = { validateProvenance(value) {
    return TestEconomicContracts.validateProvenance(value) || Boolean(value && value.origin === 'user_input'
      && value.extraction === 'manually_transcribed' && value.review === 'reviewed_source' && value.phaseMatch === 'unresolved'
      && Array.isArray(value.sources) && value.sources.length === 1
      && value.sources[0]?.id === mgoEiaMassachusettsPriceReferenceId
      && value.sources[0]?.snapshotHash === 'd29954ea7c8e80e5aa78b5808706c7351f282e200a3d7a1170d781eddf491bec'
      && value.methodId === 'eia:table-2-10-average-price' && Array.isArray(value.limitations));
  } };
  const projectId = 'project:eia-state-regression';
  const store = new ProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T14:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:eia-state', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, projectId, 'State price regression', initial);
  const readback = async () => (await resolveMgoEiaIndustrialPriceReferences(project.document.authoredRecords, projectId, contracts, hashText)).references;
  const port = (renderedProjectRevision, referenceId) => ({ renderedProjectId: projectId, renderedProjectRevision, referenceId,
    getState: () => project.state, getAuthoredRecords: () => project.document.authoredRecords,
    appendAuthoredRecords: (revision, records) => project.appendAuthoredRecords(revision, records),
    refreshReadback: readback, contracts, hashText, ensureActive: () => {} });
  const national = await saveMgoEiaIndustrialPriceReference(port(1, mgoEiaIndustrialPriceReferenceId));
  const state = await saveMgoEiaIndustrialPriceReference(port(2, mgoEiaMassachusettsPriceReferenceId));
  assert.equal(national.created, true); assert.equal(state.created, true);
  assert.equal(national.reference.value, '8.51');
  assert.equal(state.reference.value, '19.04'); assert.equal(state.reference.geography, 'Massachusetts');
  assert.equal(state.reference.dataPeriod, 'calendar year 2025'); assert.equal(state.reference.table, '2.10');
  assert.equal(state.reference.source.provenance.sources[0].snapshotHash, 'd29954ea7c8e80e5aa78b5808706c7351f282e200a3d7a1170d781eddf491bec');
  assert.equal(state.reference.uncertainty.status, 'unknown');
  assert.equal((await saveMgoEiaIndustrialPriceReference(port(3, mgoEiaMassachusettsPriceReferenceId))).created, false);
  assert.equal((await saveMgoEiaIndustrialPriceReference(port(3, mgoEiaIndustrialPriceReferenceId))).created, false);
  await assert.rejects(() => saveMgoEiaIndustrialPriceReference(port(2, mgoEiaMassachusettsPriceReferenceId)));
  const reopened = await store.open(projectId);
  assert.equal(reopened.project.revisions.at(-1).revision, 3);
  const records = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.deepEqual(records, [national.reference, state.reference]);
  assert.equal(await verifyMgoEiaIndustrialPriceReference(state.reference, contracts, hashText), true);
  const changed = structuredClone(state.reference); changed.value = '19.05';
  const { bindingSHA256: _oldBinding, ...changedBody } = changed;
  changed.bindingSHA256 = await hashText(canonicalPackJson(changedBody));
  assert.equal(await verifyMgoEiaIndustrialPriceReference(changed, contracts, hashText), false, 'resealing altered facts cannot authorize them');
  const duplicate = await resolveMgoEiaIndustrialPriceReferences([...records, state.reference], projectId, contracts, hashText);
  assert.deepEqual(duplicate.references, []); assert.ok(duplicate.issues.some(issue => issue.status === 'duplicate'));
  assert.deepEqual((await resolveMgoEiaIndustrialPriceReferences(records, 'project:other', contracts, hashText)).references, []);

  const batch = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const ref = value => ({ id: value.id, bindingSHA256: value.bindingSHA256 });
  const input = routeComparisonInput(ref(batch), ref(dolomite));
  input.projectId = projectId; input.currency = 'USD'; input.priceDate = '2025-12-31'; input.location = 'Synthetic scenario location';
  input.cases = input.cases.map((item, index) => ({ ...item, scenario: { ...item.scenario, costs: unknownEnergyCosts(item.scenario.costs) },
    energyBenchmarkUse: userEnergyUse(index === 0 ? national.reference : state.reference) }));
  // Existing native arithmetic is a separate basic accounting control. Schema and storage remain test-only.
  const arithmetic = new FinancialArithmetic();
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend([batch, dolomite, ...records], projectId, input, arithmetic, hashText, contracts);
  assert.equal(plan.created, true);
  const sealed = await sealMgoRouteCostScenarioComparison(input, 1, arithmetic, hashText);
  const summary = summarizeMgoRouteCostScenarioComparison(sealed, arithmetic, records);
  assert.equal(summary.sourceEnergyEstimates[0].variants.base.amount, '85.1');
  assert.equal(summary.sourceEnergyEstimates[1].variants.base.amount, '190.4');
  assert.equal(summary.sourceEnergyEstimates[1].variants.base.sourceReferenceId, mgoEiaMassachusettsPriceReferenceId);
  assert.equal(summary.financiallyRankable, false); assert.equal(summary.storedCostTotal, null); assert.ok(arithmetic.operations > 0);
  const wrong = structuredClone(input); wrong.cases[1].energyBenchmarkUse.sourceReference.bindingSHA256 = '0'.repeat(64);
  await assert.rejects(() => planVerifiedMgoRouteCostScenarioComparisonAppend([batch, dolomite, ...records], projectId, wrong, arithmetic, hashText, contracts),
    error => error.code === 'VALIDATION_FAILED');
  const missing = structuredClone(input); missing.cases[1].energyBenchmarkUse.periodApplicability = { status: 'unknown', rationale: '' };
  const abstained = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(missing, 1, arithmetic, hashText), arithmetic, records);
  assert.equal(abstained.sourceEnergyEstimates[1].variants.base.status, 'abstained');
});

const unknownInputMaterials = costs => ({ ...costs, 'input-materials': { low: { status: 'unknown', rationale: '' }, base: { status: 'unknown', rationale: '' }, high: { status: 'unknown', rationale: '' } } });
const materialPackUse = (reference, priceDate, location, counts = ['1', '2', '3'], overrides = {}) => ({
  sourceReference: { id: reference.id, bindingSHA256: reference.bindingSHA256 },
  productApplicability: { status: 'user-assumption', value: 'Hypothetical listed product used as this case input; not a grade claim.', rationale: 'Synthetic explicit applicability declaration for the wiring fixture.' },
  priceDateApplicability: { status: 'user-assumption', value: priceDate, rationale: 'Synthetic assumption that this mutable undated listing applies on the declared comparison date.' },
  locationApplicability: { status: 'user-assumption', value: location, rationale: 'Synthetic assumption that the U.S.-site listing applies to this declared case location.' },
  assumedPackCounts: Object.fromEntries(['low', 'base', 'high'].map((variant, index) => [variant, { status: 'user-assumption', count: counts[index], rationale: `Synthetic ${variant} whole-pack count; test only.` }])),
  ...overrides,
});

test('supplier catalogue reference and optional pack outlay preserve source identity, unknowns, and route-case boundaries', async () => {
  const projectId = 'project:fisher-supplier-reference';
  const batchII = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  const referencePlan = await planMgoSupplierCataloguePriceReferenceAppend([], projectId, hashText);
  assert.equal(referencePlan.created, true);
  const reference = referencePlan.record;
  assert.equal(reference.id, mgoSupplierCataloguePriceReferenceId);
  assert.equal(reference.listedPrice.amount, '163.20');
  assert.equal(reference.listedPrice.currency, 'USD');
  assert.equal(reference.pack.quantity, '250');
  assert.equal(reference.observationTimeUTC, null);
  assert.equal(reference.effectivePriceDate, null);
  assert.equal(reference.sourceClaims.titlePurity, '99.1%');
  assert.equal(reference.sourceClaims.descriptionPurity, '99%(KT)');
  assert.equal(reference.sourceClaims.purityBasis, null);
  assert.equal(await verifyMgoSupplierCataloguePriceReference(reference, hashText), true);
  const identicalPlan = await planMgoSupplierCataloguePriceReferenceAppend([reference], projectId, hashText);
  assert.equal(identicalPlan.created, false);
  assert.equal(JSON.stringify(identicalPlan.record), JSON.stringify(reference));

  const changed = structuredClone(reference); changed.listedPrice.amount = '163.21';
  changed.bindingSHA256 = await hashText(canonicalPackJson(Object.fromEntries(Object.entries(changed).filter(([key]) => key !== 'bindingSHA256'))));
  assert.equal(await verifyMgoSupplierCataloguePriceReference(changed, hashText), false, 'resealing a changed supplier fact cannot authorize it');
  const duplicateReadback = await resolveMgoSupplierCataloguePriceReferences([reference, reference], projectId, hashText);
  assert.deepEqual(duplicateReadback.references, []);
  assert.ok(duplicateReadback.issues.some(issue => issue.status === 'duplicate'));
  const otherProjectReference = await sealMgoSupplierCataloguePriceReference('project:other-fisher-source', hashText);
  const crossProjectReadback = await resolveMgoSupplierCataloguePriceReferences([otherProjectReference], projectId, hashText);
  assert.deepEqual(crossProjectReadback.references, []);
  assert.ok(crossProjectReadback.issues.some(issue => issue.status === 'inactive-project'));

  const routeReference = route => ({ id: route.id, bindingSHA256: route.bindingSHA256 });
  const input = routeComparisonInput(routeReference(batchII), routeReference(dolomite));
  input.projectId = projectId; input.currency = 'USD'; input.priceDate = '2026-12-14'; input.location = 'Edmonton, AB';
  input.cases = input.cases.map((item, index) => ({ ...item,
    scenario: { ...item.scenario, costs: unknownInputMaterials(item.scenario.costs) },
    materialPackBenchmarkUse: materialPackUse(reference, input.priceDate, input.location, index === 0 ? ['1', '2', '3'] : ['2', '3', '4']),
  }));
  const comparison = await sealMgoRouteCostScenarioComparison(input, 1, TestOnlyAccountingPort, hashText);
  const supplierOutlays = summarizeMgoRouteCostScenarioComparison(comparison, TestOnlyAccountingPort, [], [reference]);
  assert.equal(supplierOutlays.sourcePackOutlays[0].variants.low.amount, '163.2');
  assert.equal(supplierOutlays.sourcePackOutlays[0].variants.base.amount, '326.4');
  assert.equal(supplierOutlays.sourcePackOutlays[1].variants.base.amount, '489.6');
  assert.equal(supplierOutlays.sourcePackOutlays[0].variants.base.assumedPacks, '2');
  assert.equal(supplierOutlays.cases[0].variants.base.missingCategories.includes('input-materials'), true);
  assert.equal(supplierOutlays.storedCostTotal, null);
  assert.equal(supplierOutlays.storedCostPerAcceptedKg, null);
  assert.equal(supplierOutlays.financiallyRankable, false);
  const missingReference = await resolveMgoRouteCostScenarioComparisons([batchII, dolomite, comparison], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(missingReference.comparisons, [], 'a source-bearing case is not presented after its supplier reference is removed');
  assert.ok(missingReference.issues.some(issue => issue.status === 'invalid-supplier-price-reference'));
  const wrongBindingInput = structuredClone(input);
  wrongBindingInput.cases[0].materialPackBenchmarkUse.sourceReference.bindingSHA256 = '0'.repeat(64);
  const wrongBindingComparison = await sealMgoRouteCostScenarioComparison(wrongBindingInput, 1, TestOnlyAccountingPort, hashText);
  const wrongBindingReadback = await resolveMgoRouteCostScenarioComparisons([batchII, dolomite, reference, wrongBindingComparison], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(wrongBindingReadback.comparisons, [], 'a correctly sealed comparison cannot authorize a stale supplier-reference digest');
  assert.ok(wrongBindingReadback.issues.some(issue => issue.status === 'invalid-supplier-price-reference'));
  const alteredSourceReadback = await resolveMgoRouteCostScenarioComparisons([batchII, dolomite, changed, comparison], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(alteredSourceReadback.comparisons, [], 'resealed supplier-template tampering withholds active comparison output');
  const foreignUseInput = structuredClone(input);
  foreignUseInput.cases[0].materialPackBenchmarkUse.sourceReference = { id: otherProjectReference.id, bindingSHA256: otherProjectReference.bindingSHA256 };
  const foreignUseComparison = await sealMgoRouteCostScenarioComparison(foreignUseInput, 1, TestOnlyAccountingPort, hashText);
  const foreignUseReadback = await resolveMgoRouteCostScenarioComparisons([batchII, dolomite, otherProjectReference, foreignUseComparison], projectId,
    TestOnlyAccountingPort, hashText, TestEconomicContracts);
  assert.deepEqual(foreignUseReadback.comparisons, [], 'a valid supplier observation copied from another project stays inert and cannot be rebound');

  const unknownUseInput = structuredClone(input);
  unknownUseInput.cases[0].materialPackBenchmarkUse.productApplicability = { status: 'unknown', rationale: 'Feed suitability is not established.' };
  unknownUseInput.cases[0].materialPackBenchmarkUse.assumedPackCounts.base = { status: 'unknown', rationale: 'No quantity supplied.' };
  const unknownUse = await sealMgoRouteCostScenarioComparison(unknownUseInput, 1, TestOnlyAccountingPort, hashText);
  const unknownOutlays = summarizeMgoRouteCostScenarioComparison(unknownUse, TestOnlyAccountingPort, [], [reference]);
  assert.equal(unknownOutlays.sourcePackOutlays[0].variants.low.status, 'abstained');
  assert.equal(unknownOutlays.sourcePackOutlays[0].variants.base.status, 'abstained');

  const fraction = structuredClone(input); fraction.cases[0].materialPackBenchmarkUse.assumedPackCounts.base.count = '1.5';
  await assert.rejects(() => sealMgoRouteCostScenarioComparison(fraction, 1, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  const zero = structuredClone(input); zero.cases[0].materialPackBenchmarkUse.assumedPackCounts.base.count = '0';
  await assert.rejects(() => sealMgoRouteCostScenarioComparison(zero, 1, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  const reversed = structuredClone(input); reversed.cases[0].materialPackBenchmarkUse.assumedPackCounts = Object.fromEntries([
    ['low', { status: 'user-assumption', count: '3', rationale: 'test' }], ['base', { status: 'user-assumption', count: '2', rationale: 'test' }], ['high', { status: 'user-assumption', count: '4', rationale: 'test' }],
  ]);
  await assert.rejects(() => sealMgoRouteCostScenarioComparison(reversed, 1, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  const overlap = structuredClone(input); overlap.cases[0].scenario.costs['input-materials'].base = costAssumption('2');
  await assert.rejects(() => sealMgoRouteCostScenarioComparison(overlap, 1, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');
  const nonUsd = structuredClone(input); nonUsd.currency = 'CAD';
  const nonUsdSummary = summarizeMgoRouteCostScenarioComparison(await sealMgoRouteCostScenarioComparison(nonUsd, 1, TestOnlyAccountingPort, hashText), TestOnlyAccountingPort, [], [reference]);
  assert.equal(nonUsdSummary.sourcePackOutlays[0].variants.base.status, 'abstained');
  const mismatchDate = structuredClone(input); mismatchDate.cases[0].materialPackBenchmarkUse.priceDateApplicability.value = '2026-12-13';
  await assert.rejects(() => sealMgoRouteCostScenarioComparison(mismatchDate, 1, TestOnlyAccountingPort, hashText), error => error.code === 'VALIDATION_FAILED');

  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash: hashText, timestamp: () => '2026-12-14T20:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: `document:${projectId}`, revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, projectId, 'Supplier reference save test', initial);
  const makePort = (renderedRevision, overrides = {}) => ({
    renderedProjectId: projectId, renderedProjectRevision: renderedRevision, getState: () => project.state,
    getAuthoredRecords: () => project.document.authoredRecords,
    appendAuthoredRecords: (expectedRevision, additions) => project.appendAuthoredRecords(expectedRevision, additions),
    refreshReadback: async () => (await resolveMgoSupplierCataloguePriceReferences(project.document.authoredRecords, project.state.project.id, hashText)).references,
    hashText, ensureActive: () => {}, ...overrides,
  });
  const first = await saveMgoSupplierCataloguePriceReference(makePort(1));
  assert.equal(first.created, true); assert.equal(first.state.project.revision, 2);
  const exactSaved = project.document.authoredRecords.find(value => value.kind === mgoSupplierCataloguePriceReferenceKind);
  assert.ok(exactSaved);
  const second = await saveMgoSupplierCataloguePriceReference(makePort(2));
  assert.equal(second.created, false); assert.equal(second.state.project.revision, 2);
  await assert.rejects(() => saveMgoSupplierCataloguePriceReference(makePort(1)), error => error.code === 'VALIDATION_FAILED');
  assert.equal(JSON.stringify(project.document.authoredRecords.find(value => value.kind === mgoSupplierCataloguePriceReferenceKind)), JSON.stringify(exactSaved));
  const reopened = await store.open(projectId);
  assert.equal(reopened.project.revisions.at(-1).document.authoredRecords.filter(value => value.kind === mgoSupplierCataloguePriceReferenceKind).length, 1);

  const switchedProjectId = 'project:fisher-postcommit-context-switch';
  const switchedInitial = { ...initial, source: { ...initial.source, documentId: `document:${switchedProjectId}` }, authoredRecords: [] };
  const switchedProject = await WorkbenchProjectSession.open(store, switchedProjectId, 'Supplier postcommit context test', switchedInitial);
  let active = true, appendCompleted = false;
  const switchedResult = await saveMgoSupplierCataloguePriceReference({
    renderedProjectId: switchedProjectId, renderedProjectRevision: 1, getState: () => switchedProject.state,
    getAuthoredRecords: () => switchedProject.document.authoredRecords,
    appendAuthoredRecords: async (expectedRevision, additions) => {
      const result = await switchedProject.appendAuthoredRecords(expectedRevision, additions);
      if (additions.some(value => value.kind === mgoSupplierCataloguePriceReferenceKind)) { appendCompleted = true; active = false; }
      return result;
    },
    refreshReadback: async () => (await resolveMgoSupplierCataloguePriceReferences(switchedProject.document.authoredRecords, switchedProjectId, hashText)).references,
    hashText, ensureActive: () => { if (!active) throw Object.assign(new Error('inactive before append'), { code: 'REVISION_CONFLICT' }); },
  });
  assert.equal(appendCompleted, true);
  assert.equal(switchedResult.created, true);
  assert.equal(switchedResult.state.project.revision, 2);
  assert.match(mgoSupplierPriceReferenceSaveContextNotice(switchedProjectId, switchedResult.state.project.revision, !active),
    /save completed in project project:fisher-postcommit-context-switch at revision 2/u);
  assert.equal((await store.open(switchedProjectId)).project.revisions.at(-1).document.authoredRecords.filter(value => value.kind === mgoSupplierCataloguePriceReferenceKind).length, 1);
});
