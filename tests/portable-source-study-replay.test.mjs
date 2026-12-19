import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CatalogueRegistry } from '../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../apps/headless/src/shared-material-study-session.ts';
import { replayPortableSourceStudy } from '../apps/headless/src/portable-source-study-replay.ts';
import { createNominalMgoCalcinationDraft } from '../apps/headless/src/mgo-nominal-calcination-draft.ts';
import { saveMgoProcessFlowInput } from '../apps/headless/src/mgo-process-flow-save.ts';
import { resolveMgoProcessFlowInputs } from '../packages/data/src/mgo-process-flow-reference.ts';
import { buildStudyProcessReferenceLink, resolveStudyProcessReferenceLinks } from '../packages/data/src/study-process-reference-link.ts';
import { applyCostForm, basisFields, createCostDraft, nonEnergyCategories, variants } from '../apps/web/owned-workbench/cost-draft.mjs';
import {
  buildMgoCostWorksheet, mgoCostCategories, mgoRouteReferenceId, mgoDolomiteRouteReferenceId, mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId,
  sealMgoLiteratureRouteReference, sealMgoEiaIndustrialPriceReference, planVerifiedMgoRouteCostScenarioComparisonAppend,
  sealMgoRouteCostScenarioComparison, verifyMgoRouteCostScenarioComparisonHistory,
} from '../packages/data/src/mgo-process-reference.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => digest(Buffer.from(text, 'utf8'));
const services = { hash, timestamp: () => '2026-12-18T00:00:00.000Z' };
const pack = { id: 'crystal:real:curated-v1',
  version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';

async function openCatalogue() {
  const manifest = JSON.parse(await readFile(resolve(root, 'scripts/owned-workbench-manifest.json'), 'utf8'));
  const assets = new Map(manifest.assets.map(asset => [
    '/crystal-developer/data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length), asset,
  ]));
  const origin = 'https://crystal.invalid';
  const baseURL = origin + '/crystal-developer/data-packs/packs/real_' + pack.version + '/';
  const registry = new CatalogueRegistry(origin, { 'jarvis-curated@1': { ...pack, baseURL, manifestPath: 'manifest.json' } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const parsed = new URL(url), asset = assets.get(parsed.pathname);
      assert.ok(parsed.origin === origin && !parsed.search && !parsed.hash && asset);
      const bytes = await readFile(resolve(root, asset.path));
      assert.ok(bytes.length <= maxBytes);
      assert.equal(digest(bytes), asset.sha256);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    },
    sha256: async bytes => digest(bytes), hashText: hash, now: () => performance.now(),
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
    referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
  }, ownedCatalogueContracts);
  return registry.open('jarvis-curated@1', {
    budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 },
  });
}

