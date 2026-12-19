import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proposalCanonical } from '../packages/candidates/src/proposals.ts';
import { TerminalHypothesisAuthority } from '../packages/candidates/src/terminal-hypotheses.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { buildProducerIndex } from '../packages/planner/src/index.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { fixture, request } from './candidates/fixtures.ts';
import { species } from './material-flow/fixtures.ts';
import { producer, catalogue, context } from './planner/fixtures.ts';
import { syntheticProvenance } from './composition/fixtures.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const yieldControl = async () => {};
const services = { contracts: ownedCatalogueContracts, Fraction: undefined, hash, yieldControl };

async function prepare(numericBound = false, multipleChoices = false) {
  const f = await fixture(services, (parent, policy) => {
    parent.structure.lattice.vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    policy.groups = [{ id: 'group:cation', siteIds: ['site:cation'], allowedElements: ['K'] }];
  });
  const batch = await f.authority.generate(await f.admit(), request());
  assert.equal(batch.candidates.length, 1);
  const large = '9'.repeat(40), smaller = (BigInt(large) - 1n).toString();
  const k = species('precursor:k', numericBound ? { K: large, Cl: smaller } : { K: '1' });
  const cl = species('precursor:cl2', numericBound ? { K: smaller, Cl: large } : { Cl: '2' });
  const target = species('template:target', { K: '1', Cl: '1' });
  const p = producer('terminal:template-step', [k, cl].map(species => ({ species, coefficient: '1' })), [{ species: target, coefficient: '1' }]);
  const pack = { schema: 1, id: 'pack:terminal-synthetic', version: 'version:1', templates: [{ id: 'template:one',
    domain: { elements: ['K', 'Cl'], parentFamilies: ['family:synthetic-two-site'] },
    analogs: [{ id: 'analog:synthetic', evidenceKind: 'synthetic-fixture', sourceIds: ['source:terminal-analog'],
      applicability: 'Synthetic nominal K/Cl software algebra only.', limitations: ['No real chemical analog.'] }],
    targetCharge: '0', conditions: { id: 'conditions:fixture', limitations: ['Synthetic inferred conditions.'] },
    provenance: syntheticProvenance, choices: [{ id: 'choice:one',
      reactants: [k, cl].map(species => ({ kind: 'material', species, coefficient: '1' })), coproducts: [],
      recipe: p.recipe, targetSpeciesId: target.speciesId, conversionStepId: p.recipe.steps[0].id,
      targetOutputStateId: p.recipe.outputs[0], requiredOperations: [] }] }] };
  if (multipleChoices) pack.templates[0].choices.push({ ...structuredClone(pack.templates[0].choices[0]), id: 'choice:two' });
  const authority = new TerminalHypothesisAuthority([{ sha256: await hash(proposalCanonical(pack)), kind: 'synthetic-fixture' }], services);
  const token = await authority.admit(pack);
  const c = catalogue([k, cl], [], []);
  const index = buildProducerIndex(c, ownedCatalogueContracts, () => new RationalArithmetic(), context(c));
  const input = { id: 'terminal:request', candidateIds: [batch.candidates[0].id], templateIds: ['template:one'], requiredForm: 'powder', inventory: [],
    budget: { maxAttempts: 64, maxHypotheses: 16, maxSiteVisits: 16384, maxBalanceOperations: 1280000, maxRouteCalls: 16, maxRouteTargets: 32 } };
  return { ...f, batch, authority, token, index, input,
    run: input => authority.generate(f.authority, batch, token, index, input, { now: () => 0, yieldControl }) };
}

test('owned native-ratio terminal authority retains exact nominal balance and lineage', async () => {
  const f = await prepare(), result = await f.run(f.input);
  assert.equal(result.accounting.stop, 'complete'); assert.equal(result.hypotheses.length, 1);
  const h = result.hypotheses[0];
  assert.deepEqual(h.reaction.reactants.map(term => term.coefficient), ['1', '1/2']);
  assert.equal(h.reaction.products[0].coefficient, '1');
  assert.equal(h.applicability.candidateValidation, 'not-evaluated');
  assert.equal(h.precursorConnection.status, 'searched');
  assert.equal(result.batch.candidates[0].generation.parent.policySHA256, f.pins[0].policySHA256);
  assert.deepEqual(result.batch.candidates[0].inheritedProperties, []);
  await assert.rejects(() => f.authority.generate(f.authority, f.batch, f.token, f.index, f.input, { now: () => 0, yieldControl }));
});

test('last terminal attempt reports actual arithmetic operation exhaustion', async () => {
  const f = await prepare(); f.input.budget.maxBalanceOperations = 1;
  const result = await f.run(f.input);
  assert.equal(result.accounting.stop, 'balance-budget');
  assert.equal(result.accounting.visited, 1); assert.equal(result.accounting.unvisited, 0);
  assert.equal(result.accounting.balanceOperations, 1); assert.equal(result.accounting.balanceRejected, 1);
  assert.equal(result.hypotheses.length, 0);
  assert.equal(result.decisions[0].disposition, 'balance-unsupported');
  assert.deepEqual(result.decisions[0].diagnosticCodes, ['RESOURCE_LIMIT']);
});

test('operation exhaustion leaves the remaining terminal choice unvisited', async () => {
  const f = await prepare(false, true); f.input.budget.maxBalanceOperations = 1;
  const result = await f.run(f.input);
  assert.equal(result.accounting.stop, 'balance-budget');
  assert.equal(result.accounting.visited, 1); assert.equal(result.accounting.unvisited, 1);
  assert.equal(result.accounting.visited + result.accounting.unvisited, 2);
  assert.equal(result.accounting.balanceRejected, 1); assert.equal(result.accounting.balanceOperations, 1);
  assert.equal(result.hypotheses.length, 0); assert.equal(result.decisions.length, 1);
  assert.equal(result.decisions[0].choiceId, 'choice:one');
  assert.equal(result.decisions[0].disposition, 'balance-unsupported');
  assert.deepEqual(result.decisions[0].diagnosticCodes, ['RESOURCE_LIMIT']);
});

test('numeric rational bound remains unsupported without reporting operation exhaustion', async () => {
  const f = await prepare(true), result = await f.run(f.input);
  assert.equal(result.accounting.stop, 'complete');
  assert.equal(result.accounting.balanceRejected, 1);
  assert.ok(result.accounting.balanceOperations < f.input.budget.maxBalanceOperations);
  assert.equal(result.decisions[0].disposition, 'balance-unsupported');
  assert.deepEqual(result.decisions[0].diagnosticCodes, ['RESOURCE_LIMIT']);
});
