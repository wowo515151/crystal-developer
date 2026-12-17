import { inspectJson } from '../../../packages/contracts/src/json.ts';
import type { CostEvaluation } from '../../../packages/economics/src/evaluate.ts';

/** Display a bounded projection of the already-issued cost evaluation. This does
 * not re-evaluate a flow or turn a conditional allocation into a measurement. */
export function projectCostFlowView(cost: CostEvaluation, evaluationId: string, routeId: string) {
  const proof = {
    evaluationId, routeId, scenarioId: cost.scenarioId, scenarioVersion: cost.scenarioVersion,
    scenarioHash: cost.scenarioHash, sourceFlowHash: cost.sourceFlowHash,
    contextHash: cost.contextHash, projectedFlowHash: cost.projectedFlowHash,
    flowResultHash: cost.flowResultHash, outputHash: cost.outputHash,
    actualFlowEvaluations: cost.actualFlowEvaluations
  };
  const flow = cost.flow, source = cost.projectedFlow;
  const projection = {
    status: 'conditional-model' as const, proof, flowId: flow.scenarioId,
    checks: flow.checks, limitations: flow.limitations,
    counts: { stocks: source.stocks.length, operations: source.operations.length,
      targetInputs: source.targets.length, targetResults: flow.targets.length,
      streams: flow.streams.length, massBalances: flow.massBalances.length },
    stocks: source.stocks.slice(0, 32).map(stock => ({ id: stock.id, origin: stock.origin,
      speciesId: stock.species.speciesId, offered: stock.offered,
      state: stock.state, ...(stock.moisture ? { moisture: stock.moisture } : {}) })),
    operations: source.operations.slice(0, 16).map(operation => ({ id: operation.id,
      recipeId: operation.recipe.id, extent: operation.extent, feeds: operation.feeds,
      outputs: operation.outputs, recipeEvidence: operation.recipe.evidence,
      stateCount: operation.recipe.states.length, states: operation.recipe.states.slice(0, 32),
      stepCount: operation.recipe.steps.length, steps: operation.recipe.steps.slice(0, 4) })),
    targetInputs: source.targets.slice(0, 16), targetResults: flow.targets.slice(0, 16),
    streams: flow.streams.slice(0, 128), massBalances: flow.massBalances.slice(0, 16)
  };
  // A large evidence record must not make the existing cost view fail. Counts
  // describe the complete native collections, while arrays are display previews.
  try {
    inspectJson(projection, { maxBytes: 1024 * 1024, maxNodes: 25000, maxDepth: 40, maxArrayLength: 2048, maxProperties: 128 });
    return projection;
  } catch {
    return { status: 'unavailable' as const, proof, reason: 'Physical-flow detail exceeds the bounded view contract.' };
  }
}
