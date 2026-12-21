import { canonical } from '../../imports/src/json.ts';
import { getSolver } from '../../../dataviewer/solvers/registry.mjs';
import { prepareHighsLP } from '../../../dataviewer/solvers/adapters/highs-lp-contract.mjs';
import { executePlannedChain, freezeChain, orderTypedChain } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

// Explicit opt-in: a declared continuous LP, not a qualified scientific model.
export const highsLPOperator = Object.freeze({ id: 'bounded-highs-lp@1',
  input: 'bounded-continuous-lp@1', output: 'highs-lp-result-unqualified@1',
  kind: 'operator', method: 'highs-js-1.16.1-single-threaded', scientificAdmission: false });
const hash = value => sha256Text(canonical(value));

/** Execute one bounded LP through the existing opt-in solver and shared chain executor. */
export async function runHighsLPChain(raw, { signal } = {}) {
  const inputs = freezeChain({ model: prepareHighsLP(raw) });
  const definition = { schemaVersion: 1, id: 'boundedHighsLP',
    nodes: [{ id: 'solve', operator: highsLPOperator.id, parameters: {}, binding: { input: 'model' } }],
    outputs: ['solve'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 30000, runTimeoutMs: 35000 } };
  const order = orderTypedChain(definition.nodes, definition.outputs, { [highsLPOperator.id]: highsLPOperator },
    (_node, key, port) => {
      if (key !== 'model' || port !== highsLPOperator.input)
        throw Object.assign(Error('Incompatible LP port.'), { code: 'VALIDATION_FAILED' });
    });
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  return executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    const entry = getSolver('highs-js-bounded-lp', { enableHighsLP: true });
    if (!entry) throw Object.assign(Error('HiGHS unavailable.'), { code: 'DEPENDENCY_UNAVAILABLE' });
    const value = await entry.run(inputs.model, { signal: taskSignal });
    return { value, receipt: { operator: highsLPOperator.id, inputPort: highsLPOperator.input,
      outputPort: highsLPOperator.output, method: highsLPOperator.method,
      inputsSHA256: plan.inputsSHA256, outputSHA256: await hash(value),
      evidence: 'bounded-declared-lp', scientificAdmission: false } };
  }, signal);
}
