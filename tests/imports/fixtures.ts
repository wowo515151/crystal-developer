import type { JsonRecord, JsonValue, Phase, Specimen } from '../../packages/contracts/generated/dtos.js';
import type { ImportServices } from '../../packages/imports/src/services.ts';
import type { ExperimentalResult, ImportEnvelope, ImportResolver, RegisteredHypothesis } from '../../packages/imports/src/types.ts';
import { ScientificImportLedger } from '../../packages/imports/src/ledger.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { MemoryProjectBackend, ProjectStore, type ProjectDocument, type ProjectRun } from '../../packages/projects/src/store.ts';
import { assessRecipeProduct } from '../../packages/core/src/process.ts';
import { validateReaction } from '../../packages/core/src/reaction.ts';
import { canonical } from '../../packages/imports/src/json.ts';
import { scenario, massContext } from '../material-flow/fixtures.ts';
import { costScenario } from '../economics/fixtures.ts';
import { densityFixture } from '../properties/cases.ts';
import { processEvidence } from '../process/fixtures.ts';
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function envelope(kind: ImportEnvelope['kind'], id: string, record: unknown, version = '1'): string { return JSON.stringify({ schema: 1, kind, id, version, record }); }
export async function importFixture(services: ImportServices, validators: Record<string, ((value: unknown) => boolean) | undefined>, checkpoint: (phase: string) => void = () => {}) {
  checkpoint('fixture.native-scenario');
  const flow = scenario(), context = massContext(flow.operations), costs = costScenario(), normalized = services.economics.scenario(costs), scenarioHash = await services.hash(canonical(normalized));
  const phase: Phase = { id: 'phase:water', kind: 'phase', compositionId: 'composition:water', formulaLabel: 'H2O', label: 'Synthetic import fixture', structureIds: [], provenance: clone(processEvidence.provenance) };
  const specimen: Specimen = { id: 'specimen:import-fixture', kind: 'specimen', phaseId: phase.id, form: 'powder', processingHistoryIds: [flow.operations[0].recipe.id], conditions: { temperature: { value: 300, unit: 'K' }, pressure: { value: 101325, unit: 'Pa' } }, provenance: clone(processEvidence.provenance) };
  const prediction = { ...clone(densityFixture()), id: 'prediction:import-fixture', subject: { kind: 'specimen' as const, id: specimen.id }, conditions: { temperature: { value: 300, unit: 'K' }, pressure: { value: 101325, unit: 'Pa' }, form: 'powder' } };
  checkpoint('fixture.native-identity-ledger'); const ledger = new ScientificImportLedger(services, { phases: [phase], specimens: [specimen] });
  checkpoint('fixture.immutable-source-input');
  const text = 'Data-only prior hypothesis fixture. No compiler or VM executed this fixture source.';
  const inputs: JsonRecord = JSON.parse(JSON.stringify({ costScenarios: { baseline: costs } }));
  const doc: ProjectDocument = { source: { documentId: 'document:import-fixture', revision: 1, source: text, hash: await services.hash(text) }, input: { revision: 1, schemaId: 'inputs:import-fixture', schemaVersion: '1', schemaHash: 'a'.repeat(64), inputs, hash: await services.hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  checkpoint('fixture.native-artifact-owner'); const allowed = new Set<string>(), artifactStore = new ArtifactStore({ projectId: 'project:imports', backend: new MemoryArtifactBackend(), validators, authorizeSelection: metadata => allowed.has(metadata.summary.id) });
  const artifacts = artifactStore.openRun({ runId: 'run:import-fixture', source: doc.source, provenance: clone(processEvidence.provenance) });
  const pc = { validateProvenance: services.contracts.validateProvenance, validateReaction: (value: unknown) => validateReaction(value, services.contracts, services.createRational()) };
  checkpoint('fixture.native-process-assessment'); const route = { id: 'route:import-fixture', materialId: 'material:water', phaseId: phase.id, specimenId: specimen.id, product: flow.targets[0].spec, recipeIds: flow.operations.map(operation => operation.recipe.id), producerIds: [], purchaseIds: [], qualification: 'conditional', checks: assessRecipeProduct(flow.operations[0].recipe, flow.targets[0].spec, flow.operations[0].outputs[0].stateId, context, pc).checks, optimality: 'not_proven', scope: 'First-party synthetic native source fixture', scenarioId: normalized.id, scenarioVersion: normalized.version, scenarioHash, inputHash: doc.input.hash, catalogHash: 'b'.repeat(64), provenance: clone(processEvidence.provenance) };
  checkpoint('fixture.immutable-route-commit');
  const routeArtifact = await artifacts.commit({ kind: 'view', name: 'route-import-fixture', value: JSON.parse(JSON.stringify({ kind: 'routes', route, graph: flow })) as JsonValue }); allowed.add(routeArtifact.id);
  const summaries = await artifacts.finish('failed');
  const projects = new ProjectStore(new MemoryProjectBackend(), { hash: services.hash, timestamp: services.timestamp, contracts: validators });
  checkpoint('fixture.saved-project-create'); await projects.create('project:imports', 'Synthetic import fixture', doc);
  const run: Omit<ProjectRun, 'hash'> = { runId: 'run:import-fixture', projectRevision: 1, source: doc.source, input: doc.input, packs: [], state: 'failed', emittedJavaScript: null, artifacts: [...summaries], manifest: {
    schema: 1, runId: 'run:import-fixture', state: 'failed', sourceHash: doc.source.hash, inputHash: doc.input.hash, emittedHash: null, releaseId: 'synthetic-import-fixture', versions: { sdk: 'synthetic-fixture', compiler: null, runtime: null, algorithms: [] }, seed: 1,
    budget: { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 1048576, guestStackBytes: 65536, pendingCalls: 1, logEvents: 10, logBytes: 1024, wallTimeMs: 1000, compileTimeMs: 1000, artifactBytes: 2097152, nativeWorkers: 1 }, packs: [], models: [], scenarios: [{ id: 'scenario-ref:import-fixture', inputPath: ['costScenarios', 'baseline'], inputHash: await services.hash(JSON.stringify(costs)), normalizedHash: scenarioHash }], coverage: { status: 'synthetic_fixture', actualVMExecution: false }, diagnostics: [], artifacts: summaries.map(({ id, hash, bytes, status }) => ({ id, hash, bytes, status })) } };
  checkpoint('fixture.saved-run-finalize'); await projects.finalize('project:imports', 1, run);
  const resolver: ImportResolver = { readRun: async () => (await projects.open('project:imports')).project.runs[0], readArtifact: async id => { const selection = await artifactStore.select(id), metadata = artifactStore.inspect(selection), page = artifactStore.read(selection, { offset: 0, limit: 1 }); return { summary: metadata.summary, source: metadata.source, value: page.rows[0].value }; }, resolveContext: async () => context, resolvePredictions: async () => [prediction] };
  const registration = { id: 'hypothesis:import-fixture', version: '1', runId: run.runId, routeArtifactId: routeArtifact.id, scenarioRefId: 'scenario-ref:import-fixture' };
  checkpoint('fixture.native-hypothesis-reconstruction'); const hypothesis = await ledger.registerHypothesis(registration, resolver);
  return { ledger, hypothesis, registration, resolver, phase, specimen, prediction, flow, context, costs, doc, projects };
}
export function experimentFixture(hypothesis: RegisteredHypothesis, id = 'experiment:failed'): ExperimentalResult {
  const unknown = { status: 'unknown' as const, reasons: ['No observation supplied in synthetic failed attempt'] }, mass = { value: { status: 'known' as const, value: { value: 0, unit: 'kg', basis: 'experiment:' + id } }, uncertainty: clone(unknown) };
  return { id, hypothesis: clone(hypothesis.ref), outcome: 'failed', specimen: clone(unknown), performedRecipe: clone(unknown), performedOutputId: null, phaseIdentification: clone(unknown), inputAmounts: [], recoveredMass: clone(mass), acceptedMass: clone(mass), observedProperties: [], provenance: { ...clone(processEvidence.provenance), origin: 'user_input', review: 'unreviewed' }, attachments: [{ id: 'attachment:plain-reference', hash: 'c'.repeat(64), mediaType: 'text/plain', reference: 'https://example.invalid/not-fetched' }], notes: 'Plain text only: <script>globalThis.importExecuted = true</script>' };
}
