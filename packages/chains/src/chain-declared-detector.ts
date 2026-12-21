import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { evaluateDeclaredDetectorStudy } from '../../detectors/src/declared-study.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

// Fixed native operator. Its output is a declaration-derived study, never a qualified device.
export const declaredDetectorOperator = Object.freeze({
  id: 'declared-detector-study@1', input: 'declared-detector-request-unverified@1',
  output: 'declared-detector-study-unverified@1', kind: 'operator', method: 'declared-detector-study-v1',
  scientificAdmission: false,
});
const operators = { [declaredDetectorOperator.id]: declaredDetectorOperator };
const hash = (value: unknown) => sha256Text(canonical(value));

/** Run the maintained declared study through the shared native chain executor. */
export async function runDeclaredDetectorChain(raw: unknown, signal?: AbortSignal) {
  inspectJson(raw, { maxBytes: 32768, maxDepth: 24, maxNodes: 4096 });
  const inputs = freezeChain({ study: JSON.parse(JSON.stringify(raw)) });
  const definition: TypedChainDefinition = { schemaVersion: 1, id: 'declaredDetector',
    nodes: [{ id: 'study', operator: declaredDetectorOperator.id, parameters: {}, binding: { input: 'study' } }],
    outputs: ['study'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, key, port) => {
    if (key !== 'study' || port !== declaredDetectorOperator.input)
      throw Object.assign(new Error('Incompatible declared detector port.'), { code: 'VALIDATION_FAILED' });
  });
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  return executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    const value = await evaluateDeclaredDetectorStudy(inputs.study, taskSignal);
    return { value, receipt: { operator: declaredDetectorOperator.id, inputPort: declaredDetectorOperator.input,
      outputPort: declaredDetectorOperator.output, method: declaredDetectorOperator.method,
      inputsSHA256: plan.inputsSHA256, outputSHA256: await hash(value),
      evidence: 'derived-from-unverified-declarations', scientificAdmission: false } };
  }, signal);
}
