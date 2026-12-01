import type { Provenance } from '../../contracts/generated/dtos.js';
import type { StructureContracts } from '../../core/src/structures.ts';
import type { ReactionContracts } from '../../core/src/reaction.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import type { EconomicsEngine } from '../../economics/src/evaluate.ts';
export interface ImportContracts extends StructureContracts, ReactionContracts {
  validateProvenance(value: unknown): value is Provenance;
  validateSourceSnapshot(value: unknown): boolean; validateInputSnapshot(value: unknown): boolean;
  validateRouteRow(value: unknown): boolean; validateEvaluationRow(value: unknown): boolean; validateArtifactSummary(value: unknown): boolean;
}
export interface ImportServices { readonly contracts: ImportContracts; readonly createRational: () => RationalArithmetic; readonly economics: EconomicsEngine; readonly hash: (text: string) => Promise<string>; readonly timestamp: () => string }
