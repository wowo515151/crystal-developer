import type { Composition, Element, Site } from '../../packages/contracts/generated/dtos.js';
import { CandidateScreenAuthority, candidateScopeProfile, type OxidationPolicy, type ReferenceCollection, type ReferenceEntry } from '../../packages/candidates/src/screen.ts';
import { ProposalAuthority, proposalCanonical, type PrototypeBundle, type SelectionPolicy } from '../../packages/candidates/src/proposals.ts';
import { assert, clone, equal, fixture, rejects, request, type Services } from '../candidates/fixtures.ts';

function reference(candidate: { composition: Composition; phase: ReferenceEntry['phase']; structure: ReferenceEntry['structure'] }, index = 0): ReferenceEntry {
  const entry = { id: 'reference:' + index, composition: clone(candidate.composition), phase: clone(candidate.phase), structure: clone(candidate.structure) };
  entry.composition.id = 'reference:composition:' + index; entry.phase.id = 'reference:phase:' + index; entry.structure.id = 'reference:structure:' + index;
  entry.phase.compositionId = entry.composition.id; entry.phase.structureIds = [entry.structure.id]; entry.structure.phaseId = entry.phase.id;
  entry.structure.sites.forEach((site, i) => { site.id = 'reference:site:' + index + ':' + i; });
  return entry;
}
const collection = (entries: ReferenceEntry[]): ReferenceCollection => ({ schema: 1, id: 'collection:synthetic', version: 'version:1',
  snapshotDate: '2026-12-01', sourceIds: ['source:synthetic-fixture'], searchScope: 'Only explicitly enumerated synthetic reference cells.', entries });
