import type { Composition } from '../../packages/contracts/generated/dtos.js';
import type { NativeSpecies } from '../../packages/core/src/species.ts';
import type { NativeReaction, ReactionSupply, ReactionTerm } from '../../packages/core/src/reaction.ts';
import { syntheticProvenance } from '../composition/fixtures.ts';
// These are known first-party JSON fixtures; keep factories usable in ES2022-only semantic checks.
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
/** MIT18.06SC lecture7 independent literal matrix/basis; not computed with the implementation under test. */
export const matrixReference = { input: [['1', '2', '2', '2'], ['2', '4', '6', '8'], ['3', '6', '8', '10']], rank: 2, freeColumns: [1, 3], basis: [['-2', '1', '0', '0'], ['2', '0', '-2', '1']] };
export const fixtureSupply: ReactionSupply = { conditionRef: 'conditions:fixture', evidenceRef: 'fixture-evidence', availability: 'available' };
export function material(id: string, amounts: Record<string, string>, coefficient = '1', options: { charge?: string | null; basisStatus?: Composition['basisStatus']; state?: NativeSpecies['state']; phaseId?: string; role?: NativeSpecies['role']; supply?: ReactionSupply } = {}): ReactionTerm {
  return { kind: 'material', coefficient, species: { speciesId: id,
    composition: { id: 'composition:' + id, kind: 'composition', formulaLabel: id, basis: 'as-entered formula unit', basisStatus: options.basisStatus ?? 'exact', elements: Object.entries(amounts).map(([element, amount]) => ({ element, amount })) as Composition['elements'], provenance: clone(syntheticProvenance) },
    state: options.state ? clone(options.state) : { status: 'unknown', reason: 'Synthetic nominal algebra; no phase/state feasibility claim.' },
    charge: options.charge === null ? { status: 'unknown', reason: 'Charge not supplied' } : { status: 'known', value: options.charge ?? '0' },
    ...(options.phaseId ? { phaseId: options.phaseId } : {}), ...(options.role ? { role: options.role } : {}) }, ...(options.supply ? { supply: clone(options.supply) } : {}) };
}
export function electron(id = 'electron-reservoir', coefficient = '1'): ReactionTerm { return { kind: 'electron', speciesId: id, charge: '-1', coefficient, supply: clone(fixtureSupply) }; }
export function reaction(reactants: readonly ReactionTerm[], products: readonly ReactionTerm[], patch: Partial<NativeReaction> = {}): NativeReaction {
  const record: NativeReaction = { id: 'reaction:synthetic', basis: 'declared equation extent', reactants, products, direction: 'forward', reverse: { status: 'not-authorized' },
    conditions: { id: 'conditions:fixture', limitations: ['Synthetic fixture; no operational setpoint or procedure.'] },
    evidence: { references: ['fixture-evidence', 'reverse-authority'], provenance: clone(syntheticProvenance) }, phaseSpecificity: 'unresolved', ...patch };
  return clone(record);
}
