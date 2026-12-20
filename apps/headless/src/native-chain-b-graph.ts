import { planCapturedBGraph } from '../../../packages/chains/src/chain-b-graph.ts';
import { executePlannedMultiChain, type ChainNodeState } from '../../../packages/chains/src/chain-executor.ts';
import { inspectCapturedChainBProject, capturedChainBRuntimeIdentity } from '../../../packages/chains/src/chain-b-study.ts';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { runNativeCapturedChainB } from './native-chain-b-host.mjs';
const hash=(v:unknown)=>sha256Text(canonical(v));
const fail=():never=>{throw Object.assign(Error('Invalid captured B graph.'),{code:'VALIDATION_FAILED'});};
/** Fixed native host. Graph data never selects executable code. */

export async function executeCapturedBGraph(
  raw: unknown, inputs: unknown,
  signal?: AbortSignal
) {
  const plan=await planCapturedBGraph(raw,inputs);
  return executePlannedMultiChain(plan,async(node,parents,active)=>{
    if(node.operator==='captured-ensemble@1'){
      const b=node.bindings[0];if(!('input' in b))return fail();
      const request=plan.inputs[b.input];
      const result=await runNativeCapturedChainB(request,active);
      const opened=await inspectCapturedChainBProject(result.project,active);
      const e=opened.evidence;
      if(canonical(e.result.inputs.source.capture)!==canonical(request.capture) ||
        canonical(e.result.definition.nodes[0].parameters)!==canonical(request.options) ||
        canonical(e.runtimeIdentity)!==canonical(capturedChainBRuntimeIdentity))fail();
      const value={kind:'captured-b-graph-result@1',project:result.project,
        captureSHA256:request.capture.sha256,definitionSHA256:e.result.definitionSHA256,
        inputsSHA256:e.result.inputsSHA256,artifactSHA256:e.result.outputs[0].artifact!.sha256,
        runtimeIdentity:capturedChainBRuntimeIdentity};
      return {value,receipt:{method:'captured-ensemble@1',inputSHA256:await hash(request),outputSHA256:await hash(value)}};
    }
    const parent=parents.result as ChainNodeState;
    const v=parent.artifact?.value as {artifactSHA256:string};
    if(!v||v.artifactSHA256!==node.parameters.expectedSHA256)
      throw Object.assign(Error('Artifact identity mismatch.'),{code:'VALIDATION_FAILED'});
    const value={kind:'captured-b-identity@1',parentSHA256:parent.artifact!.sha256,artifactSHA256:v.artifactSHA256};
    return {value,receipt:{method:'assert-captured-artifact@1',inputSHA256:parent.artifact!.sha256,outputSHA256:await hash(value)}};
  },signal);
}
