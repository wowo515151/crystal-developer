import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CatalogueRegistry } from '../packages/data/src/catalogue.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { ChainFService, chainFDefinition, reopenChainFProject } from '../packages/chains/src/chain-f.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url));
function retain(name, text) {
  if (process.env.CRYSTAL_CHAIN_F_EVIDENCE)
    writeFileSync(path.join(process.env.CRYSTAL_CHAIN_F_EVIDENCE, name), text, { flag: 'wx', encoding: 'utf8' });
}
async function catalogue() {
  const published = JSON.parse(read('packages/data/published-packs.json')).packs.find(p => p.content === 'synthetic');
  const prefix = 'apps/web/public/data-packs/' + published.basePath;
  const manifestBytes = read(prefix + published.manifestPath);
  assert.equal(sha(manifestBytes), published.manifestSHA256);
  const manifest = JSON.parse(manifestBytes);
  const allowed = new Set([published.manifestPath, ...manifest.shards.map(shard => shard.path)]);
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const registry = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': {
    id: published.id, version: published.version, manifestSHA256: published.manifestSHA256,
    manifestPath: published.manifestPath, baseURL
  } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const relative = url.slice(baseURL.length); assert.ok(allowed.has(relative));
      const bytes = read(prefix + relative); assert.ok(bytes.length <= maxBytes);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    },
    sha256: async bytes => sha(bytes), hashText: async text => sha(text), now: () => performance.now(),
    yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic()
  }, ownedCatalogueContracts);
  return registry.open('tutorial-solid-state@1');
}

test('declared source study passes through native flow and conditional cost into an inert portable project', async () => {
  const cat = await catalogue(), service = new ChainFService(cat);
  const source = await service.describe('synthetic:reference:pellet-a');
  assert.equal(source.specimenId, 'specimen:synthetic:pellet-a');
  assert.equal(source.phaseId, 'phase:synthetic:alumina');
  assert.equal(source.recipeId, 'recipe:densify-a');
  assert.equal(source.productForm, 'dense-polycrystalline-pellet');
  assert.ok(source.manifestSources.every(item => item.license === 'MIT' || item.license === 'CC0-1.0'));
  const ref = await service.bind(source);
  const result = await service.run(chainFDefinition(), { case: ref });
  assert.deepEqual(result.results.map(row => [row.id, row.status]), [['route','succeeded'], ['flow','succeeded'], ['cost','succeeded']]);
  assert.equal(result.executionKind, 'native');
  const route = result.results[0].artifact.value, flow = result.results[1].artifact.value, cost = result.outputs[0].artifact.value;
  assert.deepEqual(route.producerIds, [source.producerId]);
  assert.equal(flow.lineage.caseSHA256, ref.caseSHA256);
  assert.equal(flow.flow.scenarioId, cost.cost.flow.scenarioId);
  assert.equal(cost.lineage.sourceBindingSHA256, source.sourceBindingSHA256);
  assert.deepEqual(cost.cost.costPerKgAccepted, { status: 'known', value: '35' });
  assert.deepEqual(cost.cost.acceptedMassKg, { status: 'known', value: '1' });
  assert.equal(cost.cost.currency, 'CAD');
  assert.equal(result.results[1].receipt.inputSHA256, result.results[0].artifact.sha256);
  assert.equal(result.results[2].receipt.inputSHA256, result.results[1].artifact.sha256);
  assert.ok(Object.isFrozen(cost.cost));
  const portable = await service.exportProject(result);
  retain('chain-f-baseline-project.json', portable);
  const reopened = await reopenChainFProject(portable);
  assert.equal(reopened.trust, 'integrity-checked-untrusted');
  assert.deepEqual(reopened.evidence.result, result);
  assert.deepEqual(reopened.evidence.case, ref);
  assert.equal(sha(JSON.stringify(JSON.parse(portable).revisions[0].document.input.inputs)), JSON.parse(portable).revisions[0].document.input.hash);
  await assert.rejects(() => service.exportProject(structuredClone(result)), /not issued/);
  const damaged = JSON.parse(portable); damaged.revisions[0].document.authoredRecords[0].effective.flow.id = 'tampered';
  await assert.rejects(() => reopenChainFProject(JSON.stringify(damaged)));
  // Rehashing the outer record does not repair a contradicted method binding.
  const resealed = JSON.parse(portable), revision = resealed.revisions[0], record = revision.document.authoredRecords[0];
  record.result.results[2].receipt.method = 'unrelated-method';
  const { sha256: _old, ...body } = record; record.sha256 = sha(canonical(body));
  revision.hash = sha(JSON.stringify(revision.document));
  await assert.rejects(() => reopenChainFProject(JSON.stringify(resealed)), /method mismatch/);
});

