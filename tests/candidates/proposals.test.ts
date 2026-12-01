import type { Element } from '../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../packages/contracts/src/json.ts';
import { ProposalAuthority, proposalCanonical, proposalProfile, type AdmittedPrototype, type ProposalBatch, type PrototypeBundle, type SelectionPolicy } from '../../packages/candidates/src/proposals.ts';
import { assert, clone, equal, expandParent, fixture, rejects, request, type Services } from './fixtures.ts';
export async function runProposalChecks(services: Services, observe: (name: string, run: () => Promise<void>) => Promise<void>) {
  await observe('exact-native-pair-pin-and-opaque-token-required', async () => {
    const f = await fixture(services), token = await f.admit(); assert(token.scope === 'synthetic-fixture');
    const empty = new ProposalAuthority([], services); await rejects(() => empty.admit(f.parent, f.policy), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(clone(token), request()), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate({ ...token, scope: 'reviewed-source-prototype' } as AdmittedPrototype, request()), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => empty.generate(token, request()), 'PROTOTYPE_NOT_ADMITTED');
  });
  await observe('source-family-policy-and-native-pin-alias-tampering-rejects', async () => {
    const f = await fixture(services);
    const changed = clone(f.parent); changed.family = 'family:reviewed-looking-label'; await rejects(() => f.authority.admit(changed, f.policy), 'PROTOTYPE_NOT_ADMITTED');
    changed.family = f.parent.family; changed.structure.lattice.vectors[0][0] += 0.01; await rejects(() => f.authority.admit(changed, f.policy), 'PROTOTYPE_NOT_ADMITTED');
    const policy = clone(f.policy); policy.groups[0].allowedElements.push('Li'); await rejects(() => f.authority.admit(f.parent, policy), 'PROTOTYPE_NOT_ADMITTED');
    f.pins[0].prototypeSHA256 = 'f'.repeat(64); assert((await f.admit()).prototypeSHA256 === f.policy.prototypeSHA256);
  });
  await observe('whole-site-stoichiometry-proportion-identity-and-real-contracts', async () => {
    const f = await fixture(services), token = await f.admit(), batch = await f.authority.generate(token, request());
    assert(batch.accounting.stop === 'complete' && batch.accounting.visitedTuples === 4 && batch.accounting.retained === 3 && batch.accounting.unchangedSource === 1);
    const stoichiometries = batch.candidates.map(item => proposalCanonical(item.composition.elements)).sort();
    const canonical = (elements: { element: Element; amount: string }[]) => elements.sort((a, b) => services.contracts.elements.indexOf(a.element) - services.contracts.elements.indexOf(b.element));
    equal(stoichiometries, [canonical([{ element: 'K', amount: '1' }, { element: 'Cl', amount: '1' }]), canonical([{ element: 'Na', amount: '1' }, { element: 'Br', amount: '1' }]), canonical([{ element: 'K', amount: '1' }, { element: 'Br', amount: '1' }])].map(proposalCanonical).sort());
    const ids = new Set<string>();
    for (const item of batch.candidates) {
      assert(services.contracts.validateComposition(item.composition) && services.contracts.validatePhase(item.phase) && services.contracts.validateStructure(item.structure));
      equal(item.structure.lattice, f.parent.structure.lattice); equal(item.structure.sites.map(site => site.fractional), f.parent.structure.sites.map(site => site.fractional));
      assert(item.phase.compositionId === item.composition.id && item.structure.phaseId === item.phase.id && item.phase.structureIds[0] === item.structure.id);
      for (const id of [item.id, item.composition.id, item.phase.id, item.structure.id, ...item.structure.sites.map(site => site.id)]) { assert(!ids.has(id)); ids.add(id); }
      assert(item.geometryStatus === 'hypothetical_unrelaxed' && item.structure.provenance.origin === 'heuristic' && item.structure.provenance.phaseMatch === 'unresolved');
      assert(item.structure.symmetry.status === 'not-assigned' && item.structure.symmetry.number === undefined); equal(item.inheritedProperties, []);
      equal(item.generation.canonicalComposition, item.composition.elements); assert(item.referenceComparison === 'not-performed');
      assert(item.generation.siteLineage.every((lineage, index) => lineage.parentSiteId === f.parent.structure.sites[index].id && lineage.siteId === item.structure.sites[index].id));
    }
    inspectJson(batch, { maxBytes: 1048576, maxNodes: 50000 });
  });
  await observe('deterministic-seed-run-content-identities-and-ordered-traversal', async () => {
    const f = await fixture(services), token = await f.admit();
    const a = await f.authority.generate(token, request()), b = await f.authority.generate(token, request()); equal(a, b);
    assert(new Set(a.decisions.map(item => item.tupleIndex)).size === 4);
    const changedSeed = await f.authority.generate(token, request('seed:two')), changedRun = await f.authority.generate(token, request('seed:one', 'run:other'));
    assert(a.candidates.every(item => !changedSeed.candidates.some(other => item.id === other.id) && !changedRun.candidates.some(other => item.id === other.id)));
    equal(a.candidates.map(item => item.generation.fingerprint).sort(), changedSeed.candidates.map(item => item.generation.fingerprint).sort());
    equal(a.candidates.map(item => item.generation.fingerprint).sort(), changedRun.candidates.map(item => item.generation.fingerprint).sort());
  });
  await observe('admitted-source-snapshots-immutable-and-no-parent-data-alias', async () => {
    const f = await fixture(services), original = clone(f.parent), token = await f.admit();
    f.parent.structure.sites[0].fractional[0] = 0.25; f.parent.composition.formulaLabel = 'Changed caller'; f.policy.groups[0].allowedElements = ['Li'];
    const batch = await f.authority.generate(token, request()); equal(batch.parentPrototype, original);
    assert(Object.isFrozen(batch) && Object.isFrozen(batch.candidates[0].structure.sites[0].fractional) && Object.isFrozen(batch.parentPrototype.structure.lattice));
    assert(!Object.isFrozen(f.parent));
  });
  await observe('partial-mixed-nonperiodic-and-nominally-inconsistent-parents-refuse', async () => {
    const mutations: [(parent: PrototypeBundle, policy: SelectionPolicy) => void, string][] = [
      [p => { p.structure.sites[0].species[0].occupancy = 0.5; }, 'UNSUPPORTED'],
      [p => { p.structure.sites[0].species = [{ element: 'Na', occupancy: 0.5 }, { element: 'K', occupancy: 0.5 }]; }, 'UNSUPPORTED'],
      [p => { p.structure.periodic[2] = false; }, 'UNSUPPORTED'], [p => { p.composition.basisStatus = 'unknown'; }, 'UNSUPPORTED'],
      [p => { p.composition.elements[0].amount = '1'; }, 'VALIDATION_FAILED'], [p => { p.structure.phaseId = 'phase:other'; }, 'VALIDATION_FAILED'],
      [p => { p.phase.compositionId = 'composition:other'; }, 'VALIDATION_FAILED'], [p => { p.phase.structureIds = []; }, 'VALIDATION_FAILED'],
      [p => { p.phase.structureIds.push('structure:unbound'); }, 'VALIDATION_FAILED'],
      [p => { p.structure.lattice.vectors[2][2] = -5; }, 'VALIDATION_FAILED'],
    ];
    for (const [mutate, code] of mutations) { const f = await fixture(services, mutate); await rejects(f.admit, code); }
  });
  await observe('groups-elements-count-bounds-and-private-ceilings-cannot-expand', async () => {
    const mutations: ((parent: PrototypeBundle, policy: SelectionPolicy) => void)[] = [
      (_p, x) => { x.limits.maxCandidates = 129; }, (_p, x) => { x.limits.maxSites = 257; }, (_p, x) => { x.limits.maxTuples = 4097; }, (_p, x) => { x.limits.maxSiteVisits = 32769; },
      (_p, x) => { x.groups[1].siteIds = ['site:cation']; }, (_p, x) => { x.groups[0].siteIds = ['site:absent']; },
      (_p, x) => { x.groups[0].allowedElements = ['Na', 'Na']; }, (_p, x) => { x.groups[0].allowedElements = ['Xx' as Element]; },
      (_p, x) => { x.compositionLimits.counts = [{ element: 'K', minimum: 2, maximum: 1 }]; },
    ];
    for (const mutate of mutations) { const f = await fixture(services, mutate); await rejects(f.admit, 'VALIDATION_FAILED'); }
    const f = await fixture(services), token = await f.admit();
    for (const budget of [{ maxCandidates: 129 }, { maxTuples: 4097 }, { maxSiteVisits: 32769 }, { maxCandidates: 0 }, { maxTuples: 1.5 }]) await rejects(() => f.authority.generate(token, { ...request(), budget: { ...request().budget, ...budget } }), 'VALIDATION_FAILED');
    assert(Object.isFrozen(proposalProfile) && Reflect.set(proposalProfile, 'maxCandidates', 1000) === false);
  });
  await observe('cartesian-product-size-and-256-site-admission-limits', async () => {
    const tooMany = await fixture(services, (p, x) => { expandParent(p, 4); x.groups = p.structure.sites.map(site => ({ id: 'group:' + site.id, siteIds: [site.id], allowedElements: services.contracts.elements.slice(0, 16) as Element[] })); });
    await rejects(tooMany.admit, 'RESOURCE_LIMIT');
    const atLimit = await fixture(services, (p, x) => { expandParent(p, 256); x.groups = [{ id: 'group:first', siteIds: ['site:0'], allowedElements: ['K'] }]; });
    const batch = await atLimit.authority.generate(await atLimit.admit(), request()); assert(batch.candidates.length === 1 && batch.candidates[0].structure.sites.length === 256);
    const beyond = await fixture(services, (p, x) => { expandParent(p, 257); x.groups = [{ id: 'group:first', siteIds: ['site:0'], allowedElements: ['K'] }]; }); await rejects(beyond.admit, 'VALIDATION_FAILED');
  });
  await observe('whole-group-decoration-keeps-unselected-sites-and-exact-cell-counts', async () => {
    const f = await fixture(services, (p, x) => { expandParent(p, 4); x.groups = [{ id: 'group:cations', siteIds: ['site:0', 'site:2'], allowedElements: ['K'] }]; });
    const batch = await f.authority.generate(await f.admit(), request()); assert(batch.candidates.length === 1);
    const item = batch.candidates[0]; assert(item.structure.sites[0].species[0].element === 'K' && item.structure.sites[2].species[0].element === 'K');
    assert(item.structure.sites[1].species[0].element === 'Cl' && item.structure.sites[3].species[0].element === 'Cl');
    assert(item.composition.elements.every(entry => entry.amount === '2')); assert(item.generation.transforms[0].sites.length === 2);
  });
  await observe('same-composition-different-decorations-not-falsely-deduplicated', async () => {
    const f = await fixture(services, (p, x) => { expandParent(p, 4); x.groups = [0, 2].map(index => ({ id: 'group:' + index, siteIds: ['site:' + index], allowedElements: ['Na', 'K'] })); });
    const batch = await f.authority.generate(await f.admit(), request());
    const mixed = batch.candidates.filter(item => item.composition.elements.some(entry => entry.element === 'Na' && entry.amount === '1'));
    assert(mixed.length === 2 && mixed[0].generation.fingerprint !== mixed[1].generation.fingerprint); assert(batch.accounting.duplicates === 0);
  });
  await observe('finite-request-budgets-partial-accounting-and-128-retained-ceiling', async () => {
    const f = await fixture(services), token = await f.admit();
    const candidate = await f.authority.generate(token, { ...request(), budget: { ...request().budget, maxCandidates: 1 } }); assert(candidate.accounting.stop === 'candidate-budget' && candidate.accounting.retained === 1 && candidate.accounting.unvisitedTuples > 0);
    const tuple = await f.authority.generate(token, { ...request(), budget: { ...request().budget, maxTuples: 1 } }); assert(tuple.accounting.stop === 'tuple-budget' && tuple.accounting.visitedTuples === 1 && tuple.accounting.siteVisits === 2 && tuple.accounting.unvisitedTuples === 3);
    const site = await f.authority.generate(token, { ...request(), budget: { ...request().budget, maxSiteVisits: 1 } }); assert(site.accounting.stop === 'site-budget' && site.accounting.visitedTuples === 0 && site.accounting.unvisitedTuples === 4);
    const wide = await fixture(services, (p, x) => { expandParent(p, 8); x.groups = p.structure.sites.map(site => ({ id: 'group:' + site.id, siteIds: [site.id], allowedElements: ['Na', 'K'] })); });
    const full = await wide.authority.generate(await wide.admit(), request()); assert(full.candidates.length === 128 && full.accounting.stop === 'candidate-budget' && full.accounting.unvisitedTuples === 128);
  });
  await observe('cancel-before-work-and-after-yield-preserves-partial-accounting', async () => {
    const signal = { aborted: true }, f = await fixture(services), token = await f.admit();
    const empty = await f.authority.generate(token, request(), { signal }); assert(empty.accounting.stop === 'cancelled' && empty.accounting.visitedTuples === 0);
    let yields = 0; signal.aborted = false;
    const yielding = await fixture({ ...services, yieldControl: async () => { if (++yields === 2) signal.aborted = true; } });
    const partial = await yielding.authority.generate(await yielding.admit(), request(), { signal }); assert(partial.accounting.stop === 'cancelled' && partial.accounting.visitedTuples === 1 && partial.accounting.unvisitedTuples === 3);
  });
  await observe('cancel-during-hash-retains-no-half-created-candidate', async () => {
    const signal = { aborted: false }; let armed = false;
    const f = await fixture({ ...services, hash: async text => { if (armed && text.includes('exact-represented-cell-v1')) signal.aborted = true; return services.hash(text); } });
    const token = await f.admit(); armed = true;
    const batch = await f.authority.generate(token, request(), { signal }); assert(batch.accounting.stop === 'cancelled' && batch.accounting.cancelledTuples === 1 && batch.accounting.visitedTuples === 1 && batch.candidates.length === 0);
  });
  await observe('only-one-prior-native-issued-batch-can-supply-explicit-duplicate-scope', async () => {
    const f = await fixture(services), token = await f.admit(), a = await f.authority.generate(token, request());
    const b = await f.authority.generate(token, request(), { previousBatch: a }); assert(b.accounting.retained === 0 && b.accounting.duplicates === 3 && b.accounting.unchangedSource === 1 && b.accounting.stop === 'complete');
    assert(b.decisions.filter(item => item.disposition === 'duplicate').every(item => a.candidates.some(parent => item.duplicateOf === parent.id)));
    assert(b.duplicateScope.kind === 'one-prior-issued-batch-and-current-batch' && b.referenceComparison === 'not-performed');
    await rejects(() => f.authority.generate(token, request(), { previousBatch: clone(a) }), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => f.authority.generate(token, request('seed:other'), { previousBatch: a }), 'PROTOTYPE_NOT_ADMITTED');
    const otherToken = await f.admit(); await rejects(() => f.authority.generate(otherToken, request(), { previousBatch: a }), 'PROTOTYPE_NOT_ADMITTED');
  });
  await observe('composition-limits-filter-generated-cells-without-inventing-physics', async () => {
    const f = await fixture(services, (_p, x) => { x.compositionLimits.counts = [{ element: 'K', minimum: 1, maximum: 1 }]; });
    const batch = await f.authority.generate(await f.admit(), request()); assert(batch.accounting.retained === 2 && batch.accounting.compositionLimited === 1 && batch.accounting.unchangedSource === 1);
    assert(batch.candidates.every(item => item.composition.elements.some(entry => entry.element === 'K' && entry.amount === '1')));
  });
  await observe('wire-accessors-extra-fields-and-serialization-tampering-reject', async () => {
    const f = await fixture(services); let calls = 0;
    const accessor = Object.defineProperty({}, 'schema', { enumerable: true, get() { calls++; return 1; } }); await rejects(() => f.authority.admit(accessor, f.policy), 'SERIALIZATION_INVALID'); assert(calls === 0);
    await rejects(() => f.authority.admit({ ...f.parent, approved: true }, f.policy), 'VALIDATION_FAILED');
    const token = await f.admit(); await rejects(() => f.authority.generate(token, { ...request(), inheritedProperties: ['fake'] } as unknown as ReturnType<typeof request>), 'VALIDATION_FAILED');
    const cycle: { value?: unknown } = {}; cycle.value = cycle; await rejects(() => f.authority.admit(cycle, f.policy), 'SERIALIZATION_INVALID');
  });
}
