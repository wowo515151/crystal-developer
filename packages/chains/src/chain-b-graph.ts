import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { freezeChain, type MultiChainDefinition } from './chain-executor.ts';
import { preflightCapturedChainB, snapshotCapturedChainBRequest } from './chain-b-study.ts';
import { sha256Text } from './sha256.ts';

const hash = (v: unknown) => sha256Text(canonical(v));
const fail = (): never => { throw Object.assign(Error('Invalid captured B graph.'), {code:'VALIDATION_FAILED'}); };
const exact = (v: any, keys: string[]) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== keys.length ||
      keys.some(k => !Object.hasOwn(v,k))) fail();
};
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(v);
const int = (v: unknown, a: number, b: number) => Number.isSafeInteger(v) && (v as number)>=a && (v as number)<=b;
export const capturedBGraphOperators = Object.freeze({
  'captured-ensemble@1': {input:'captured-b-request@1',output:'captured-b-result@1'},
  'assert-captured-artifact@1': {input:'captured-b-result@1',output:'captured-b-identity@1'}
});

/** Closed graph preflight. No native preparation or computation is issued here. */
export async function planCapturedBGraph(raw: unknown, rawInputs: unknown) {
  inspectJson(raw,{maxBytes:16384,maxDepth:12,maxNodes:1024});
  inspectJson(rawInputs,{maxBytes:262144,maxDepth:16,maxNodes:2048});
  const definition=JSON.parse(JSON.stringify(raw)) as MultiChainDefinition;
  const inputs=JSON.parse(JSON.stringify(rawInputs)) as Record<string,ReturnType<typeof snapshotCapturedChainBRequest>>;
  exact(definition,['schemaVersion','id','nodes','outputs','limits']);
  exact(definition.limits,['maxNodes','concurrency','timeoutMs','runTimeoutMs','maxArtifactBytes','maxTotalArtifactBytes','maxArtifactDepth']);
  const l=definition.limits;
  if(definition.schemaVersion!==2 || !id(definition.id) || !int(l.maxNodes,1,8) || !int(l.concurrency,1,2) ||
    !int(l.timeoutMs,1,45000) || !int(l.runTimeoutMs,1,45000) || !int(l.maxArtifactBytes,1,262144) ||
    !int(l.maxTotalArtifactBytes,1,1048576) || !int(l.maxArtifactDepth,1,20) ||
    !Array.isArray(definition.nodes) || !definition.nodes.length || definition.nodes.length>l.maxNodes ||
    !Array.isArray(definition.outputs) || !definition.outputs.length ||
    new Set(definition.outputs).size!==definition.outputs.length || !inputs || Array.isArray(inputs) ||
    Object.keys(inputs).length>8 || Object.keys(inputs).some(k=>!id(k))) fail();
  const nodes=new Map(definition.nodes.map(n=>[n.id,n]));
  if(nodes.size!==definition.nodes.length || definition.outputs.some(k=>!nodes.has(k))) fail();
  const visiting=new Set<string>(), done=new Set<string>(), order:string[]=[], used=new Set<string>();
  function visit(key: string, depth: number) {
    if(done.has(key))return;
    if(visiting.has(key)||depth>4)fail();
    const n=nodes.get(key);if(!n||!id(n.id)||!Object.hasOwn(capturedBGraphOperators,n.operator))return fail();
    exact(n,['id','operator','parameters','bindings']);visiting.add(key);
    if(!Array.isArray(n.bindings)||n.bindings.length!==1)fail();
    const b=n.bindings[0];
    if(n.operator==='captured-ensemble@1'){
      exact(n.parameters,[]);exact(b,['port','input']);
      if(b.port!=='source'||!('input' in b)||!Object.hasOwn(inputs,b.input))fail();
      used.add((b as {input:string}).input);
    }else{
      exact(n.parameters,['expectedSHA256']);exact(b,['port','node','output']);
      if(typeof n.parameters.expectedSHA256!=='string'||!/^[a-f0-9]{64}$/.test(n.parameters.expectedSHA256)||
        b.port!=='result'||!('node' in b)||b.output!=='result'||nodes.get(b.node)?.operator!=='captured-ensemble@1')fail();
      visit((b as {node:string}).node,depth+1);
    }
    visiting.delete(key);done.add(key);order.push(key);
  }
  for(const n of definition.nodes)visit(n.id,1);
  if(used.size!==Object.keys(inputs).length)fail();
  const preflight: Record<string,unknown>={};
  for(const k of used)preflight[k]=await preflightCapturedChainB(inputs[k]);
  return freezeChain({definition,inputs,order,preflight,definitionSHA256:await hash(definition),inputsSHA256:await hash(inputs)});
}