async function screenFixture(services: Services, mutate?: (parent: PrototypeBundle, policy: SelectionPolicy) => void) {
  const f = await fixture(services, (parent, policy) => {
    parent.structure.lattice.vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    parent.structure.sites[1].fractional = [0.5, 0, 0];
    policy.groups = [{ id: 'group:cation', siteIds: ['site:cation'], allowedElements: ['K'] }];
    mutate?.(parent, policy);
  });
  const batch = await f.authority.generate(await f.admit(), request()); assert(batch.candidates.length > 0);
  return { ...f, batch, candidate: batch.candidates[0] };
}
async function scoped(services: Services, refs: ReferenceCollection, oxidation: OxidationPolicy | null = null) {
  const pins = [{ referenceSHA256: await services.hash(proposalCanonical(refs)), referenceKind: 'synthetic-fixture' as const,
    oxidationSHA256: oxidation && await services.hash(proposalCanonical(oxidation)), oxidationKind: oxidation ? 'synthetic-fixture' as const : null }];
  const authority = new CandidateScreenAuthority(pins, services), token = await authority.admitReference(refs, oxidation);
  return { authority, token, pins };
}
const states = (oxidation = -1): OxidationPolicy => ({ schema: 1, id: 'oxidation:synthetic', states: [{ element: 'K', oxidation: 1 }, { element: 'Cl', oxidation }] });
export async function runCandidateScopeChecks(services: Services, observe: (name: string, run: () => Promise<void>) => Promise<void>) {
  await observe('native-issued-batch-and-owner-required-without-regeneration', async () => {
    const f = await screenFixture(services), s = await scoped(services, collection([]));
    await rejects(() => s.authority.screen(f.authority, clone(f.batch), s.token), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => s.authority.screen(new ProposalAuthority([], services), f.batch, s.token), 'PROTOTYPE_NOT_ADMITTED');
    await rejects(() => s.authority.screen(f.authority, f.batch, clone(s.token)), 'REFERENCE_NOT_ADMITTED');
    const report = await s.authority.screen(f.authority, f.batch, s.token); assert(report.batch === f.batch && report.batch.accounting.visitedTuples === 1);
  });
  await observe('reference-hash-token-owner-and-native-pin-binding', async () => {
    const f = await screenFixture(services), refs = collection([reference(f.candidate)]), s = await scoped(services, refs);
    const changed = clone(refs); changed.version = 'version:2'; await rejects(() => s.authority.admitReference(changed), 'REFERENCE_NOT_ADMITTED');
    await rejects(() => new CandidateScreenAuthority([], services).admitReference(refs), 'REFERENCE_NOT_ADMITTED');
    const other = await scoped(services, refs); await rejects(() => other.authority.screen(f.authority, f.batch, s.token), 'REFERENCE_NOT_ADMITTED');
    s.pins[0].referenceSHA256 = 'f'.repeat(64); assert((await s.authority.admitReference(refs)).collectionId === refs.id);
  });
  await observe('exact-frame-new-reference-identities-and-reordered-sites-match', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate); ref.structure.sites.reverse();
    const s = await scoped(services, collection([ref])), report = await s.authority.screen(f.authority, f.batch, s.token);
    const decision = report.decisions[0]; assert(decision.referenceComparison.status === 'found-arrangement-in-searched-reference-scope');
    assert(decision.geometry === 'clear-in-supported-screen' && decision.referenceComparison.completeEquivalence === 'unknown');
    assert(report.reference.entries[0].id === ref.id && report.reference.entries[0].structure.id !== f.candidate.structure.id);
  });
  await observe('periodic-integer-wrapping-and-common-translation-match', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate);
    ref.structure.sites[0].fractional = [0.75, -2, 3]; ref.structure.sites[1].fractional = [-0.75, 1, -4];
    const s = await scoped(services, collection([ref]));
    assert((await s.authority.screen(f.authority, f.batch, s.token)).decisions[0].referenceComparison.comparisons[0].result === 'matched');
  });
  await observe('frozen-inclusive-coordinate-tolerance-and-outside-case', async () => {
    const f = await screenFixture(services);
    for (const [offset, expected] of [[0.001, 'matched'], [0.00101, 'no-match-in-supported-procedure']] as const) {
      const ref = reference(f.candidate); ref.structure.sites[1].fractional[1] = offset;
      const s = await scoped(services, collection([ref]));
      assert((await s.authority.screen(f.authority, f.batch, s.token)).decisions[0].referenceComparison.comparisons[0].result === expected);
    }
  });
  await observe('bipartite-assignment-recovers-greedy-trap', async () => {
    const f = await screenFixture(services, (p, policy) => {
      p.structure.sites = [{ id: 'site:cation', fractional: [0, 0, 0], species: [{ element: 'Na', occupancy: 1 }] },
        { id: 'site:cl1', fractional: [0.5, 0, 0], species: [{ element: 'Cl', occupancy: 1 }] },
        { id: 'site:cl2', fractional: [0.499, 0, 0], species: [{ element: 'Cl', occupancy: 1 }] }];
      p.composition.elements = [{ element: 'Na', amount: '1' }, { element: 'Cl', amount: '2' }]; policy.compositionLimits.maxDistinctElements = 2;
    });
    const ref = reference(f.candidate); ref.structure.sites[1].fractional[0] = 0.4995; ref.structure.sites[2].fractional[0] = 0.5005;
    const s = await scoped(services, collection([ref])), d = (await s.authority.screen(f.authority, f.batch, s.token)).decisions[0];
    assert(d.referenceComparison.comparisons[0].result === 'matched'); assert(d.geometry === 'collision');
  });
  await observe('known-composition-distinct-arrangement-remains-unresolved', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate); ref.structure.sites[1].fractional = [0.25, 0, 0];
    const s = await scoped(services, collection([ref])), d = (await s.authority.screen(f.authority, f.batch, s.token)).decisions[0];
    assert(d.referenceComparison.status === 'known-composition-arrangement-unresolved' && d.referenceComparison.comparisons[0].result === 'no-match-in-supported-procedure');
    assert(d.derivative === 'whole-site-substitution-of-admitted-parent' && d.referenceComparison.completeEquivalence === 'unknown');
  });
  await observe('exact-rational-proportional-composition-and-label-ignored', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate);
    ref.composition.elements.forEach(entry => { entry.amount = '9007199254740993/2'; }); ref.composition.formulaLabel = 'Unparsed label';
    const s = await scoped(services, collection([ref])); assert((await s.authority.screen(f.authority, f.batch, s.token)).decisions[0].referenceComparison.compositionMatches.length === 1);
    ref.composition.elements[0].amount = '1'; const bad = await scoped(services, collection([]));
    const pins = [{ referenceSHA256: await services.hash(proposalCanonical(collection([ref]))), referenceKind: 'synthetic-fixture' as const, oxidationSHA256: null, oxidationKind: null }];
    await rejects(() => new CandidateScreenAuthority(pins, services).admitReference(collection([ref])), 'VALIDATION_FAILED'); assert(bad.token.collectionId.length > 0);
  });
  await observe('absent-composition-report-retains-declared-search-scope', async () => {
    const f = await screenFixture(services), s = await scoped(services, collection([])), report = await s.authority.screen(f.authority, f.batch, s.token);
    assert(report.decisions[0].referenceComparison.status === 'not-found-in-searched-reference-scope');
    assert(report.reference.snapshotDate === '2026-12-01' && report.reference.version === 'version:1' && report.reference.sourceIds[0] === 'source:synthetic-fixture');
    assert(report.referenceSHA256 === s.token.referenceSHA256 && report.referenceKind === 'synthetic-fixture');
  });
  await observe('supercell-equivalence-and-different-lattice-remain-unknown', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate), original = clone(ref.structure.sites);
    ref.structure.lattice.vectors[0][0] = 2;
    const sites: Site[] = original.flatMap((site, index) => [0, 1].map(image => ({ ...clone(site), id: 'super:' + index + ':' + image,
      fractional: [(site.fractional[0] + image) / 2, site.fractional[1], site.fractional[2]] })));
    ref.structure.sites = [sites[0], ...sites.slice(1)];
    const s = await scoped(services, collection([ref])); assert((await s.authority.screen(f.authority, f.batch, s.token)).decisions[0].referenceComparison.comparisons[0].result === 'unknown-unsupported');
  });
  await observe('rotated-axes-and-skew-cells-never-use-diagonal-shortcut', async () => {
    const f = await screenFixture(services), ref = reference(f.candidate); ref.structure.lattice.vectors = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
    const s = await scoped(services, collection([ref])); assert((await s.authority.screen(f.authority, f.batch, s.token)).decisions[0].referenceComparison.comparisons[0].result === 'unknown-unsupported');
    const skew = await screenFixture(services, p => { p.structure.lattice.vectors = [[1, 0, 0], [0.99, 0.01, 0], [0, 0, 1]]; });
    const t = await scoped(services, collection([reference(skew.candidate)])), d = (await t.authority.screen(skew.authority, skew.batch, t.token)).decisions[0];
    assert(d.geometry === 'unknown-unsupported' && d.referenceComparison.comparisons[0].result === 'unknown-unsupported' && d.evaluationDisposition === 'abstained');
  });
  await observe('periodic-self-image-and-distinct-site-collisions-reject-screen', async () => {
    for (const mode of ['self', 'pair', 'boundary'] as const) {
      const f = await screenFixture(services, p => { if (mode === 'self') p.structure.lattice.vectors[2][2] = 0.1;
        else p.structure.sites[1].fractional = mode === 'pair' ? [1, 0, 0] : [0.2, 0, 0]; });
      const s = await scoped(services, collection([])), d = (await s.authority.screen(f.authority, f.batch, s.token)).decisions[0];
      assert(d.geometry === (mode === 'boundary' ? 'clear-in-supported-screen' : 'collision')); assert(d.evaluationDisposition === 'abstained');
    }
  });
  await observe('charge-screen-only-explicit-pinned-states-balanced-or-imbalanced', async () => {
    const f = await screenFixture(services);
    for (const oxidation of [-1, -2]) {
      const s = await scoped(services, collection([]), states(oxidation)), d = (await s.authority.screen(f.authority, f.batch, s.token)).decisions[0];
      assert(d.charge.status === (oxidation === -1 ? 'balanced' : 'imbalanced') && d.charge.netOrderedCellCharge === 1 + oxidation && d.charge.heuristicOnly);
      assert(d.charge.policyKind === 'synthetic-fixture' && d.charge.policyId === 'oxidation:synthetic' && d.charge.policySHA256 === s.pins[0].oxidationSHA256);
    }
  });
  await observe('missing-oxidation-and-model-support-explicitly-abstain', async () => {
    const f = await screenFixture(services), policy = states(); policy.states.pop();
    for (const oxidation of [null, policy]) {
      const s = await scoped(services, collection([]), oxidation), d = (await s.authority.screen(f.authority, f.batch, s.token)).decisions[0];
      assert(d.charge.status === 'unknown' && d.charge.netOrderedCellCharge === null && d.modelApplicability.status === 'not-evaluated' && d.evaluationDisposition === 'abstained');
    }
  });
  await observe('ordered-occupancy-physical-geometry-and-identity-validators-reused', async () => {
    const f = await screenFixture(services);
    for (const mutate of [(r: ReferenceEntry) => { r.structure.sites[0].species[0].occupancy = 0.5; },
      (r: ReferenceEntry) => { r.structure.lattice.vectors[2][2] = -1; }, (r: ReferenceEntry) => { r.phase.structureIds = ['structure:wrong']; }]) {
      const ref = reference(f.candidate); mutate(ref); const refs = collection([ref]);
      const pins = [{ referenceSHA256: await services.hash(proposalCanonical(refs)), referenceKind: 'synthetic-fixture' as const, oxidationSHA256: null, oxidationKind: null }];
      await rejects(() => new CandidateScreenAuthority(pins, services).admitReference(refs));
    }
  });
  await observe('original-generation-geometry-lineage-properties-and-snapshots-preserved', async () => {
    const f = await screenFixture(services), before = proposalCanonical(f.batch), refs = collection([reference(f.candidate)]), original = clone(refs), policy = states();
    const s = await scoped(services, refs, policy); refs.entries[0].structure.sites[0].fractional[0] = 0.4; policy.states[0].oxidation = 8;
    const report = await s.authority.screen(f.authority, f.batch, s.token); equal(report.reference, original); assert(before === proposalCanonical(f.batch));
    assert(report.batch === f.batch && Object.isFrozen(report) && Object.isFrozen(report.reference.entries[0].structure.sites));
    assert(report.batch.candidates[0].structure.symmetry.status === 'not-assigned' && report.decisions[0].geometryStatus === 'hypothetical_unrelaxed');
    equal(report.decisions[0].inheritedProperties, []); equal(report.batch.candidates[0].inheritedProperties, []);
    equal(report.batch.candidates[0].generation.siteLineage, f.candidate.generation.siteLineage);
  });
  await observe('reference-size-limit-and-large-native-candidate-abstention', async () => {
    const f = await screenFixture(services), refs = collection(Array.from({ length: 17 }, (_, i) => reference(f.candidate, i)));
    const pins = [{ referenceSHA256: await services.hash(proposalCanonical(refs)), referenceKind: 'synthetic-fixture' as const, oxidationSHA256: null, oxidationKind: null }];
    await rejects(() => new CandidateScreenAuthority(pins, services).admitReference(refs), 'RESOURCE_LIMIT');
    const large = await screenFixture(services, (p, policy) => {
      const sites: Site[] = Array.from({ length: 65 }, (_, index) => ({ id: index ? 'site:' + index : 'site:cation', fractional: [index / 100, 0, 0], species: [{ element: 'Na', occupancy: 1 }] }));
      p.structure.sites = [sites[0], ...sites.slice(1)]; p.composition.elements = [{ element: 'Na', amount: '65' }]; policy.compositionLimits.maxDistinctElements = 2;
    });
    const s = await scoped(services, collection([])); assert((await s.authority.screen(large.authority, large.batch, s.token)).decisions[0].geometry === 'unknown-unsupported');
  });
  await observe('fixed-work-budget-stops-with-explicit-incomplete-comparisons', async () => {
    const f = await screenFixture(services, (p, policy) => {
      const sites: Site[] = Array.from({ length: 64 }, (_, index) => ({ id: index ? 'site:' + index : 'site:cation', fractional: [index / 64, 0, 0], species: [{ element: 'Na', occupancy: 1 }] }));
      p.structure.lattice.vectors = [[100, 0, 0], [0, 100, 0], [0, 0, 100]]; p.structure.sites = [sites[0], ...sites.slice(1)]; p.composition.elements = [{ element: 'Na', amount: '64' }];
      policy.groups = Array.from({ length: 7 }, (_, index) => ({ id: 'group:' + index, siteIds: [sites[index].id], allowedElements: ['Na', 'K'] as Element[] }));
    });
    const candidate = f.batch.candidates.find(item => item.structure.sites.filter(site => site.species[0].element === 'K').length === 4); assert(candidate);
    const refs = collection(Array.from({ length: 16 }, (_, i) => { const r = reference(candidate, i); r.structure.sites[63].fractional[1] += 0.002; return r; }));
    const s = await scoped(services, refs), report = await s.authority.screen(f.authority, f.batch, s.token);
    assert(report.work.distanceChecks === candidateScopeProfile.maxDistanceChecks && report.work.edgeVisits <= candidateScopeProfile.maxEdgeVisits);
    assert(report.decisions.some(item => item.referenceComparison.status === 'unknown-incomplete-search'));
    assert(report.decisions.every(item => item.evaluationDisposition === 'abstained'));
  });
}
