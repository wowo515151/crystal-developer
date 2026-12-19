import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const generated = generateNativeContracts();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-reference-native-'));
const validatorPath = path.join(temporary, 'validators.mjs');
writeFileSync(validatorPath, generated['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const graph = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const url = new URL(specifier, context.parentURL);
    if (url.protocol !== 'file:') throw Error('Non-file import held');
    const target = path.resolve(fileURLToPath(url));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validatorPath).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    if (target === validatorPath) assert.equal(sha(readFileSync(target)), sha(generated['packages/contracts/generated/validators.mjs']));
    else {
      if (!target.startsWith(root + path.sep)) throw Error('Outside owned load: ' + target);
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validatorPath); rmdirSync(temporary); });
const local = file => import(pathToFileURL(path.join(root, file)).href);
const read = file => readFileSync(path.join(root, file));
const json = file => JSON.parse(read(file));
const hash = async text => sha(text);
const number = text => {
  const [n, d = '1'] = String(text).split('/');
  return Number(n) / Number(d);
};

test('literal section 07 uses native route-owned costs and writes the synthetic reference artifacts', async () => {
  const [{ CatalogueRegistry }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { createR1NativeRun }, { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget }, { evaluateMaterialFlow }] = await Promise.all([
    local('packages/data/src/catalogue.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'), local('packages/core/src/material-flow.ts'),
  ]);
  const metadata = json('tests/contracts/r1-reference.json');
  // Git's canonical LF bytes are the historical script pin; Windows may check out CRLF.
  const source = read('tests/contracts/r1-reference.ts').toString('utf8').replaceAll('\r\n', '\n');
  assert.equal(sha(source), metadata.scriptSha256);
  const published = json('packages/data/published-packs.json').packs.find(p => p.content === 'synthetic');
  const prefix = 'apps/web/public/data-packs/' + published.basePath;
  const manifestBytes = read(prefix + published.manifestPath);
  assert.equal(sha(manifestBytes), published.manifestSHA256);
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.content, 'synthetic');
  const allowed = new Set([published.manifestPath, ...manifest.shards.map(s => s.path)]);
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const createRational = () => new RationalArithmetic(), createMoney = () => new FinancialArithmetic();
  const now = () => performance.now(), yieldControl = () => new Promise(resolve => setTimeout(resolve, 0));
  const createEconomics = () => new EconomicsEngine(ownedCatalogueContracts);
  const catalogues = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': { id: published.id, version: published.version,
    manifestSHA256: published.manifestSHA256, manifestPath: published.manifestPath, baseURL } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const relative = url.slice(baseURL.length);
      assert.ok(allowed.has(relative));
      const bytes = read(prefix + relative); assert.ok(bytes.length <= maxBytes);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    }, sha256: async bytes => sha(bytes), hashText: hash, now, yieldControl, createArithmetic: createRational,
    createMoney, referenceAudit: { createEconomics },
  }, ownedCatalogueContracts);
  const catalogue = await catalogues.open('tutorial-solid-state@1');
  const studies = catalogue.studies();
  assert.equal(studies.length, 2);
  const unknownEnergy = structuredClone(studies[0].costScenario);
  unknownEnergy.id = 'cost-scenario:synthetic:unknown-energy';
  unknownEnergy.categories = unknownEnergy.categories.map(category => category.category === 'energy'
    ? { category: 'energy', status: 'unknown', reasons: ['No energy usage or price supplied in this hypothetical case'] } : category);
  const inputs = { costScenarios: { baseline: studies[0].costScenario, unknownEnergy } };
  const input = { revision: 1, schemaId: 'inputs:r1-cost-scenarios', schemaVersion: '1.0.0',
    schemaHash: sha('first-party-native-reference-input'), inputs, hash: sha(JSON.stringify(inputs)) };
  const sourceSnapshot = { documentId: 'document:reference', revision: 1, source, hash: sha(source) };
  const store = new ArtifactStore({ projectId: 'project:native-reference', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => true });
  const runId = 'run:native-reference', token = capabilityToken();
  const native = createR1NativeRun({ runId, source: sourceSnapshot, input, budget: defaultRunBudget, store,
    signal: new AbortController().signal, services: { catalogues, contracts: ownedCatalogueContracts, Decimal: undefined,
      createRational, createMoney, createEconomics, now, yieldControl, hashText: hash },
    emitLog: () => { throw Error('Unexpected logging'); } });
  const broker = native.createBroker(token), calls = [], responses = new Map();
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) {
      if (signal.aborted) throw Error('Cancelled transport');
      calls.push(request.method);
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => {
        if (response.ok) responses.set(request.method, JSON.parse(JSON.stringify(response.value)));
        complete(JSON.parse(JSON.stringify(response)));
      });
    } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const sdk = factory(() => 0, JSON.stringify(inputs), JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    assert.equal(invalid, false);
    return JSON.stringify(await bridge.start(name, JSON.parse(payload)).promise);
  });
  realm.sdk = sdk;
  const stripped = stripTypeScriptTypes(source, { mode: 'strip' });
  assert.equal((stripped.match(/export default async function main/g) ?? []).length, 1);
  const executable = stripped.replace('export default async function main', 'async function main');
  await runInContext(executable + '\nmain(sdk)', realm, { timeout: 1000 });
  // An explicitly missing cost category stays unknown, not a zero charge.
  const guestJson = runInContext('JSON.parse', realm, { timeout: 1000 });
  const missingScenario = await sdk.inputs.costScenario('unknownEnergy');
  const missingEvaluations = await sdk.cost.evaluate(guestJson(JSON.stringify({
    routes: responses.get('synthesis.plan').routes, scenario: missingScenario, missingInputs: 'separate',
  })));
  const missingPage = await sdk.results.page(missingEvaluations, guestJson('{"offset":0,"limit":10}'));
  assert.equal(missingPage.rows.length, 2);
  assert.ok(missingPage.rows.every(row => row.cost.perKgAccepted.status === 'unknown'
    && row.cost.missing.some(reason => reason.startsWith('energy:'))));
  // CD-035: a hypothetical scale change replans quantities, rather than
  // multiplying a stale cost. Tutorial assumptions remain synthetic.
  const sensitivityRequest = { routes: responses.get('synthesis.plan').routes,
    scenario: responses.get('inputs.costScenario'), mode: 'one-factor', missingInputs: 'separate',
    variants: [{ id: 'variant:double-scale', kind: 'scale', value: '2' }] };
  const sensitivity = await sdk.cost.sensitivity(guestJson(JSON.stringify(sensitivityRequest)));
  const sensitivityPage = await sdk.results.page(sensitivity.rows, guestJson('{"offset":0,"limit":10}'));
  const sensitivityEvidence = [];
  assert.equal(sensitivityPage.rows.length, 2);
  for (const row of sensitivityPage.rows) {
    const study = studies.find(s => s.specimenId === row.specimenId); assert.ok(study);
    const operation = study.costFlow.operations[0], step = operation.recipe.steps[0];
    const stock = study.costScenario.stockPrices[0];
    const rate = study.costScenario.categories.find(c => c.category === 'equipment').rates.find(r => r.operationId === operation.id);
    const feed = number(operation.feeds[0].amount.value), recovery = number(step.fractions.recovery.value);
    const acceptedKg = 2 * feed * number(study.context.molarMasses[0].value) * recovery;
    assert.ok(Math.abs(number(row.cost.acceptedMassKg.value) - acceptedKg) <= 1e-12);
    assert.ok(row.cost.proof.actualFlowEvaluations >= 4);
    assert.equal(row.flowChecks.balance.status, 'pass');
    assert.equal(row.scenarioId, 'variant:double-scale');
    // A changed target does not establish a complete cost when the actual
    // projected flow still has missing inputs.
    assert.equal(row.cost.perKgAccepted.status, 'unknown');
    assert.ok(row.cost.missing.length > 0);
    assert.ok(rate && stock);
    sensitivityEvidence.push({ kind: 'scale', specimenId: row.specimenId, expectedAcceptedKg: acceptedKg,
      acceptedMassKg: row.cost.acceptedMassKg, perKgAccepted: row.cost.perKgAccepted,
      missing: row.cost.missing, actualFlowEvaluations: row.cost.proof.actualFlowEvaluations });
  }
  const duplicate = await bridge.start('cost.sensitivity', [{ ...sensitivityRequest,
    variants: [...sensitivityRequest.variants, ...sensitivityRequest.variants] }]).promise;
  assert.equal(duplicate.ok, false); assert.equal(duplicate.error.code, 'VALIDATION_FAILED');
  // Independently check the physical recovery case on each exact tutorial
  // operation. Halving recovery doubles required feed for the same output.
  const economics = new EconomicsEngine(ownedCatalogueContracts);
  for (const study of studies) {
    const operation = study.costFlow.operations[0], step = operation.recipe.steps[0];
    const recovery = number(step.fractions.recovery.value), feed = number(operation.feeds[0].amount.value);
    const stock = study.costScenario.stockPrices[0];
    const context = { ...study.context, reactionRecords: new Map(study.context.reactionRecords) };
    const result = await economics.vary(study.costScenario, study.costFlow, context, {
      id: 'variant:half-recovery', kind: 'recovery', operationId: operation.id, value: String(recovery / 2),
    });
    assert.equal(result.flow.checks.balance.status, 'pass');
    assert.ok(result.actualFlowEvaluations >= 4);
    assert.ok(Math.abs(number(result.acceptedMassKg.value) - feed * number(study.context.molarMasses[0].value) * recovery) <= 1e-12);
    assert.ok(Math.abs(number(result.consumedMaterialValue.value) - 2 * feed * number(stock.replacement.value)) <= 1e-12);
    assert.ok(Math.abs(number(result.projectedFlow.operations[0].extent.value) - 2 * number(operation.extent.value)) <= 1e-12);
    assert.equal(result.costPerKgAccepted.status, 'known');
    const rate = study.costScenario.categories.find(c => c.category === 'equipment').rates.find(r => r.operationId === operation.id);
    const operating = study.costScenario.operatingModels.find(model => model.operationId === operation.id);
    const elapsedFactor = operating.elapsed === 'fixed-per-batch' ? 1 : 2;
    const expectedCost = 2 * feed * number(stock.replacement.value)
      + number(step.elapsedSeconds.value) * elapsedFactor * number(rate.quote.value);
    assert.ok(Math.abs(number(result.batchCost.value) - expectedCost) <= 1e-12);
    assert.ok(Math.abs(number(result.costPerKgAccepted.value) - expectedCost / number(result.acceptedMassKg.value)) <= 1e-12);
    sensitivityEvidence.push({ kind: 'recovery', specimenId: study.specimenId, expectedCost,
      acceptedMassKg: result.acceptedMassKg, batchCost: result.batchCost,
      perKgAccepted: result.costPerKgAccepted, actualFlowEvaluations: result.actualFlowEvaluations });
  }
  if (process.env.CRYSTAL_NATIVE_SENSITIVITY_EVIDENCE === '1') console.log('NATIVE_SENSITIVITY_EVIDENCE ' + JSON.stringify(sensitivityEvidence));
  // Counterfactual core-only check. This altered flow is never issued as a route.
  const incompleteFlow = structuredClone(studies[0].costFlow);
  const fractions = incompleteFlow.operations[0].recipe.steps[0].fractions;
  fractions.recovery = { status: 'unknown', reasons: ['Recovery not supplied'] };
  fractions.acceptance = { status: 'unknown', reasons: ['Accepted quality fraction not supplied'] };
  const context = { ...studies[0].context, reactionRecords: new Map(studies[0].context.reactionRecords) };
  const incomplete = evaluateMaterialFlow(incompleteFlow, ownedCatalogueContracts, createRational(), context);
  assert.equal(incomplete.checks.balance.status, 'unknown');
  assert.equal(incomplete.checks.productQuality.status, 'unknown');
  assert.equal(incomplete.targets[0].acceptedMass, null);
  // Only issued route collections and scenario tokens have native authority.
  const routes = responses.get('synthesis.plan').routes, scenario = responses.get('inputs.costScenario');
  const attempt = async request => await bridge.start('cost.evaluate', [request]).promise;
  assert.equal((await attempt({ routes: { ...routes, count: routes.count + 1 }, scenario, missingInputs: 'separate' })).ok, false);
  assert.equal((await attempt({ routes, scenario: { ...scenario, hash: '0'.repeat(64) }, missingInputs: 'separate' })).ok, false);
  const projected = await bridge.start('results.select', [{ data: routes, fields: ['id'],
    filters: [], unknown: 'separate', limit: 2 }]).promise;
  assert.equal(projected.ok, true, JSON.stringify(projected.error));
  assert.equal((await attempt({ routes: projected.value.matches, scenario, missingInputs: 'separate' })).ok, false);
  const otherToken = capabilityToken();
  const other = createR1NativeRun({ runId: 'run:other-reference', source: sourceSnapshot, input, budget: defaultRunBudget,
    store: new ArtifactStore({ projectId: 'project:other-reference', backend: new MemoryArtifactBackend(),
      validators: r1Contracts.validators, authorizeSelection: () => true }), signal: new AbortController().signal,
    services: { catalogues, contracts: ownedCatalogueContracts, Decimal: undefined, createRational, createMoney,
      createEconomics, now, yieldControl, hashText: hash }, emitLog: () => { throw Error('Unexpected logging'); } });
  const otherBroker = other.createBroker(otherToken);
  const crossRun = await otherBroker.dispatch({ protocolVersion: 1, runId: 'run:other-reference', requestId: 'request:cross-run',
    method: 'cost.evaluate', arguments: [{ routes, scenario, missingInputs: 'separate' }], capabilityToken: otherToken });
  assert.equal(crossRun.ok, false);
  otherBroker.close(); await other.finish('cancelled');
  // Issue one route through the public planner. Recovery is bound to the
  // operation identity in that exact tutorial study, not a fabricated handle.
  const catalog = await sdk.catalog.open('tutorial-solid-state@1');
  const baseline = await sdk.inputs.costScenario('baseline');
  const firstIssuedRoute = (await sdk.results.page(guestJson(JSON.stringify(routes)), guestJson('{"offset":0,"limit":1}'))).rows[0];
  const allMatches = await sdk.materials.search(guestJson(JSON.stringify({ catalog,
    properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }],
    evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 })));
  const matchingMaterial = (await sdk.results.page(allMatches.matches, guestJson('{"offset":0,"limit":10}')))
    .rows.find(row => row.specimenId === firstIssuedRoute.specimenId);
  assert.equal(matchingMaterial.properties.zt.status, 'known');
  const exactZt = matchingMaterial.properties.zt.value;
  const found = await sdk.materials.search(guestJson(JSON.stringify({ catalog,
    properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: exactZt, maximum: exactZt }],
    phaseIds: [firstIssuedRoute.phaseId], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 })));
  const planned = await sdk.synthesis.plan(guestJson(JSON.stringify({ catalog, targets: found.matches,
    scenario: baseline, product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 },
    limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 1 } })));
  const page = async ref => await sdk.results.page(ref, guestJson('{"offset":0,"limit":10}'));
  const routeRows = (await page(planned.routes)).rows;
  assert.equal(routeRows.length, 1);
  const route = routeRows[0], study = studies.find(s => s.specimenId === route.specimenId); assert.ok(study);
  const operation = study.costFlow.operations[0], step = operation.recipe.steps[0];
  const original = await sdk.cost.evaluate(guestJson(JSON.stringify({ routes: planned.routes, scenario: baseline, missingInputs: 'separate' })));
  const originalRows = (await page(original)).rows;
  const originalBytes = JSON.stringify(originalRows);
  const readDescriptor = async (id, evaluationId) => {
    const view = await sdk.view.costs(guestJson(JSON.stringify({ id, evaluationId })));
    return store.read(await store.select(view.descriptorArtifactId), { offset: 0, limit: 1 }).rows[0].value;
  };
  const originalView = await readDescriptor('view:recovery-baseline', originalRows[0].id);
  const originalViewArtifact = native.views().find(v => v.id === 'view:recovery-baseline').artifactId;
  const originalViewBytes = JSON.stringify(originalView);
  const recoveryRequest = { routes: planned.routes, scenario: baseline, mode: 'one-factor', missingInputs: 'separate',
    variants: [{ id: 'variant:public-half-recovery', kind: 'recovery', operationId: operation.id,
      value: String(number(step.fractions.recovery.value) / 2) }] };
  const changed = await sdk.cost.sensitivity(guestJson(JSON.stringify(recoveryRequest)));
  const changedRows = (await page(changed.rows)).rows;
  assert.equal(changedRows.length, 1);
  const changedRow = changedRows[0];
  assert.equal(changedRow.routeId, route.id); assert.equal(changedRow.scenarioId, recoveryRequest.variants[0].id);
  assert.deepEqual(Array.from(changed.scenarioIds), [recoveryRequest.variants[0].id]);
  const changedView = await readDescriptor('view:recovery-changed', changedRow.id);
  const beforeOp = originalView.physicalFlow.operations[0], afterOp = changedView.physicalFlow.operations[0];
  assert.equal(afterOp.id, beforeOp.id); assert.equal(afterOp.id, operation.id);
  assert.equal(afterOp.steps[0].fractions.recovery.value, recoveryRequest.variants[0].value);
  assert.notEqual(changedRow.cost.proof.projectedFlowHash, originalRows[0].cost.proof.projectedFlowHash);
  assert.ok(Math.abs(number(afterOp.extent.value) - 2 * number(beforeOp.extent.value)) <= 1e-12);
  assert.equal(afterOp.feeds.length, beforeOp.feeds.length);
  for (let i = 0; i < beforeOp.feeds.length; i++) {
    assert.equal(afterOp.feeds[i].lotId, beforeOp.feeds[i].lotId);
    assert.ok(Math.abs(number(afterOp.feeds[i].amount.value) - 2 * number(beforeOp.feeds[i].amount.value)) <= 1e-12);
  }
  assert.equal(changedRow.flowChecks.balance.status, 'pass');
  assert.ok(Math.abs(number(changedRow.cost.acceptedMassKg.value) - 1) <= 1e-12);
  const stock = study.costScenario.stockPrices[0];
  const rate = study.costScenario.categories.find(c => c.category === 'equipment').rates.find(r => r.operationId === operation.id);
  const operating = study.costScenario.operatingModels.find(model => model.operationId === operation.id);
  const expectedCost = 2 * number(operation.feeds[0].amount.value) * number(stock.replacement.value)
    + number(step.elapsedSeconds.value) * (operating.elapsed === 'fixed-per-batch' ? 1 : 2) * number(rate.quote.value);
  assert.equal(changedRow.cost.perKgAccepted.status, 'known');
  assert.ok(Math.abs(number(changedRow.cost.perKgAccepted.value) - expectedCost) <= 1e-12);
  assert.equal(JSON.stringify((await page(original)).rows), originalBytes);
  assert.equal(JSON.stringify(store.read(await store.select(originalViewArtifact), { offset: 0, limit: 1 }).rows[0].value), originalViewBytes);
  const badOperation = await bridge.start('cost.sensitivity', [JSON.parse(JSON.stringify({ ...recoveryRequest,
    variants: [{ ...recoveryRequest.variants[0], operationId: 'operation:absent' }] }))]).promise;
  assert.equal(badOperation.ok, false); assert.equal(badOperation.error.code, 'VALIDATION_FAILED');
  const incompleteRecovery = await sdk.cost.sensitivity(guestJson(JSON.stringify({ ...recoveryRequest, scenario: missingScenario })));
  const incompleteRow = (await page(incompleteRecovery.rows)).rows[0];
  assert.equal(incompleteRow.routeId, route.id); assert.equal(incompleteRow.scenarioId, changedRow.scenarioId);
  assert.equal(incompleteRow.cost.perKgAccepted.status, 'unknown');
  assert.ok(incompleteRow.cost.missing.some(reason => reason.startsWith('energy:')));
  sensitivityEvidence.push({ kind: 'public-recovery', routeId: route.id, scenarioId: changedRow.scenarioId,
    originalExtent: beforeOp.extent, changedExtent: afterOp.extent, originalFeeds: beforeOp.feeds, changedFeeds: afterOp.feeds,
    acceptedMassKg: changedRow.cost.acceptedMassKg, expectedCost, perKgAccepted: changedRow.cost.perKgAccepted,
    proof: changedRow.cost.proof, priorArtifactsUnchanged: true, missingOperationError: badOperation.error.code,
    incompleteCost: incompleteRow.cost.perKgAccepted, missing: incompleteRow.cost.missing });
  if (process.env.CRYSTAL_NATIVE_SENSITIVITY_EVIDENCE === '1') console.log('NATIVE_PUBLIC_RECOVERY_EVIDENCE ' + JSON.stringify(sensitivityEvidence.at(-1)));
  // CD-036: score actual issued evaluations against explicit user bounds.
  // Scores are checked independently from the rank implementation.
  const baselineScenario = await sdk.inputs.costScenario('baseline');
  const fullBaseline = await sdk.cost.evaluate(guestJson(JSON.stringify({ routes, scenario: baselineScenario, missingInputs: 'separate' })));
  const baselineRows = (await page(fullBaseline)).rows;
  assert.equal(baselineRows.length, 2);
  const scoreRequest = { rows: fullBaseline, objectives: [
    { field: 'cost.perKgAccepted', direction: 'minimize', weight: '0.6', lower: '0', upper: '100', clipping: 'reject' },
    { field: 'properties.zt', direction: 'maximize', weight: '0.4', lower: '0', upper: '2', clipping: 'reject' },
  ], unknown: 'separate' };
  const scored = await sdk.rank.score(guestJson(JSON.stringify(scoreRequest)));
  const rankedRows = (await page(scored.ranked)).rows;
  assert.equal(rankedRows.length, 2); assert.equal((await page(scored.unknown)).rows.length, 0);
  const expectedScores = baselineRows.map(row => {
    assert.equal(row.cost.perKgAccepted.status, 'known'); assert.equal(row.properties.zt.status, 'known');
    return { routeId: row.routeId, score: 0.6 * (1 - number(row.cost.perKgAccepted.value) / 100)
      + 0.4 * (row.properties.zt.value / 2) };
  }).sort((a, b) => b.score - a.score);
  for (let i = 0; i < rankedRows.length; i++) {
    assert.equal(rankedRows[i].routeId, expectedScores[i].routeId);
    assert.equal(rankedRows[i].score.status, 'known');
    assert.ok(Math.abs(number(rankedRows[i].score.value) - expectedScores[i].score) <= 1e-12);
  }
  const rejectedBounds = await sdk.rank.score(guestJson(JSON.stringify({ ...scoreRequest,
    objectives: [{ field: 'cost.perKgAccepted', direction: 'minimize', weight: '1', lower: '0', upper: '10', clipping: 'reject' }] })));
  assert.equal((await page(rejectedBounds.ranked)).rows.length, 0);
  assert.equal((await page(rejectedBounds.unknown)).rows.length, 2);
  const clamped = await sdk.rank.score(guestJson(JSON.stringify({ ...scoreRequest,
    objectives: [{ field: 'cost.perKgAccepted', direction: 'minimize', weight: '1', lower: '0', upper: '10', clipping: 'clamp' }] })));
  const clampedRows = (await page(clamped.ranked)).rows;
  assert.equal(clampedRows.length, 2); assert.ok(clampedRows.every(row => number(row.score.value) === 0));
  const incompleteAll = await sdk.cost.evaluate(guestJson(JSON.stringify({ routes, scenario: missingScenario, missingInputs: 'separate' })));
  const incompleteScores = await sdk.rank.score(guestJson(JSON.stringify({ ...scoreRequest, rows: incompleteAll })));
  assert.equal((await page(incompleteScores.ranked)).rows.length, 0);
  const unknownRows = (await page(incompleteScores.unknown)).rows;
  assert.equal(unknownRows.length, 2);
  assert.ok(unknownRows.every(row => row.cost.perKgAccepted.status === 'unknown' && row.score?.status !== 'known'));
  // Named scenarios have different bindings. The public rank request has no
  // scenario-comparison policy, so a mixed group must remain unranked.
  const named = await sdk.cost.sensitivity(guestJson(JSON.stringify({ routes, scenario: baselineScenario, mode: 'low-base-high', missingInputs: 'separate' })));
  const mixed = await sdk.rank.score(guestJson(JSON.stringify({ ...scoreRequest, rows: named.rows })));
  assert.equal((await page(mixed.ranked)).rows.length, 0);
  const mixedRows = await sdk.results.page(mixed.unknown, guestJson('{"offset":0,"limit":100}'));
  assert.equal(mixedRows.total, 6);
  assert.ok(mixed.diagnostics.some(d => d.code === 'INCOMPATIBLE_COMPARISON_CONTEXT'));
  const scales = await sdk.cost.sensitivity(guestJson(JSON.stringify({ routes, scenario: baselineScenario,
    mode: 'one-factor', missingInputs: 'separate', variants: [
      { id: 'variant:scale-one', kind: 'scale', value: '1' }, { id: 'variant:scale-two', kind: 'scale', value: '2' },
    ] })));
  const mixedScales = await sdk.rank.score(guestJson(JSON.stringify({ ...scoreRequest, rows: scales.rows })));
  assert.equal((await page(mixedScales.ranked)).rows.length, 0);
  assert.equal((await sdk.results.page(mixedScales.unknown, guestJson('{"offset":0,"limit":100}'))).total, 4);
  assert.ok(mixedScales.diagnostics.some(d => d.code === 'INCOMPATIBLE_COMPARISON_CONTEXT'));
  const propertyOnly = await sdk.rank.score(guestJson(JSON.stringify({ rows: scales.rows, unknown: 'separate',
    objectives: [{ field: 'properties.zt', direction: 'maximize', weight: '1', lower: '0', upper: '2', clipping: 'reject' }] })));
  const propertyRanked = (await page(propertyOnly.ranked)).rows;
  const propertyUnknown = (await page(propertyOnly.unknown)).rows;
  assert.ok(propertyRanked.every(row => row.scenarioId !== 'variant:scale-two'),
    'Changed process must not inherit the original specimen property as a ranked fact');
  assert.equal(propertyUnknown.filter(row => row.scenarioId === 'variant:scale-two').length, 2);
  assert.equal(JSON.stringify((await page(fullBaseline)).rows), JSON.stringify(baselineRows));
  const forgedRank = await bridge.start('rank.score', [JSON.parse(JSON.stringify({ ...scoreRequest,
    rows: { ...fullBaseline, count: fullBaseline.count + 1 } }))]).promise;
  assert.equal(forgedRank.ok, false); assert.equal(forgedRank.error.code, 'HANDLE_INVALID');
  if (process.env.CRYSTAL_NATIVE_SENSITIVITY_EVIDENCE === '1') console.log('NATIVE_RANK_EVIDENCE ' + JSON.stringify({
    expectedScores, actualScores: rankedRows.map(row => ({ routeId: row.routeId, score: row.score })),
    incompleteCount: unknownRows.length, mixedCount: mixedRows.total, mixedDiagnostics: mixed.diagnostics,
    mixedScaleCount: 4, mixedScaleDiagnostics: mixedScales.diagnostics,
    rejectedBoundsCount: 2, clampedScores: clampedRows.map(row => row.score.value), forgedRankError: forgedRank.error.code,
    propertyRankedScenarios: propertyRanked.map(row => row.scenarioId), propertyUnknownScenarios: propertyUnknown.map(row => row.scenarioId),
  }));
  const artifacts = await native.finish('succeeded');
  const readArtifact = async name => {
    const artifact = artifacts.find(a => a.name === name); assert.ok(artifact, name);
    return store.read(await store.select(artifact.id), { offset: 0, limit: 100 }).rows;
  };
  const rows = await readArtifact('evaluations');
  const summary = (await readArtifact('study-summary'))[0].value;
  assert.equal(rows.length, studies.length); assert.equal(summary.frontierCount, 1); assert.equal(summary.unknownCount, 0);
  const checks = rows.map(row => {
    const study = studies.find(s => s.specimenId === row.specimenId); assert.ok(study);
    const operation = study.costFlow.operations[0], step = operation.recipe.steps[0];
    const stock = study.costScenario.stockPrices[0];
    const rate = study.costScenario.categories.find(c => c.category === 'equipment').rates.find(r => r.operationId === operation.id);
    const molarMass = number(study.context.molarMasses[0].value), recovery = number(step.fractions.recovery.value);
    const feed = number(operation.feeds[0].amount.value), elapsed = number(step.elapsedSeconds.value);
    const acceptedKg = feed * molarMass * recovery;
    const cost = feed * number(stock.replacement.value) + elapsed * number(rate.quote.value);
    assert.ok(Math.abs(acceptedKg - 1) <= 1e-12);
    assert.equal(row.flowChecks.balance.status, 'pass'); assert.equal(row.checks.acceptedQuantity.status, 'pass');
    assert.ok(Math.abs(number(row.cost.perKgAccepted.value) - cost / acceptedKg) <= 1e-12);
    assert.ok(row.cost.proof.actualFlowEvaluations >= 2);
    return { specimenId: row.specimenId, acceptedKg, conditionalCostPerKg: cost / acceptedKg };
  });
  assert.ok(calls.includes('synthesis.plan') && calls.includes('cost.evaluate') && calls.includes('rank.pareto'));
  assert.ok(calls.includes('output.table') && calls.includes('output.json'));
  assert.ok(native.views().some(v => v.kind === 'scatter') && native.views().some(v => v.kind === 'routes'));
  assert.equal(native.manifestData().partial, false);
  broker.close();
  if (process.env.CRYSTAL_NATIVE_REFERENCE_EVIDENCE === '1') console.log('NATIVE_REFERENCE_EVIDENCE ' + JSON.stringify({
    sourceSHA256: sha(source), manifestSHA256: published.manifestSHA256, validatorSHA256: sha(generated['packages/contracts/generated/validators.mjs']),
    checks, summary, artifacts: artifacts.map(a => ({ id: a.id, name: a.name })), calls,
    graph: Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b))),
    limitations: ['Fictional tutorial values only', 'Native SDK test realm; no compiler, QuickJS, browser or deployment qualification'],
  }));
});
