import type { ArtifactSummary, EvaluationRow, InputSnapshot, JsonValue, Phase, Provenance, RouteRow, SourceSnapshot, Specimen, Structure } from '../../contracts/generated/dtos.js';
import type { PropertyRecord, Quantity } from '../../core/src/properties.ts';
import type { NativeRecipe, ProcessKnowledge } from '../../core/src/process.ts';
import type { MaterialFlowContext, MaterialFlowScenario } from '../../core/src/material-flow.ts';
import type { ProjectRun } from '../../projects/src/store.ts';
export type ImportKind = 'structure' | 'property' | 'recipe' | 'scenario' | 'experiment';
export interface ImportEnvelope { readonly schema: 1; readonly kind: ImportKind; readonly id: string; readonly version: string; readonly record: JsonValue }
export interface ImportReason { readonly code: string; readonly field: string }
export interface HypothesisRef {
  readonly id: string; readonly version: string; readonly hash: string; readonly runId: string; readonly sourceHash: string; readonly inputHash: string;
  readonly routeId: string; readonly routeVersion: string; readonly scenarioId: string; readonly scenarioVersion: string; readonly scenarioHash: string;
  readonly recipes: readonly { readonly id: string; readonly version: string; readonly hash: string }[];
}
export interface Measurement { readonly value: ProcessKnowledge<Quantity>; readonly uncertainty: { readonly status: 'unknown'; readonly reasons: readonly string[] } | { readonly status: 'reported'; readonly minus: Quantity; readonly plus: Quantity } }
export type ExperimentObservationScope =
  | { readonly kind: 'experiment'; readonly id: string }
  | { readonly kind: 'step'; readonly id: string }
  | { readonly kind: 'unknown'; readonly reasons: readonly string[] };
export type ResourceObservationScope = ExperimentObservationScope;
export type ObservedFractionRole = 'conversion' | 'recovery' | 'acceptance';
export interface ObservedProcessFraction {
  readonly id: string; readonly role: ObservedFractionRole; readonly basis: string;
  readonly scope: ExperimentObservationScope; readonly value: ProcessKnowledge<string>; readonly provenance: Provenance;
}
export type ResourceObservation = {
  readonly id: string; readonly scope: ResourceObservationScope; readonly provenance: Provenance;
} & (
  | { readonly kind: 'energy' | 'elapsed-time' | 'active-labor-time'; readonly measurement: Measurement }
  | { readonly kind: 'consumable'; readonly resource: ProcessKnowledge<string>; readonly measurement: Measurement }
  | { readonly kind: 'equipment'; readonly equipment: ProcessKnowledge<string> }
);
export interface ExperimentalResult {
  readonly id: string; readonly outcome: 'success' | 'partial' | 'failed' | 'inconclusive' | 'not_evaluated'; readonly hypothesis: HypothesisRef;
  readonly specimen: ProcessKnowledge<Specimen>; readonly performedRecipe: ProcessKnowledge<NativeRecipe>;
  readonly performedOutputId: string | null;
  readonly phaseIdentification: { readonly status: 'unknown'; readonly reasons: readonly string[] } | {
    readonly status: 'reported'; readonly method: { readonly id: string; readonly version: string }; readonly basis: 'mass-fraction' | 'volume-fraction' | 'mole-fraction';
    readonly completeness: 'complete' | 'partial'; readonly fractions: readonly { readonly phaseId: string; readonly value: string }[]; readonly provenance: Provenance;
  };
  readonly inputAmounts: readonly { readonly speciesId: string; readonly amount: Quantity }[];
  readonly recoveredMass: Measurement; readonly acceptedMass: Measurement;
  readonly resourceObservations?: readonly ResourceObservation[];
  readonly observedFractions?: readonly ObservedProcessFraction[];
  readonly observedProperties: readonly PropertyRecord[]; readonly provenance: Provenance;
  readonly attachments: readonly { readonly id: string; readonly hash: string; readonly mediaType: string; readonly reference: string }[];
  readonly notes: string;
}
export interface HypothesisRegistration { readonly id: string; readonly version: string; readonly runId: string; readonly routeArtifactId: string; readonly scenarioRefId: string; readonly evaluationArtifactId?: string }
/** Native callbacks resolve saved run/authorized artifacts/pinned catalogue context, never import-file flags. */
export interface ImportResolver {
  readRun(runId: string): Promise<ProjectRun>;
  readArtifact(id: string): Promise<{ summary: ArtifactSummary; source: SourceSnapshot; value: JsonValue }>;
  resolveContext(run: ProjectRun, route: RouteRow): Promise<MaterialFlowContext>;
  resolvePredictions?(run: ProjectRun, route: RouteRow, evaluation?: EvaluationRow): Promise<readonly PropertyRecord[]>;
}
export interface RegisteredHypothesis { readonly ref: HypothesisRef; readonly source: SourceSnapshot; readonly input: InputSnapshot; readonly route: RouteRow; readonly evaluation?: EvaluationRow; readonly predictions: readonly PropertyRecord[]; readonly nativeFlowChecks: JsonValue; readonly flow: MaterialFlowScenario }
export interface ImportReceipt { readonly id: string; readonly kind: ImportKind; readonly recordId: string; readonly version: string; readonly sourceHash: string; readonly recordHash: string; readonly importedAt: string; readonly authority: 'user_input'; readonly review: 'unreviewed'; readonly eligibility: 'quarantined'; readonly context: 'checked' | 'incomplete'; readonly reasons: readonly ImportReason[] }
export interface PreparedImport { readonly envelope: ImportEnvelope; readonly receipt: ImportReceipt }
export interface ImportedEvidence { readonly envelope: ImportEnvelope; readonly recordHash: string; readonly receiptIds: readonly string[] }
export type ImportPersistenceAcceptance = 'durable' | 'unsaved-memory';
export interface ImportAppendProposal { readonly entry: ImportedEvidence; readonly receipt: ImportReceipt; readonly deduplicated: boolean }
/** A native-owned storage callback, never a field in an import envelope. */
export type ImportPersistence = (proposal: ImportAppendProposal) => Promise<ImportPersistenceAcceptance>;
export type HypothesisPersistence = (hypothesis: RegisteredHypothesis) => Promise<ImportPersistenceAcceptance>;
export type ComparisonEvidence = Pick<PropertyRecord, 'method' | 'provenance' | 'uncertainty'>;
export interface ComparisonRow { readonly predictedEvidence: ComparisonEvidence | null; readonly observedEvidence: ComparisonEvidence | null; readonly densityDifference: { readonly value: number; readonly unit: string } | null; readonly propertyId: string; readonly predictionId: string | null; readonly observationId: string | null; readonly compatibility: 'applicable' | 'unknown' | 'inapplicable'; readonly predicted: JsonValue; readonly observed: JsonValue; readonly predictedUnit: string | null; readonly observedUnit: string | null; readonly predictedBasis: string | null; readonly observedBasis: string | null; readonly predictedConditions: JsonValue; readonly observedConditions: JsonValue; readonly reasons: readonly string[] }
export interface ImportIdentityContext { readonly phases?: readonly Phase[]; readonly specimens?: readonly Specimen[]; readonly structures?: readonly Structure[] }
