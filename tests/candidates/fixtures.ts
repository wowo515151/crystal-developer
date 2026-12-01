import type { Composition, Element, Phase, Site, Structure } from '../../packages/contracts/generated/dtos.js';
import { ProposalAuthority, proposalCanonical, type ProposalContracts, type ProposalHash, type PrototypeBundle, type SelectionPolicy } from '../../packages/candidates/src/proposals.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
export function assert(value: unknown): asserts value { if (!value) throw new Error('Candidate fixture assertion failed'); }
export function equal(a: unknown, b: unknown) { assert(proposalCanonical(a) === proposalCanonical(b)); }
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export async function rejects(run: () => unknown, code?: string) {
  let failed = false;
  try { await run(); } catch (error) { failed = true; if (code) assert((error as { code?: string }).code === code); }
  assert(failed);
}
export interface Services { contracts: ProposalContracts; hash: ProposalHash; Fraction: FractionConstructor; yieldControl: () => Promise<void> }
export function parentFixture(): PrototypeBundle {
  const provenance = { origin: 'synthetic_fixture' as const, extraction: 'direct_record' as const, review: 'unreviewed' as const,
    phaseMatch: 'unresolved' as const, sources: [], methodId: 'fixture:ordered-parent', methodVersion: '1', inputIds: [], limitations: ['Synthetic software fixture; not a measured or independently classified real prototype.'] };
  const composition: Composition = { id: 'composition:parent', kind: 'composition', formulaLabel: 'Label not parsed', basis: 'explicit nominal proportions', basisStatus: 'exact',
    elements: [{ element: 'Na', amount: '1/2' }, { element: 'Cl', amount: '1/2' }], provenance: clone(provenance) };
  const phase: Phase = { id: 'phase:parent', kind: 'phase', compositionId: composition.id, structureIds: ['structure:parent'], formulaLabel: 'NaCl fixture', label: 'Synthetic parent', provenance: clone(provenance) };
  const structure: Structure = { id: 'structure:parent', kind: 'structure', phaseId: phase.id,
    lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: [[3, 0, 0], [0.25, 4, 0], [0.5, 0.75, 5]] },
    periodic: [true, true, true], sites: [{ id: 'site:cation', fractional: [0, 0, 0], species: [{ element: 'Na', occupancy: 1 }] },
      { id: 'site:anion', fractional: [0.5, 0.5, 0.5], species: [{ element: 'Cl', occupancy: 1 }] }],
    symmetry: { sourceLabel: 'Unverified source label', number: 225 }, provenance: clone(provenance) };
  return { schema: 1, id: 'prototype:fixture', family: 'family:synthetic-two-site', composition, phase, structure };
}
export async function fixture(services: Services, mutate?: (parent: PrototypeBundle, policy: SelectionPolicy) => void) {
  const parent = parentFixture();
  const policy: SelectionPolicy = { schema: 1, id: 'policy:fixture', prototypeSHA256: '0'.repeat(64),
    groups: [{ id: 'group:cation', siteIds: ['site:cation'], allowedElements: ['Na', 'K'] }, { id: 'group:anion', siteIds: ['site:anion'], allowedElements: ['Cl', 'Br'] }],
    compositionLimits: { maxDistinctElements: 4, counts: [] }, limits: { maxCandidates: 128, maxSites: 256, maxTuples: 4096, maxSiteVisits: 32768 } };
  mutate?.(parent, policy); policy.prototypeSHA256 = await services.hash(proposalCanonical(parent));
  const pins = [{ prototypeSHA256: policy.prototypeSHA256, policySHA256: await services.hash(proposalCanonical(policy)), scope: 'synthetic-fixture' as const }];
  const authority = new ProposalAuthority(pins, services);
  return { parent, policy, pins, authority, admit: () => authority.admit(parent, policy) };
}
export const request = (seed = 'seed:one', runId = 'run:candidates') => ({ seed, runId, budget: { maxCandidates: 128, maxTuples: 4096, maxSiteVisits: 32768 } });
export function expandParent(parent: PrototypeBundle, count: number) {
  const sites: Site[] = Array.from({ length: count }, (_, index): Site => ({ id: 'site:' + index, fractional: [index / 512, 0, 0],
    species: [{ element: (index % 2 ? 'Cl' : 'Na') as Element, occupancy: 1 }] }));
  assert(sites.length > 0); parent.structure.sites = [sites[0], ...sites.slice(1)];
  parent.composition.elements = [{ element: 'Na', amount: String(Math.ceil(count / 2)) }, { element: 'Cl', amount: String(Math.floor(count / 2)) }];
}