test('a second source study retains its own specimen, recipe and conditional cost', async () => {
  const service = new ChainFService(await catalogue());
  const a = await service.describe('synthetic:reference:pellet-a'), b = await service.describe('synthetic:reference:pellet-b');
  assert.notEqual(a.specimenId, b.specimenId); assert.notEqual(a.recipeId, b.recipeId);
  assert.notEqual(a.sourceBindingSHA256, b.sourceBindingSHA256);
  await assert.rejects(() => service.bind({ ...b, specimenId: a.specimenId }), /identity mismatch/);
  const ref = await service.bind(b), result = await service.run(chainFDefinition(), { case: ref });
  assert.ok(result.results.every(row => row.status === 'succeeded'));
  assert.equal(result.outputs[0].artifact.value.lineage.specimenId, b.specimenId);
  assert.deepEqual(result.outputs[0].artifact.value.cost.costPerKgAccepted, { status: 'known', value: '40' });
});

test('unreported yield, quality, energy and price stay unknown and cannot rank', async () => {
  const service = new ChainFService(await catalogue()), source = await service.describe('synthetic:reference:pellet-a');
  const ref = await service.bind(source, ['recovery','acceptance','energy','prices']);
  const result = await service.run(chainFDefinition(), { case: ref });
  assert.deepEqual(result.results.map(row => row.status), ['succeeded','succeeded','succeeded']);
  const flow = result.results[1].artifact.value.flow, cost = result.outputs[0].artifact.value.cost;
  assert.equal(flow.checks.productQuality.status, 'unknown');
  assert.equal(flow.targets[0].acceptedMass, null);
  assert.equal(cost.costPerKgAccepted.status, 'unknown');
  assert.equal(cost.financiallyRankable, false);
  assert.ok(cost.missing.some(reason => reason.startsWith('energy:')));
  assert.ok(cost.missing.some(reason => reason.includes('price')));
  const portable = await service.exportProject(result);
  retain('chain-f-unreported-project.json', portable);
  const reopened = await reopenChainFProject(portable);
  assert.deepEqual(reopened.evidence.case.unreported, ['recovery','acceptance','energy','prices']);
});

test('source, form, phase, quantity basis, foreign cases and incompatible edges fail closed', async () => {
  const cat = await catalogue(), service = new ChainFService(cat), other = new ChainFService(cat);
  const source = await service.describe('synthetic:reference:pellet-a');
  for (const key of ['specimenId','phaseId','recipeId','productForm','quantityBasis','sourceBindingSHA256'])
    await assert.rejects(() => service.bind({ ...source, [key]: 'wrong' }), /identity mismatch/);
  await assert.rejects(() => service.bind(source, ['energy','energy']), /unknown declarations/);
  const ref = await service.bind(source);
  await assert.rejects(() => other.run(chainFDefinition(), { case: ref }), /not issued/);
  await assert.rejects(() => service.run(chainFDefinition(), { case: { ...ref, flowSHA256: '0'.repeat(64) } }), /not issued/);
  const bad = chainFDefinition(); bad.nodes[1].binding = { input: 'case' };
  await assert.rejects(() => service.run(bad, { case: ref }), /input port/);
  const cycle = chainFDefinition(); cycle.nodes[0].binding = { node: 'cost', port: 'result' };
  await assert.rejects(() => service.run(cycle, { case: ref }), /cycle/);
  const abort = new AbortController(); abort.abort();
  const stopped = await service.run(chainFDefinition(), { case: ref }, abort.signal);
  assert.ok(stopped.results.every(row => row.status === 'cancelled' && !row.artifact));
});
