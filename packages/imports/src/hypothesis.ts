import type { EvaluationRow, JsonRecord, JsonValue, RouteRow } from '../../contracts/generated/dtos.js';
import type { MaterialFlowContext, MaterialFlowScenario } from '../../core/src/material-flow.ts';
import { evaluateMaterialFlow } from '../../core/src/material-flow.ts';
import { validatePropertyRecord } from '../../core/src/properties.ts';
import { validateProcessRecipe } from '../../core/src/process.ts';
import { validateReaction } from '../../core/src/reaction.ts';
import type { ImportServices } from './services.ts';
import type { HypothesisRegistration, ImportResolver, RegisteredHypothesis } from './types.ts';
import { canonical, copy, fail, freeze, hash, id, inspect, object, text } from './json.ts';
export function snapshotContext(context: MaterialFlowContext): MaterialFlowContext {
  if (!(context.reactionRecords instanceof Map)) fail('native.reactionRecords');
  const plain = copy({ equipment: context.equipment, molarMasses: context.molarMasses ?? [], reactions: [...context.reactionRecords] });
  return { equipment: plain.equipment, molarMasses: plain.molarMasses, reactionRecords: new Map(plain.reactions) };
}
function inputAt(root: JsonRecord, path: readonly string[]): JsonValue { let value: JsonValue = root; for (const part of path) { if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) fail('scenario.inputPath'); if (Array.isArray(value)) { if (!/^(0|[1-9][0-9]*)$/.test(part)) fail('scenario.inputPath'); value = value[Number(part)]; } else value = value[part]; } return value; }
function viewDescriptor(value: unknown, keys: readonly string[], displayFields: readonly string[] = []): Record<string, unknown> {
  const data = object(value, [...keys, 'renderStatus', ...displayFields], ['renderStatus', ...displayFields]);
  if (Object.hasOwn(data, 'renderStatus') && !['pending', 'not_requested'].includes(data.renderStatus as string)) fail('view.renderStatus');
  return data;
}
/** Reconstructs from actual saved run and authorized immutable native view artifacts. */
export async function reconstructHypothesis(request: HypothesisRegistration, resolver: ImportResolver, services: ImportServices): Promise<{ hypothesis: RegisteredHypothesis; context: MaterialFlowContext }> {
  inspect(request); request = copy(request); object(request, ['id', 'version', 'runId', 'routeArtifactId', 'scenarioRefId', 'evaluationArtifactId'], ['evaluationArtifactId']);
  for (const value of [request.id, request.runId, request.routeArtifactId, request.scenarioRefId]) id(value); text(request.version, 'version');
  const run = copy(await resolver.readRun(request.runId));
  if (run.runId !== request.runId || !services.contracts.validateSourceSnapshot(run.source) || !services.contracts.validateInputSnapshot(run.input) || await services.hash(run.source.source) !== run.source.hash || await services.hash(JSON.stringify(run.input.inputs)) !== run.input.hash) fail('saved-run.snapshot');
  if (run.manifest.sourceHash !== run.source.hash || run.manifest.inputHash !== run.input.hash || run.manifest.runId !== run.runId || run.manifest.state !== run.state || canonical(run.manifest.packs) !== canonical(run.packs)) fail('saved-run.manifest');
  const { hash: runHash, ...runContent } = run; if (await services.hash(JSON.stringify(runContent)) !== runHash) fail('saved-run.hash');
  const read = async (artifactId: string) => {
    const retained = run.artifacts.find(summary => summary.id === artifactId), binding = run.manifest.artifacts.find(summary => summary.id === artifactId), actual = await resolver.readArtifact(artifactId);
    if (!retained || !binding || !services.contracts.validateArtifactSummary(actual.summary) || actual.summary.kind !== 'view' || actual.summary.runId !== run.runId || canonical(retained) !== canonical(actual.summary) || binding.hash !== actual.summary.hash || canonical(actual.source) !== canonical(run.source)) fail('saved-run.artifact');
    inspect(actual.value);
    const payload = { format: 'json', kind: 'view', source: actual.source, value: actual.value, provenance: actual.summary.provenance, rowType: 'generic' };
    if (await services.hash(canonical(payload)) !== actual.summary.hash) fail('saved-run.artifactHash');
    return actual;
  };
  const artifact = await read(request.routeArtifactId), value = viewDescriptor(artifact.value, ['kind', 'route', 'graph']);
  if (value.kind !== 'routes' || !services.contracts.validateRouteRow(value.route)) fail('route');
  const route = copy(value.route as RouteRow), flow = copy(value.graph as MaterialFlowScenario), context = snapshotContext(await resolver.resolveContext(run, route));
  const actualFlow = evaluateMaterialFlow(flow, services.contracts, services.createRational(), context);
  if (canonical(route.recipeIds) !== canonical(flow.operations.map(operation => operation.recipe.id)) || !flow.targets.some(target => canonical(target.spec) === canonical(route.product))) fail('route.source');
  const scenarioRef = run.manifest.scenarios.find(value => value.id === request.scenarioRefId); if (!scenarioRef) fail('scenario.ref', 'DEPENDENCY_UNAVAILABLE');
  const captured = inputAt(run.input.inputs, scenarioRef.inputPath); if (await services.hash(JSON.stringify(captured)) !== scenarioRef.inputHash) fail('scenario.inputHash');
  const scenario = services.economics.scenario(captured), scenarioHash = await services.hash(canonical(scenario));
  if (scenarioHash !== scenarioRef.normalizedHash || route.scenarioHash !== scenarioHash || route.scenarioId !== scenario.id || route.scenarioVersion !== scenario.version) fail('scenario.normalizedHash');
  let evaluation: EvaluationRow | undefined;
  if (request.evaluationArtifactId !== undefined) { id(request.evaluationArtifactId); const artifact = await read(request.evaluationArtifactId), value = viewDescriptor(artifact.value, ['kind', 'evaluation', 'materials', 'categories', 'missing'], ['productCostContext', 'physicalFlow']); if (value.kind !== 'costs' || !services.contracts.validateEvaluationRow(value.evaluation)) fail('evaluation'); evaluation = copy(value.evaluation as EvaluationRow); if (evaluation.routeId !== route.id || evaluation.scenarioHash !== scenarioHash || evaluation.scenarioId !== scenario.id || evaluation.phaseId !== route.phaseId || evaluation.specimenId !== route.specimenId) fail('evaluation.route'); }
  const predictions = (await resolver.resolvePredictions?.(run, route, evaluation) ?? []).map(record => validatePropertyRecord(record, services.contracts));
  if (new Set(predictions.map(record => record.id)).size !== predictions.length || evaluation && predictions.some(record => !evaluation.properties.observationIds.includes(record.id))) fail('predictions.references');
  const recipes = [];
  const pc = { validateProvenance: services.contracts.validateProvenance, validateReaction: (record: unknown) => validateReaction(record, services.contracts, services.createRational()) };
  for (const operation of flow.operations) { const recipe = validateProcessRecipe(operation.recipe, pc), recipeHash = await services.hash(canonical(recipe)); recipes.push({ id: recipe.id, version: 'sha256:' + recipeHash, hash: recipeHash }); }
  const pins = { id: request.id, version: request.version, runId: run.runId, sourceHash: run.source.hash, inputHash: run.input.hash, routeId: route.id, routeVersion: 'sha256:' + artifact.summary.hash, scenarioId: scenario.id, scenarioVersion: scenario.version, scenarioHash, recipes };
  const hypothesisHash = await services.hash(canonical({ ...pins, predictions, evaluationHash: evaluation ? run.artifacts.find(item => item.id === request.evaluationArtifactId)!.hash : null, flowHash: await services.hash(canonical(flow)) })); hash(hypothesisHash);
  return { hypothesis: freeze({ ref: { ...pins, hash: hypothesisHash }, source: copy(run.source), input: copy(run.input), route, ...(evaluation ? { evaluation } : {}), predictions, nativeFlowChecks: JSON.parse(JSON.stringify(actualFlow.checks)) as JsonValue, flow }), context };
}
