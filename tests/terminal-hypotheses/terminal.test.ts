import type { NativeSpecies } from '../../packages/core/src/species.ts';
import type { ReactionContracts, ReactionTerm } from '../../packages/core/src/reaction.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { buildProducerIndex, type PlannerCatalogue } from '../../packages/planner/src/index.ts';
import { TerminalHypothesisAuthority, phaseResolvedTerminalMethod, terminalHypothesisProfile, type TerminalChoice, type TerminalTemplatePack, type TerminalRequest } from '../../packages/candidates/src/terminal-hypotheses.ts';
import { proposalCanonical } from '../../packages/candidates/src/proposals.ts';
import { assert, clone, equal, fixture, rejects, request, type Services } from '../candidates/fixtures.ts';
import { species } from '../material-flow/fixtures.ts';
import { producer, catalogue, context, lot } from '../planner/fixtures.ts';
import { clone as mutable } from '../process/fixtures.ts';
import { syntheticProvenance } from '../composition/fixtures.ts';
interface TerminalServices extends Services { contracts: Services['contracts'] & ReactionContracts }
const k = species('precursor:k', { K: '1' }), cl = species('precursor:cl2', { Cl: '2' }), target = species('template:target', { K: '1', Cl: '1' });
const rawK = species('raw:k', { K: '1' }), rawCl = species('raw:cl2', { Cl: '2' });
/** Synthetic identity transitions exercise actual process/forward checks; no real preparative chemistry is asserted. */
function precursorCatalogue(): PlannerCatalogue {
  return catalogue([rawK, rawCl, k, cl], [
    producer('prepare:precursor-k', [{ species: rawK, coefficient: '1' }], [{ species: k, coefficient: '1' }]),
    producer('prepare:precursor-cl2', [{ species: rawCl, coefficient: '1' }], [{ species: cl, coefficient: '1' }]),
  ], [lot(rawK, '2'), lot(rawCl, '2')]);
}
type RouteFixtureCode = 'TERMINAL_PRECURSOR_SEARCH_NOT_RUN' | 'TERMINAL_PRECURSOR_COUNT' | 'TERMINAL_PRECURSOR_0_NOT_FOUND' | 'TERMINAL_PRECURSOR_1_NOT_FOUND'
  | 'TERMINAL_PRECURSOR_0_FORWARD_INVENTORY' | 'TERMINAL_PRECURSOR_1_FORWARD_INVENTORY' | 'TERMINAL_PRECURSOR_DEMANDS'
  | 'TERMINAL_PRECURSOR_0_PROCESS_EVIDENCE' | 'TERMINAL_PRECURSOR_1_PROCESS_EVIDENCE'
  | 'TERMINAL_PRECURSOR_SCOPE' | 'TERMINAL_CATALOGUE_MUTATED';
