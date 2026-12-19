import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProposalAuthority, proposalCanonical } from '../packages/candidates/src/proposals.ts';
import { TerminalHypothesisAuthority } from '../packages/candidates/src/terminal-hypotheses.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { buildProducerIndex } from '../packages/planner/src/index.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { species } from './material-flow/fixtures.ts';
import { producer, catalogue, context, lot } from './planner/fixtures.ts';
import { syntheticProvenance } from './composition/fixtures.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const canonicalHash = value => hash(proposalCanonical(value));
const yieldControl = async () => {};
const services = { contracts: ownedCatalogueContracts, Fraction: undefined, hash, yieldControl };
const approved = { prototypeSHA256: 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a',
  policySHA256: '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305', scope: 'reviewed-source-prototype' };

test('source-bound hypothetical KCl reaches conditional synthetic precursor planning with lineage intact', async () => {
  const profile = JSON.parse(await readFile(resolve(root, 'packages/candidates/reference/jvasp-8555.json'), 'utf8'));
  assert.deepEqual(profile.pin, approved);
  const proposals = new ProposalAuthority([approved], services);
  const token = await proposals.admit(profile.prototype, profile.policy);
  const batch = await proposals.generate(token, { runId: 'run:lineage', seed: 'seed:lineage', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } });
  assert.equal(batch.candidates.length, 1);
  const candidate = batch.candidates[0];
  // Fictional independent precursor transitions exercise the existing planner.
  // They are not source-reported processes or a physical manufacturing route.
  const k = species('fixture:k', { K: '1' }), cl = species('fixture:cl2', { Cl: '2' });
  const rawK = species('fixture:raw-k', { K: '1' }), rawCl = species('fixture:raw-cl', { Cl: '2' });
  const target = species('fixture:target', { K: '1', Cl: '1' });
  const terminal = producer('fixture:terminal', [k, cl].map(species => ({ species, coefficient: '1' })), [{ species: target, coefficient: '1' }]);
  const pack = { schema: 1, id: 'fixture:terminal-pack', version: '1', templates: [{ id: 'fixture:template',
    domain: { elements: ['K', 'Cl'], parentFamilies: [profile.prototype.family] },
    analogs: [{ id: 'fixture:analog', evidenceKind: 'synthetic-fixture', sourceIds: ['fixture:algebra'],
      applicability: 'Synthetic K/Cl algebra for software checks only.', limitations: ['No demonstrated chemistry or production route.'] }],
    targetCharge: '0', conditions: { id: 'fixture:conditions', limitations: ['Synthetic assumptions only.'] }, provenance: syntheticProvenance,
    choices: [{ id: 'fixture:choice', reactants: [k, cl].map(species => ({ kind: 'material', species, coefficient: '1' })), coproducts: [],
      recipe: terminal.recipe, targetSpeciesId: target.speciesId, conversionStepId: terminal.recipe.steps[0].id,
      targetOutputStateId: terminal.recipe.outputs[0], requiredOperations: [] }] }] };
  const packHash = await canonicalHash(pack);
  const hypotheses = new TerminalHypothesisAuthority([{ sha256: packHash, kind: 'synthetic-fixture' }], services);
  const template = await hypotheses.admit(pack);
  const routes = [producer('fixture:make-k', [{ species: rawK, coefficient: '1' }], [{ species: k, coefficient: '1' }]),
    producer('fixture:make-cl', [{ species: rawCl, coefficient: '1' }], [{ species: cl, coefficient: '1' }])];
  const c = catalogue([rawK, rawCl, k, cl], routes, [lot(rawK, '2'), lot(rawCl, '2')]);
  const index = buildProducerIndex(c, ownedCatalogueContracts, () => new RationalArithmetic(), context(c));
  const request = { id: 'fixture:terminal-request', candidateIds: [candidate.id], templateIds: ['fixture:template'], requiredForm: 'powder', inventory: [],
    budget: { maxAttempts: 2, maxHypotheses: 2, maxSiteVisits: 4, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 } };
  const run = input => hypotheses.generate(proposals, batch, template, index, input, { now: () => 0, yieldControl });
  const result = await run(request), h = result.hypotheses[0];
  assert.equal(result.hypotheses.length, 1); assert.equal(h.candidateId, candidate.id);
  assert.equal(result.batch.candidates[0].generation.parent.prototypeSHA256, approved.prototypeSHA256);
  assert.equal(result.batch.candidates[0].generation.parent.policySHA256, approved.policySHA256);
  assert.deepEqual(result.batch.parentPrototype.structure, profile.prototype.structure);
  assert.deepEqual(result.batch.candidates[0].structure.lattice, profile.prototype.structure.lattice);
  assert.deepEqual(result.batch.candidates[0].structure.sites.map(s => s.fractional), profile.prototype.structure.sites.map(s => s.fractional));
  assert.deepEqual(candidate.inheritedProperties, []); assert.equal(candidate.geometryStatus, 'hypothetical_unrelaxed');
  assert.equal(h.reaction.products[0].species.composition.id, candidate.composition.id);
  assert.equal(h.reaction.products[0].species.phaseId, candidate.phase.id);
  assert.deepEqual(h.reaction.reactants.map(t => t.coefficient), ['1', '1/2']);
  assert.ok(h.conservation.residuals.every(value => value === '0'));
  assert.equal(h.applicability.candidateValidation, 'not-evaluated'); assert.equal(h.classification, 'incomplete');
  assert.deepEqual(h.unresolved, { kinetics: 'unknown', phaseSelectivity: 'unknown', formationEnergy: 'unknown', stability: 'unknown',
    growthConditions: 'unknown', manufacturingYield: 'unknown', thermodynamics: 'not-evaluated', completeCandidateRoute: 'not-established' });
  assert.equal(h.precursorConnection.scope, 'independent-precursor-routes-without-joint-stock-allocation');
  assert.equal(h.precursorConnection.status, 'searched');
  assert.deepEqual(h.precursorConnection.exactDemands.map(d => d.coefficient), ['1', '1/2']);
  assert.equal(h.precursorConnection.result.outcomes.length, 2);
  for (const outcome of h.precursorConnection.result.outcomes) {
    assert.equal(outcome.state, 'found');
    assert.ok(outcome.routes.some(route => route.forward.checks.inventory.status === 'pass' && route.forward.checks.process.status === 'pass'));
  }
  const film = (await run({ ...request, requiredForm: 'film' })).hypotheses[0];
  assert.equal(film.processAssessment.checks.form.status, 'fail');
  assert.ok(film.requiredOperationCheck.missing.includes('growth'));
  assert.equal(film.classification, 'incomplete');
  assert.ok(!index.scope.allowedProducerIds.includes(h.id));
});