async function fixture(withFlow = false) {
  const catalogue = await openCatalogue(), id = 'project:portable-replay', inputs = {};
  const document = { source: { documentId: 'document:portable', revision: 1, source: '', hash: await hash('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, services);
  const session = await WorkbenchProjectSession.open(store, id, 'Portable test', document);
  const study = new SharedMaterialStudySession(session, async () => catalogue, hash, () => {});
  const savedStudy = await study.saveSharedMaterialStudy({ phaseId, structureId, requestedConditions: {} }, session.state.project.revision);
  const routes = await Promise.all([mgoRouteReferenceId, mgoDolomiteRouteReferenceId].map(key => sealMgoLiteratureRouteReference(hash, key)));
  const prices = await Promise.all([mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId]
    .map(key => sealMgoEiaIndustrialPriceReference(id, ownedCatalogueContracts, hash, key)));
  await session.appendAuthoredRecords(session.state.project.revision, [...routes, ...prices]);
  const fields = { currency: 'USD', priceDate: '2025-12-31', location: 'Synthetic location', rationale: 'Synthetic study only.' };
  for (const [index, prefix] of ['a.', 'b.'].entries()) {
    const put = (key, value) => { fields[prefix + key] = value; };
    for (const [key] of basisFields) {
      put('basis.' + key, key === 'batchInputQuantity' ? '1' : 'Synthetic ' + key);
      put('basis.' + key + '.reason', 'Synthetic basis.');
    }
    put('annual.status', 'one-off'); put('annual.reason', 'Synthetic one-off.');
    put('output', index ? '20' : '10'); put('output.reason', 'Synthetic output.');
    put('capital', 'Per batch'); put('capital.reason', 'Synthetic allocation.');
    put('mapping.cents', '100'); put('mapping.reason', 'Synthetic USD mapping.');
    put('period', 'Hypothetical period'); put('period.reason', 'Synthetic applicability.');
    put('location', 'Hypothetical location'); put('location.reason', 'Synthetic applicability.');
    for (const variant of variants) put('energy.' + variant, '1000');
    put('energy.reason', 'Synthetic kWh.');
    nonEnergyCategories.forEach((category, categoryIndex) => {
      for (const variant of variants) put('cost.' + category + '.' + variant, String((categoryIndex + index + 1) * 10));
      put('cost.' + category + '.reason', 'Synthetic amount.');
    });
  }
  const money = new FinancialArithmetic();
  const input = applyCostForm(createCostDraft(id, routes.map((route, index) => ({ route, price: prices[index] }))), fields);
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend(session.document.authoredRecords, id, input, money, hash, ownedCatalogueContracts);
  const comparison = await sealMgoRouteCostScenarioComparison(input, plan.record.version, money, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [comparison]);
  let flow;
  if (withFlow) {
    const route = routes[0], getRoutes = () => routes;
    const draft = createNominalMgoCalcinationDraft({ id: 'portable-flow', feedMol: '2', requestedMol: '2',
      minimumPurity: '0', conversion: '1', recovery: '', acceptance: '', purity: '1',
      note: 'Synthetic conditional input only; no measured performance.', acknowledged: true });
    const saved = await saveMgoProcessFlowInput({ renderedProjectId: id, renderedProjectRevision: session.state.project.revision,
      routeId: route.id, routeBindingSHA256: route.bindingSHA256, draft, getState: () => session.state,
      getAuthoredRecords: () => session.document.authoredRecords, getRoutes,
      appendAuthoredRecords: (revision, additions) => session.appendAuthoredRecords(revision, additions),
      refreshReadback: async () => (await resolveMgoProcessFlowInputs(session.document.authoredRecords, id, routes, hash)).inputs,
      hashText: hash, ensureActive: () => assert.equal(session.state.project.id, id) });
    flow = saved.record;
  }
  return { catalogue, id, backend, store, session, savedStudy: savedStudy.record, routes, prices, comparison, flow };
}

async function changeDocument(text, change) {
  const envelope = JSON.parse(text), revision = envelope.revisions.at(-1);
  await change(revision.document, envelope);
  revision.hash = await hash(JSON.stringify(revision.document));
  return JSON.stringify(envelope);
}

test('distinct documentary links retain separate source identities on portable reopen', async () => {
  const f = await fixture(), study = new SharedMaterialStudySession(f.session, async () => f.catalogue, hash, () => {});
  const second = await study.saveSharedMaterialStudy({ phaseId: phaseId.replace('JVASP-116', 'JVASP-34228'),
    structureId: structureId.replace('JVASP-116', 'JVASP-34228'), requestedConditions: { temperature: { value: 300, unit: 'K' } } }, f.session.state.project.revision);
  const worksheet = buildMgoCostWorksheet({ currency: null, priceDate: null, location: null,
    batchCostAssumptions: Object.fromEntries(mgoCostCategories.map(category => [category, null])) }, 1, '', new FinancialArithmetic());
  const links = await Promise.all([f.savedStudy, second.record].map(record => buildStudyProcessReferenceLink(f.id, record, f.routes[0], worksheet, hash)));
  await f.session.appendAuthoredRecords(f.session.state.project.revision, [worksheet, ...links]);
  const before = await f.session.export(), replay = text => replayPortableSourceStudy(text, f.catalogue, hash);
  const result = await replay(before);
  assert.deepEqual(result.documentaryLinks, links);
  assert.notEqual(links[0].study.phaseId, links[1].study.phaseId);
  assert.equal(result.documentaryLinks.every(link => link.physicalJoin === 'not-admitted'), true);
  const bad = structuredClone(links[1]); bad.projectId = 'project:other'; delete bad.bindingSHA256;
  bad.bindingSHA256 = await hash(canonicalPackJson(bad));
  const read = await resolveStudyProcessReferenceLinks([links[0], bad], f.id, result.studies, result.routes, result.worksheets, hash);
  assert.deepEqual(read.links, [links[0]]); assert.equal(read.issues.length, 1);
  const duplicate = await resolveStudyProcessReferenceLinks([...links, links[1]], f.id, result.studies, result.routes, result.worksheets, hash);
  assert.deepEqual(duplicate.links, [links[0]]); assert.equal(duplicate.issues.length, 2);
  await assert.rejects(() => changeDocument(before, doc => {
    const index = doc.authoredRecords.findIndex(row => row.id === links[1].id); doc.authoredRecords[index] = bad;
  }).then(replay));
  await assert.rejects(() => changeDocument(before, doc => { doc.authoredRecords.push(links[1]); }).then(replay));
  assert.equal(await f.session.export(), before); assert.equal(await f.backend.get(f.id), before);
});

test('documentary study route and worksheet links survive read-only portable replay', async () => {
  const f = await fixture(), money = new FinancialArithmetic();
  const worksheet = buildMgoCostWorksheet({ currency: null, priceDate: null, location: null,
    batchCostAssumptions: Object.fromEntries(mgoCostCategories.map(category => [category, null])) }, 1, '', money);
  const link = await buildStudyProcessReferenceLink(f.id, f.savedStudy, f.routes[0], worksheet, hash);
  await f.session.appendAuthoredRecords(f.session.state.project.revision, [worksheet, link]);
  const before = await f.session.export(), replay = text => replayPortableSourceStudy(text, f.catalogue, hash);
  const result = await replay(before);
  assert.deepEqual(result.documentaryLinks, [link]); assert.deepEqual(result.worksheets, [worksheet]);
  assert.equal(result.documentaryLinks[0].physicalJoin, 'not-admitted');
  assert.equal(result.worksheets[0].result.costPerAcceptedKg, null);
  assert.equal(result.worksheets[0].result.financiallyRankable, false);
  const reseal = async value => { delete value.bindingSHA256; value.bindingSHA256 = await hash(canonicalPackJson(value)); };
  for (const change of [
    async doc => { const value = doc.authoredRecords.find(row => row.kind === 'study-process-reference-link'); value.projectId = 'project:other'; await reseal(value); },
    async doc => { const value = doc.authoredRecords.find(row => row.kind === 'study-process-reference-link'); value.worksheet.bindingSHA256 = '0'.repeat(64); await reseal(value); },
    doc => { doc.authoredRecords = doc.authoredRecords.filter(row => row.kind !== 'mgo-process-cost-worksheet'); },
    doc => { doc.authoredRecords.push(structuredClone(link)); },
    doc => { doc.authoredRecords.find(row => row.kind === 'mgo-process-cost-worksheet').routeReferenceId = f.routes[1].id; },
  ]) await assert.rejects(() => changeDocument(before, change).then(replay));
  const imported = await f.store.import(before, 'project:documentary-import');
  await assert.rejects(() => replay(JSON.stringify(imported.project)));
  assert.equal(await f.session.export(), before); assert.equal(await f.backend.get(f.id), before);
});

test('replay revalidates real source and original-context conditional cost without writing', async () => {
  const f = await fixture(), before = await f.session.export(), revision = f.session.state.project.revision;
  const result = await replayPortableSourceStudy(before, f.catalogue, hash);
  assert.equal(result.originalProjectId, f.id); assert.equal(result.revision, revision);
  assert.equal(result.studies[0].bindingSHA256, f.savedStudy.bindingSHA256);
  assert.equal(result.studies[0].material.structureId, structureId);
  assert.equal(result.studies[0].material.measuredSpecimen.status, 'unknown');
  assert.deepEqual(result.routes.map(row => row.bindingSHA256).sort(), f.routes.map(row => row.bindingSHA256).sort());
  assert.deepEqual(result.prices.map(row => row.bindingSHA256).sort(), f.prices.map(row => row.bindingSHA256).sort());
  assert.equal(result.comparisons[0].bindingSHA256, f.comparison.bindingSHA256);
  const summary = result.summaries[0].summary, base = summary.conditionalEnergyCostProjections.find(row => row.variant === 'base');
  assert.deepEqual(base.cases.map(row => row.conditionalBatchAmount), ['295.1', '460.4']);
  assert.deepEqual(base.cases.map(row => row.comparisonAmount), ['29.51', '23.02']);
  assert.equal(base.differenceBMinusA, '-6.49');
  assert.equal(summary.storedCostTotal, null); assert.equal(summary.financiallyRankable, false);
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
  assert.equal(f.session.state.project.revision, revision);
});

test('replay rejects rehashed source changes, stale pins, duplicates and unsupported records', async () => {
  const f = await fixture(), before = await f.session.export();
  const replay = text => replayPortableSourceStudy(text, f.catalogue, hash);
  await assert.rejects(() => replay('{'));
  await assert.rejects(() => replay('x'.repeat(8 * 1024 * 1024 + 1)));
  const changed = await changeDocument(before, async doc => {
    const study = doc.authoredRecords.find(row => row.kind === 'shared-material-study');
    study.material.formulaLabel = 'Not the registered source';
    delete study.bindingSHA256;
    study.bindingSHA256 = await hash(canonicalPackJson(study));
  });
  await assert.rejects(() => replay(changed));
  for (const change of [
    doc => { doc.packs[0].manifestSHA256 = '0'.repeat(64); },
    doc => { doc.authoredRecords.push(structuredClone(doc.authoredRecords.find(row => row.kind === 'shared-material-study'))); },
    doc => { doc.authoredRecords.push({ kind: 'unsupported-record' }); },
    doc => { doc.authoredRecords.find(row => row.kind === 'mgo-route-cost-scenario-comparison').bindingSHA256 = '0'.repeat(64); },
  ]) await assert.rejects(() => changeDocument(before, change).then(replay));
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
});

test('ordinary import keeps a new identity and leaves original cost bindings inactive', async () => {
  const f = await fixture(), before = await f.session.export(), newId = 'project:portable-import';
  const validated = await validatePortableProject(before, { ...services, contracts: f.store.services.contracts });
  assert.equal(validated.id, f.id);
  assert.ok(Object.isFrozen(validated.revisions.at(-1).document.authoredRecords));
  assert.equal(await f.backend.get(newId), undefined);
  const imported = await f.store.import(before, newId);
  assert.equal(imported.project.id, newId);
  const read = await verifyMgoRouteCostScenarioComparisonHistory(imported.project.revisions.at(-1).document.authoredRecords,
    newId, new FinancialArithmetic(), hash, ownedCatalogueContracts);
  assert.equal(read.valid, true); assert.equal(read.summaries.length, 0);
  assert.ok(read.issues.some(issue => issue.status === 'inactive-project'));
  assert.equal(await f.session.export(), before);
  await assert.rejects(() => replayPortableSourceStudy(JSON.stringify(imported.project), f.catalogue, hash));
});

test('combined portable source, cost and process declarations replay without assessment or writes', async () => {
  const f = await fixture(true), before = await f.session.export(), revision = f.session.state.project.revision;
  const result = await replayPortableSourceStudy(before, f.catalogue, hash);
  assert.equal(result.scope, 'source-study-conditional-cost-and-flow-inputs');
  assert.equal(result.originalProjectId, f.id);
  assert.equal(result.studies[0].bindingSHA256, f.savedStudy.bindingSHA256);
  assert.equal(result.comparisons[0].bindingSHA256, f.comparison.bindingSHA256);
  assert.equal(result.summaries[0].summary.conditionalEnergyCostProjections.find(row => row.variant === 'base').differenceBMinusA, '-6.49');
  assert.equal(result.flowInputs.length, 1);
  assert.deepEqual(result.flowInputs[0], f.flow);
  assert.equal(result.flowInputs[0].routeReference.bindingSHA256, f.routes[0].bindingSHA256);
  assert.equal(result.flowInputs[0].scenario.operations[0].recipe.steps[0].fractions.recovery.status, 'unknown');
  assert.equal(Object.hasOwn(result.flowInputs[0], 'result'), false);
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
  assert.equal(f.session.state.project.revision, revision);
  // Optional explicit test artifact for a browser file-picker acceptance check.
  if (process.env.CRYSTAL_PORTABLE_FLOW_FIXTURE) {
    await writeFile(process.env.CRYSTAL_PORTABLE_FLOW_FIXTURE, before, { flag: 'wx', encoding: 'utf8' });
  }
  const imported = await f.store.import(before, 'project:flow-import');
  const read = await resolveMgoProcessFlowInputs(imported.project.revisions.at(-1).document.authoredRecords,
    imported.project.id, result.routes, hash);
  assert.equal(read.inputs.length, 0);
  assert.ok(read.issues.some(issue => String(issue.reason).includes('another project')));
  await assert.rejects(() => replayPortableSourceStudy(JSON.stringify(imported.project), f.catalogue, hash));
  assert.equal(await f.backend.get(f.id), before);
});

test('portable flow tampering, wrong project, stale route and duplicate identities fail closed', async () => {
  const f = await fixture(true), before = await f.session.export();
  const replay = text => replayPortableSourceStudy(text, f.catalogue, hash);
  const reseal = async record => {
    delete record.bindingSHA256;
    record.bindingSHA256 = await hash(canonicalPackJson(record));
  };
  for (const change of [
    doc => { doc.authoredRecords.find(row => row.kind === 'mgo-process-flow-input').scenario.stocks[0].offered.value = '3'; },
    async doc => { const flow = doc.authoredRecords.find(row => row.kind === 'mgo-process-flow-input');
      flow.projectId = 'project:other'; await reseal(flow); },
    async doc => { const flow = doc.authoredRecords.find(row => row.kind === 'mgo-process-flow-input');
      flow.routeReference.bindingSHA256 = '0'.repeat(64); await reseal(flow); },
    doc => { doc.authoredRecords.push(structuredClone(doc.authoredRecords.find(row => row.kind === 'mgo-process-flow-input'))); },
  ]) await assert.rejects(() => changeDocument(before, change).then(replay));
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
});