function routeCheck(value: unknown, code: RouteFixtureCode): asserts value { if (!value) { const error = new Error('Terminal route fixture assertion'); Object.assign(error, { code }); throw error; } }
function choiceFor(reactants: NativeSpecies[] = [k, cl], coproducts: NativeSpecies[] = []): TerminalChoice {
  const p = producer('terminal:template-step', reactants.map(species => ({ species, coefficient: '1' })), [target, ...coproducts].map(species => ({ species, coefficient: '1' })));
  return { id: 'choice:one', reactants: reactants.map(species => ({ kind: 'material', species, coefficient: '1' })), coproducts: coproducts.map(species => ({ kind: 'material', species, coefficient: '1' })),
    recipe: p.recipe, targetSpeciesId: target.speciesId, conversionStepId: p.recipe.steps[0].id, targetOutputStateId: p.recipe.outputs[0], requiredOperations: [] };
}
function packFixture(): TerminalTemplatePack {
  return { schema: 1, id: 'pack:terminal-synthetic', version: 'version:1', templates: [{ id: 'template:one', domain: { elements: ['K', 'Cl'], parentFamilies: ['family:synthetic-two-site'] },
    analogs: [{ id: 'analog:synthetic', evidenceKind: 'synthetic-fixture', sourceIds: ['source:terminal-analog'], applicability: 'Hand-authored nominal K/Cl software algebra only.', limitations: ['No real chemical analog or demonstrated process.'] }],
    targetCharge: '0', conditions: { id: 'conditions:fixture', limitations: ['Synthetic inferred conditions; no operational setpoint.'] }, provenance: clone(syntheticProvenance), choices: [choiceFor()] }] };
}
/** Synthetic identity graph only. The transition name makes no claim of physical feasibility. */
function phasePack(pack: TerminalTemplatePack) {
  pack.schema = 2;
  const choice = pack.templates[0].choices[0], recipe = mutable(choice.recipe);
  const original = recipe.states.find(state => state.id === choice.targetOutputStateId)!;
  const final = { ...mutable(original), id: 'state:final' };
  original.speciesId = 'template:dissolved';
  original.identity = { status: 'known', value: { compositionId: target.composition.id } };
  original.form = { status: 'known', value: 'solution' };
  const step = mutable(recipe.steps[0]); step.id = 'step:transfer'; step.operation = 'thermal-treatment'; delete step.reactionId;
  step.inputs = [{ stateId: original.id, amount: { status: 'unknown', reasons: ['Synthetic'] } }];
  step.outputs = [{ stateId: final.id, amount: { status: 'unknown', reasons: ['Synthetic'] } }];
  recipe.states.push(final); recipe.steps.push(step); recipe.outputs = [final.id];
  const { phaseId: _phaseId, ...product } = clone(target);
  choice.phaseBinding = { conversionProduct: { ...product, speciesId: 'template:dissolved', state: { status: 'known', value: 'aqueous' } }, transferStepIds: [step.id] };
  choice.recipe = recipe; choice.targetOutputStateId = final.id;
}
const servicesClock = (services: TerminalServices) => { let tick = 0; return { now: () => tick++, yieldControl: services.yieldControl }; };
async function nativeBatch(services: TerminalServices) {
  const f = await fixture(services, (parent, policy) => { parent.structure.lattice.vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    policy.groups = [{ id: 'group:cation', siteIds: ['site:cation'], allowedElements: ['K'] }]; });
  const batch = await f.authority.generate(await f.admit(), request()); assert(batch.candidates.length === 1); return { ...f, batch, candidate: batch.candidates[0] };
}
async function prepare(services: TerminalServices, editPack?: (pack: TerminalTemplatePack) => void, editCatalogue?: (catalogue: PlannerCatalogue) => PlannerCatalogue) {
  const f = await nativeBatch(services), pack = packFixture(); editPack?.(pack);
  const pins = [{ sha256: await services.hash(proposalCanonical(pack)), kind: 'synthetic-fixture' as const }];
  const authority = new TerminalHypothesisAuthority(pins, services), token = await authority.admit(pack);
  const c = editCatalogue?.(precursorCatalogue()) ?? precursorCatalogue();
  const index = buildProducerIndex(c, services.contracts, () => new RationalArithmetic(services.Fraction), context(c));
  const input: TerminalRequest = { id: 'terminal:request', candidateIds: [f.candidate.id], templateIds: ['template:one'], requiredForm: 'powder', inventory: [],
    budget: { maxAttempts: 64, maxHypotheses: 16, maxSiteVisits: 16384, maxBalanceOperations: 1280000, maxRouteCalls: 16, maxRouteTargets: 32 } };
  const run = (request = input, runServices = servicesClock(services)) => authority.generate(f.authority, f.batch, token, index, request, runServices);
  return { ...f, proposalAuthority: f.authority, pack, pins, authority, token, index, input, run };
}
export async function runTerminalHypothesisChecks(services: TerminalServices, observe: (name: string, run: () => Promise<void>) => Promise<void>) {
  await observe('terminal-legacy-contradictory-phase-rebinding-rejected', async () => {
    await rejects(() => prepare(services, pack => {
      const choice = pack.templates[0].choices[0], recipe = mutable(choice.recipe), before = recipe.states.find(state => state.id === choice.targetOutputStateId)!;
      const after = { ...mutable(before), id: 'state:contradictory', identity: { status: 'known' as const, value: { compositionId: target.composition.id, phaseId: 'phase:other' } } };
      const step = mutable(recipe.steps[0]); step.id = 'step:transfer'; step.operation = 'thermal-treatment'; delete step.reactionId;
      step.inputs = [{ stateId: before.id, amount: { status: 'unknown', reasons: ['Synthetic'] } }];
      step.outputs = [{ stateId: after.id, amount: { status: 'unknown', reasons: ['Synthetic'] } }];
      recipe.states.push(after); recipe.steps.push(step); recipe.outputs = [after.id]; choice.recipe = recipe; choice.targetOutputStateId = after.id;
    }), 'VALIDATION_FAILED');
  });
  await observe('terminal-phase-resolved-conversion-and-final-identities', async () => {
    const f = await prepare(services, phasePack), before = clone(f.pack), r = await f.run(), h = r.hypotheses[0];
    assert(r.schema === 2 && r.method === phaseResolvedTerminalMethod && h.phaseBinding && h.phaseBinding.conversionSpeciesId !== h.phaseBinding.finalSpeciesId);
    const product = h.reaction.products[0]; assert(product.kind === 'material' && product.species.speciesId === h.phaseBinding.finalSpeciesId);
    assert(product.species.phaseId === f.candidate.phase.id);
    const intermediate = h.recipe.states.find(state => state.speciesId === h.phaseBinding!.conversionSpeciesId)!;
    const final = h.recipe.states.find(state => state.id === h.processAssessment.outputStateId)!;
    assert(intermediate.identity.status === 'known' && intermediate.identity.value.phaseId === undefined);
    assert(final.speciesId === h.phaseBinding.finalSpeciesId && final.identity.status === 'known' && final.identity.value.phaseId === f.candidate.phase.id);
    assert(h.processAssessment.checks.conditions.status === 'unknown' && h.unresolved.manufacturingYield === 'unknown' && h.classification === 'incomplete');
    equal(r.templatePack, before);
  });
  await observe('terminal-phase-binding-rejects-swapped-missing-and-ambiguous-paths', async () => {
    for (const mode of ['swapped', 'missing', 'duplicate', 'disconnected'] as const) {
      await rejects(() => prepare(services, pack => {
        phasePack(pack); const choice = pack.templates[0].choices[0], binding = choice.phaseBinding!;
        if (mode === 'swapped') choice.targetOutputStateId = choice.recipe.steps[0].outputs[0].stateId;
        if (mode === 'missing') binding.transferStepIds = [];
        if (mode === 'duplicate') binding.transferStepIds.push(binding.transferStepIds[0]);
        if (mode === 'disconnected') binding.transferStepIds = [choice.conversionStepId];
      }), 'VALIDATION_FAILED');
    }
  });
  await observe('terminal-phase-binding-rejects-mismatch-and-unsupported-transition', async () => {
    for (const mode of ['phase', 'transition'] as const) {
      await rejects(() => prepare(services, pack => {
        phasePack(pack); const choice = pack.templates[0].choices[0];
        if (mode === 'phase') { const recipe = mutable(choice.recipe), state = recipe.states.find(s => s.speciesId === 'template:dissolved')!;
          state.identity = { status: 'known', value: { compositionId: target.composition.id, phaseId: 'phase:wrong' } }; choice.recipe = recipe; }
        else { const recipe = mutable(choice.recipe); recipe.steps[1].operation = 'isolation'; choice.recipe = recipe; }
      }), 'VALIDATION_FAILED');
    }
  });
  await observe('terminal-phase-binding-version-pin-and-owner-isolation', async () => {
    const f = await prepare(services, phasePack), other = new TerminalHypothesisAuthority(f.pins, services), otherToken = await other.admit(f.pack);
    await rejects(() => f.authority.generate(f.proposalAuthority, f.batch, otherToken, f.index, f.input, servicesClock(services)), 'TEMPLATE_NOT_ADMITTED');
    const altered = clone(f.pack); altered.schema = 1; await rejects(() => f.authority.admit(altered), 'TEMPLATE_NOT_ADMITTED');
    await rejects(() => prepare(services, pack => { phasePack(pack); pack.schema = 1; }), 'VALIDATION_FAILED');
  });
  await observe('terminal-native-issued-batch-pack-pin-and-token-required', async () => {
    const f = await prepare(services); await rejects(() => f.authority.generate(f.proposalAuthority, clone(f.batch), f.token, f.index, f.input, servicesClock(services)), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(f.proposalAuthority, JSON.parse(JSON.stringify(f.batch)), f.token, f.index, f.input, servicesClock(services)), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(f.authority as never, f.batch, f.token, f.index, f.input, servicesClock(services)), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(f.proposalAuthority, f.batch, clone(f.token), f.index, f.input, servicesClock(services)), 'TEMPLATE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(f.proposalAuthority, f.batch, f.token, clone(f.index), f.input, servicesClock(services)), 'VALIDATION_FAILED');
    const other = new TerminalHypothesisAuthority([], services); await rejects(() => other.admit(f.pack), 'TEMPLATE_NOT_ADMITTED');
    const changed = clone(f.pack); changed.version = 'version:2'; await rejects(() => f.authority.admit(changed), 'TEMPLATE_NOT_ADMITTED');
    const oversized = clone(f.pack); oversized.templates[0].choices = Array.from({ length: 5 }, (_, i) => ({ ...clone(oversized.templates[0].choices[0]), id: 'choice:' + i }));
    const oversizeAuthority = new TerminalHypothesisAuthority([{ sha256: await services.hash(proposalCanonical(oversized)), kind: 'synthetic-fixture' }], services);
    await rejects(() => oversizeAuthority.admit(oversized), 'RESOURCE_LIMIT');
  });
  await observe('terminal-exact-conservation-and-native-target-identity', async () => {
    const f = await prepare(services), r = await f.run(); assert(r.hypotheses.length === 1 && r.batch === f.batch);
    const h = r.hypotheses[0]; equal([...h.reaction.reactants, ...h.reaction.products].map(term => term.coefficient), ['1', '1/2', '1']);
    assert(h.conservation.chargeKnown && h.conservation.basisExact && h.conservation.residuals.every(value => value === '0'));
    const product = h.reaction.products[0]; assert(product.kind === 'material' && product.species.composition.id === f.candidate.composition.id && product.species.phaseId === f.candidate.phase.id);
    equal(product.species.composition, f.candidate.composition); assert(h.reaction.phaseSpecificity === 'unresolved' && h.reaction.reverse.status === 'not-authorized');
  });
  await observe('terminal-analog-applicability-and-generated-evidence-lineage', async () => {
    const f = await prepare(services), h = (await f.run()).hypotheses[0]; equal(h.analogs, f.pack.templates[0].analogs);
    assert(h.evidenceKind === 'generated-hypothesis' && h.templatePackKind === 'synthetic-fixture' && h.applicability.candidateValidation === 'not-evaluated');
    assert(h.reaction.evidence.provenance.origin === 'heuristic' && h.reaction.evidence.provenance.extraction === 'derived' && h.reaction.evidence.provenance.phaseMatch === 'unresolved');
    for (const id of [h.templateId, h.choiceId, h.analogs[0].id, f.candidate.id, f.candidate.generation.parent.structureId]) assert(h.reaction.evidence.provenance.inputIds.includes(id));
    assert(h.reaction.evidence.references.includes('source:terminal-analog') && h.conditionsStatus === 'inferred-from-template');
  });
  await observe('terminal-domain-family-and-element-abstention-before-balance', async () => {
    for (const mode of ['family', 'element']) {
      const f = await prepare(services, pack => { if (mode === 'family') pack.templates[0].domain.parentFamilies = ['family:other']; else pack.templates[0].domain.elements = ['K']; });
      const r = await f.run(); assert(r.hypotheses.length === 0 && r.decisions[0].disposition === 'outside-domain' && r.accounting.balanceOperations === 0);
    }
  });
  await observe('terminal-gas-reservoir-retains-unknown-and-unavailable-supply', async () => {
    for (const availability of ['unknown', 'unavailable'] as const) {
      const f = await prepare(services, pack => { const term = pack.templates[0].choices[0].reactants[1]; assert(term.kind === 'material');
        pack.templates[0].choices[0].reactants[1] = { ...term, species: { ...term.species, role: 'gas', state: { status: 'known', value: 'gas' } }, supply: { conditionRef: 'conditions:fixture', evidenceRef: 'source:terminal-analog', availability } }; });
      const h = (await f.run()).hypotheses[0]; assert(h.reaction.reactants[1].supply?.availability === availability);
      assert(h.processAssessment.checks.reaction.status === (availability === 'unavailable' ? 'fail' : 'unknown'));
      assert(h.processAssessment.checks.reaction.reasons.some(reason => reason.code === 'RESERVOIR_SUPPLY_UNRESOLVED'));
    }
  });
  await observe('terminal-gas-missing-supply-and-wrong-condition-never-conserved-pass', async () => {
    for (const supply of [null, { conditionRef: 'conditions:wrong', evidenceRef: 'source:terminal-analog', availability: 'available' as const }]) {
      const f = await prepare(services, pack => { const term = pack.templates[0].choices[0].reactants[1]; assert(term.kind === 'material');
        pack.templates[0].choices[0].reactants[1] = { ...term, species: { ...term.species, role: 'gas' }, ...(supply ? { supply } : {}) }; });
      const r = await f.run(); assert(r.hypotheses.length === 0 && r.decisions[0].disposition === 'balance-invalid');
    }
  });
  await observe('terminal-ambiguous-and-sign-incompatible-equations-refuse', async () => {
    const ambiguous = await prepare(services, pack => { pack.templates[0].choices[0] = choiceFor([k, cl], [species('coproduct:kcl', { K: '1', Cl: '1' })]); });
    assert((await ambiguous.run()).decisions[0].disposition === 'balance-ambiguous');
    const incompatible = await prepare(services, pack => { pack.templates[0].choices[0] = choiceFor([species('precursor:h', { H: '1' })]); });
    assert((await incompatible.run()).decisions[0].disposition === 'balance-sign-incompatible');
  });
  await observe('terminal-actual-planner-independent-precursor-routes-and-forward-evidence', async () => {
    const f = await prepare(services), before = f.index.producers.length, h = (await f.run()).hypotheses[0];
    routeCheck(h.precursorConnection.status === 'searched' && h.precursorConnection.result, 'TERMINAL_PRECURSOR_SEARCH_NOT_RUN');
    routeCheck(h.precursorConnection.result.outcomes.length === 2, 'TERMINAL_PRECURSOR_COUNT');
    for (const [i, outcome] of h.precursorConnection.result.outcomes.entries()) {
      routeCheck(outcome.state === 'found', i === 0 ? 'TERMINAL_PRECURSOR_0_NOT_FOUND' : 'TERMINAL_PRECURSOR_1_NOT_FOUND');
      routeCheck(outcome.routes.some(route => route.forward.checks.inventory.status === 'pass'), i === 0 ? 'TERMINAL_PRECURSOR_0_FORWARD_INVENTORY' : 'TERMINAL_PRECURSOR_1_FORWARD_INVENTORY');
      routeCheck(outcome.routes.some(route => route.producerIds.length === 1 && route.scenario.operations.length === 1 && route.forward.checks.process.status === 'pass' && route.forward.checks.phase.status === 'pass' && route.forward.checks.productQuality.status === 'pass'),
        i === 0 ? 'TERMINAL_PRECURSOR_0_PROCESS_EVIDENCE' : 'TERMINAL_PRECURSOR_1_PROCESS_EVIDENCE');
    }
    routeCheck(proposalCanonical(h.precursorConnection.exactDemands.map(demand => demand.coefficient)) === proposalCanonical(['1', '1/2']), 'TERMINAL_PRECURSOR_DEMANDS');
    routeCheck(h.precursorConnection.scope === 'independent-precursor-routes-without-joint-stock-allocation' && h.unresolved.completeCandidateRoute === 'not-established', 'TERMINAL_PRECURSOR_SCOPE');
    routeCheck(f.index.producers.length === before && !f.index.scope.allowedProducerIds.includes(h.id), 'TERMINAL_CATALOGUE_MUTATED');
  });
  await observe('terminal-direct-stock-precursors-retain-unknown-process-assessment', async () => {
    const f = await prepare(services, undefined, () => catalogue([k, cl], [], [lot(k, '2'), lot(cl, '2')])), h = (await f.run()).hypotheses[0];
    assert(h.precursorConnection.status === 'searched' && h.precursorConnection.result?.outcomes.length === 2);
    for (const outcome of h.precursorConnection.result.outcomes) {
      assert(outcome.state === 'missing_data' && outcome.routes.length === 0 && outcome.conditionalRoutes.length > 0);
      assert(outcome.conditionalRoutes.every(route => route.forward.checks.inventory.status === 'pass' && route.forward.checks.process.status === 'unknown'
        && route.forward.checks.process.reasons.some(reason => reason.code === 'STOCK_PRODUCT_ASSESSMENT_UNSUPPORTED')));
    }
    assert(h.classification === 'incomplete' && h.unresolved.completeCandidateRoute === 'not-established');
  });
  await observe('terminal-missing-and-reactant-route-and-species-identity-remain-missing', async () => {
    const missingRoute = await prepare(services, undefined, () => catalogue([k, cl], [], [lot(k, '2')]));
    const a = (await missingRoute.run()).hypotheses[0]; assert(a.precursorConnection.status === 'searched' && a.precursorConnection.result?.outcomes.some(outcome => outcome.state === 'no_route_in_scope'));
    const missingIdentity = await prepare(services, undefined, () => catalogue([k], [], [lot(k, '2')]));
    assert((await missingIdentity.run()).hypotheses[0].precursorConnection.status === 'missing-species-or-state');
  });
  await observe('terminal-powder-cannot-satisfy-film-crystal-or-dense-product', async () => {
    const f = await prepare(services);
    for (const requiredForm of ['film', 'single-crystal', 'dense-ceramic'] as const) {
      const input = clone(f.input); input.requiredForm = requiredForm; const h = (await f.run(input)).hypotheses[0];
      assert(h.processAssessment.checks.form.status === 'fail' && h.requiredOperationCheck.missing.includes(requiredForm === 'dense-ceramic' ? 'densification' : 'growth'));
      assert(h.classification === 'incomplete');
    }
  });
  await observe('terminal-explicit-growth-purification-remain-inferred-and-unknown', async () => {
    const f = await prepare(services, pack => {
      const choice = pack.templates[0].choices[0], recipe = mutable(choice.recipe), before = recipe.states.find(state => state.id === choice.targetOutputStateId)!;
      const isolated = { ...mutable(before), id: 'state:purified' }, grown = { ...mutable(before), id: 'state:grown', form: { status: 'known' as const, value: 'single-crystal' } };
      const base = recipe.steps[0];
      const make = (id: string, operation: 'purification' | 'growth', input: string, output: string) => { const step = mutable(base); step.id = id; step.operation = operation; delete step.reactionId;
        step.inputs = [{ stateId: input, amount: { status: 'unknown', reasons: ['Fixture'] } }]; step.outputs = [{ stateId: output, amount: { status: 'unknown', reasons: ['Fixture'] } }]; return step; };
      recipe.states.push(isolated, grown); recipe.steps.push(make('step:purify', 'purification', before.id, isolated.id), make('step:grow', 'growth', isolated.id, grown.id));
      recipe.outputs = [grown.id]; choice.targetOutputStateId = grown.id; choice.requiredOperations = ['purification', 'growth']; choice.recipe = recipe;
    });
    const input = clone(f.input); input.requiredForm = 'single-crystal'; const h = (await f.run(input)).hypotheses[0];
    assert(h.requiredOperationCheck.missing.length === 0 && h.processAssessment.checks.form.status === 'unknown' && h.recipe.steps.some(step => step.operation === 'growth'));
    assert(h.unresolved.growthConditions === 'unknown' && h.classification === 'incomplete');
  });
  await observe('terminal-analog-yields-purity-times-and-energy-never-inherited', async () => {
    const f = await prepare(services), h = (await f.run()).hypotheses[0];
    for (const step of h.recipe.steps) { assert(step.elapsedSeconds.status === 'unknown' && step.activeLaborSeconds.status === 'unknown' && step.batchLoad.status === 'unknown' && step.equipment.capacity.status === 'unknown');
      assert(Object.values(step.fractions).every(fraction => fraction.status === 'unknown') && step.compatibility.status === 'unknown'); }
    assert(h.recipe.states.every(state => state.purity.status === 'unknown' && state.dimensions.status === 'unknown' && state.evidence.status === 'assumption'));
    assert(h.reaction.thermodynamics === undefined && h.unresolved.thermodynamics === 'not-evaluated' && h.unresolved.manufacturingYield === 'unknown');
    assert(f.pack.templates[0].choices[0].recipe.steps[0].fractions.conversion.status === 'known');
  });
  await observe('terminal-scaled-explicit-choice-duplicates-accounted', async () => {
    const f = await prepare(services, pack => { const second = clone(pack.templates[0].choices[0]); second.id = 'choice:two'; second.reactants = second.reactants.map(term => ({ ...term, coefficient: '7' })); pack.templates[0].choices.push(second); });
    const r = await f.run(); assert(r.hypotheses.length === 1 && r.accounting.duplicates === 1 && r.decisions[1].disposition === 'duplicate' && r.decisions[1].duplicateOf === r.hypotheses[0].id);
    equal(r.hypotheses[0].equivalentChoiceIds, ['choice:one', 'choice:two']); equal(r.hypotheses[0].analogs, f.pack.templates[0].analogs);
  });
  await observe('terminal-distinct-processing-requirements-and-output-bindings-not-duplicates', async () => {
    const operations = await prepare(services, pack => { const second = clone(pack.templates[0].choices[0]); second.id = 'choice:two'; second.requiredOperations = ['purification']; pack.templates[0].choices.push(second); });
    const a = await operations.run(); assert(a.hypotheses.length === 2 && a.accounting.duplicates === 0);
    equal(a.hypotheses[0].requiredOperationCheck.missing, []); equal(a.hypotheses[1].requiredOperationCheck.missing, ['purification']);
    equal(a.hypotheses.map(hypothesis => hypothesis.equivalentChoiceIds), [['choice:one'], ['choice:two']]);
    const outputs = await prepare(services, pack => {
      const first = pack.templates[0].choices[0], recipe = mutable(first.recipe), powder = recipe.states.find(state => state.id === first.targetOutputStateId)!;
      const film = { ...mutable(powder), id: 'state:film', form: { status: 'known' as const, value: 'film' } }, step = mutable(recipe.steps[0]);
      step.id = 'step:film'; step.operation = 'growth'; delete step.reactionId;
      step.inputs = [{ stateId: powder.id, amount: { status: 'unknown', reasons: ['Fixture'] } }]; step.outputs = [{ stateId: film.id, amount: { status: 'unknown', reasons: ['Fixture'] } }];
      recipe.states.push(film); recipe.steps.push(step); recipe.outputs.push(film.id); first.recipe = recipe;
      const second = clone(first); second.id = 'choice:two'; second.targetOutputStateId = film.id; pack.templates[0].choices.push(second);
    });
    const input = clone(outputs.input); input.requiredForm = 'film'; const b = await outputs.run(input);
    assert(b.hypotheses.length === 2 && b.accounting.duplicates === 0);
    assert(b.hypotheses[0].processAssessment.checks.form.status === 'fail' && b.hypotheses[1].processAssessment.checks.form.status !== 'fail');
    assert(b.hypotheses[0].processAssessment.outputStateId !== b.hypotheses[1].processAssessment.outputStateId);
  });
  await observe('terminal-exact-planner-demands-never-round-third-to-decimal', async () => {
    const triple = species('precursor:cl3', { Cl: '3' });
    const f = await prepare(services, pack => { pack.templates[0].choices[0] = choiceFor([k, triple]); }, () => catalogue([k, triple], [], [lot(k, '2'), lot(triple, '2')]));
    const h = (await f.run()).hypotheses[0]; assert(h.precursorConnection.status === 'unsupported-exact-demand' && h.precursorConnection.result === null);
    equal(h.precursorConnection.exactDemands.map(demand => demand.coefficient), ['1', '1/3']);
  });
  await observe('terminal-template-and-generation-snapshots-immutable', async () => {
    const f = await prepare(services), batchBefore = clone(f.batch), packBefore = clone(f.pack);
    f.pack.templates[0].domain.elements = ['H']; f.pack.templates[0].analogs[0].applicability = 'Changed caller';
    const r = await f.run(); equal(r.batch, batchBefore); equal(r.templatePack, packBefore); assert(Object.isFrozen(r) && Object.isFrozen(r.hypotheses[0].reaction.products));
    assert(r.batch.candidates[0].geometryStatus === 'hypothetical_unrelaxed' && r.batch.candidates[0].structure.symmetry.status === 'not-assigned');
  });
  await observe('terminal-global-attempt-hypothesis-site-and-arithmetic-budgets', async () => {
    const f = await prepare(services, pack => { const second = clone(pack.templates[0].choices[0]); second.id = 'choice:two'; const recipe = mutable(second.recipe); recipe.steps[0].conditions.atmosphere = { status: 'known', value: 'other-synthetic' }; second.recipe = recipe; pack.templates[0].choices.push(second); });
    for (const [key, stop] of [['maxAttempts', 'attempt-budget'], ['maxHypotheses', 'hypothesis-budget'], ['maxSiteVisits', 'site-budget'], ['maxBalanceOperations', 'balance-budget']] as const) {
      const input = clone(f.input); input.budget[key] = 1; const r = await f.run(input); assert(r.accounting.stop === stop);
      assert(r.accounting.visited + r.accounting.unvisited === 2 && r.accounting[key === 'maxBalanceOperations' ? 'balanceOperations' : key === 'maxSiteVisits' ? 'siteVisits' : key === 'maxHypotheses' ? 'retained' : 'visited'] <= 1);
    }
    const single = await prepare(services), exhausted = clone(single.input); exhausted.budget.maxBalanceOperations = 1;
    const last = await single.run(exhausted);
    assert(last.accounting.stop === 'balance-budget' && last.accounting.visited === 1 && last.accounting.unvisited === 0);
    assert(last.accounting.balanceRejected === 1 && last.accounting.balanceOperations === 1 && last.hypotheses.length === 0);
    assert(last.decisions[0].disposition === 'balance-unsupported' && last.decisions[0].diagnosticCodes?.includes('RESOURCE_LIMIT'));
    const tooLarge = clone(f.input); tooLarge.budget.maxAttempts = terminalHypothesisProfile.maxAttempts + 1; await rejects(() => f.run(tooLarge), 'RESOURCE_LIMIT');
  });
  await observe('terminal-route-target-and-call-budgets-leave-explicit-unevaluated', async () => {
    const f = await prepare(services, pack => { const second = clone(pack.templates[0].choices[0]); second.id = 'choice:two'; const recipe = mutable(second.recipe); recipe.steps[0].conditions.atmosphere = { status: 'known', value: 'other-synthetic' }; second.recipe = recipe; pack.templates[0].choices.push(second); });
    const targets = clone(f.input); targets.budget.maxRouteTargets = 1; const a = await f.run(targets); assert(a.accounting.routeCalls === 0 && a.hypotheses.every(h => h.precursorConnection.status === 'budget-not-evaluated'));
    const calls = clone(f.input); calls.budget.maxRouteCalls = 1; const b = await f.run(calls); assert(b.accounting.routeCalls === 1 && b.hypotheses[1].precursorConnection.status === 'budget-not-evaluated');
  });
  await observe('terminal-cooperative-cancellation-retains-no-partial-hypothesis', async () => {
    const f = await prepare(services);
    const cancelled = await f.authority.generate(f.proposalAuthority, f.batch, f.token, f.index, f.input, { ...servicesClock(services), signal: { aborted: true } });
    assert(cancelled.accounting.stop === 'cancelled' && cancelled.hypotheses.length === 0 && cancelled.accounting.visited === 0 && cancelled.accounting.unvisited === 1);
    const signal = { aborted: false }; let yields = 0;
    const partial = await f.authority.generate(f.proposalAuthority, f.batch, f.token, f.index, f.input, { ...servicesClock(services), signal, yieldControl: async () => { yields++; if (yields === 2) signal.aborted = true; } });
    assert(partial.accounting.stop === 'cancelled' && partial.accounting.visited === 1 && partial.accounting.cancelledAttempts === 1 && partial.hypotheses.length === 0 && partial.accounting.routeCalls === 1);
  });
}
