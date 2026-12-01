import registry from '../../../packages/contracts/registry.json' with { type: 'json' };
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import type { BridgeContracts } from '../../../packages/runner/src/bridge.ts';

/** Local candidate profile only. Global publication availability is changed separately after observed validation. */
export const r1Methods: ReadonlySet<string> = new Set([
  'catalog.open', 'catalog.describe', 'inputs.costScenario',
  'materials.search', 'materials.get', 'properties.select', 'properties.derive',
  'chemistry.balance', 'chemistry.validateReaction', 'recipes.find',
  'synthesis.plan', 'synthesis.validate', 'cost.evaluate', 'cost.sensitivity',
  'rank.pareto', 'rank.score', 'results.page', 'results.select', 'results.openArtifact',
  'view.table', 'view.crystal', 'view.routes', 'view.costs', 'view.scatter', 'view.line',
  'output.json', 'output.table', 'log',
]);

export const r1Contracts: BridgeContracts = {
  registry: {
    ...registry,
    methods: registry.methods.map(method => ({
      ...method,
      availability: r1Methods.has(method.name) ? 'implemented' : method.availability,
    })),
  },
  validators,
};
