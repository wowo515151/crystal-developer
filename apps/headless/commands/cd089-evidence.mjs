import { dispatchDFTBParameterCoverageAgent } from '../../../packages/sdk/src/dftb-parameter-preflight.mjs';
import { dispatchRetainedDFTBCompatibilityAgent } from '../../../packages/sdk/src/dftb-retained-compatibility-agent.mjs';
import { dispatchWannier90HrReview } from '../../../packages/sdk/src/wannier90-hr-review-dispatch.mjs';
import { dispatchQuantumEspressoProjwfcAgent } from '../../../packages/sdk/src/quantum-espresso-projwfc.mjs';

const profileVersion='cd089-evidence-console@1';
const methods=Object.freeze([
  {method:'catalogue.dftb-parameter-preflight',result:'dftb-parameter-preflight@1',maxRequestBytes:1048576,scope:'metadata-only'},
  {method:'catalogue.dftb-retained-compatibility',result:'retained-dftb-compatibility@1',maxRequestBytes:1048576,scope:'pinned-retained-cohort-metadata-only'},
  {method:'catalogue.dftb-retained-compatibility.reduce',result:'retained-dftb-surface-reduction@1',maxRequestBytes:1048576,scope:'bounded-cross-surface-reduction'},
  {method:'studies.inspectWannier90Hr',result:'wannier90-hr-review@1',maxRequestBytes:17*1024*1024,scope:'read-only-supplied-text'},
  {method:'catalogue.quantum-espresso-projwfc-printed',result:'qe-projwfc-printed-review@1',maxRequestBytes:9*1024*1024,scope:'read-only-supplied-scalar-text'}
]);
const handlers=new Map([
  ['catalogue.dftb-parameter-preflight',dispatchDFTBParameterCoverageAgent],
  ['catalogue.dftb-retained-compatibility',dispatchRetainedDFTBCompatibilityAgent],
  ['catalogue.dftb-retained-compatibility.reduce',dispatchRetainedDFTBCompatibilityAgent],
  ['studies.inspectWannier90Hr',dispatchWannier90HrReview],
  ['catalogue.quantum-espresso-projwfc-printed',dispatchQuantumEspressoProjwfcAgent]
]);
const usage=`CD-089 supplied-evidence console ${profileVersion}

Usage:
  node apps/headless/commands/cd089-evidence.mjs --help
  node apps/headless/commands/cd089-evidence.mjs --version
  node apps/headless/commands/cd089-evidence.mjs capabilities
  node apps/headless/commands/cd089-evidence.mjs inspect < request.json

inspect accepts one protocolVersion 1 JSON envelope on stdin. Its method must
be one of the five fixed capability methods returned by capabilities. Arguments
are bounded supplied evidence; no path, URL, module name, executable, solver,
network lookup or acquisition is accepted. Source and rights remain unverified;
scientific qualification and DFTB execution remain unavailable. Use the exact
offline retained-source forms and selection pins documented by each SDK reader.
No request or response body is written to stderr.
`;
const capabilities={schema:'cd089-evidence-capabilities@1',protocolVersion:1,profileVersion,methods,
  execution:{dftb:false,solver:false,sourceCode:false,network:false,acquisition:false},
  qualification:{rightsVerified:false,scientific:false,publicR1:false}};
const failure=(code,requestId='invalid-request',method='unknown')=>
  JSON.stringify({protocolVersion:1,requestId,method,ok:false,error:{code,message:'CD-089 supplied-evidence request unavailable.',diagnostics:[]}});

const args=process.argv.slice(2);
if(args.length===1&&['--help','-h','help'].includes(args[0])) { process.stdout.write(usage); process.exit(0); }
if(args.length===1&&['--version','version'].includes(args[0])) { process.stdout.write(profileVersion+'\n'); process.exit(0); }
if(args.length===1&&args[0]==='capabilities') { process.stdout.write(JSON.stringify(capabilities)+'\n'); process.exit(0); }
if(args.length!==1||args[0]!=='inspect') {
  process.stderr.write('Usage error. Run cd089-evidence.mjs --help.\n'); process.exitCode=2;
} else {
  const controller=new AbortController();
  const onSignal=()=>{ controller.abort(); process.stdin.destroy(); };
  process.once('SIGINT',onSignal); process.once('SIGTERM',onSignal);
  const deadline=setTimeout(onSignal,30000);
  try {
    const chunks=[]; let bytes=0;
    for await(const chunk of process.stdin) {
      bytes+=chunk.length;
      if(bytes>17*1024*1024) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      chunks.push(chunk);
    }
    if(controller.signal.aborted) throw Object.assign(Error(),{code:'CANCELLED'});
    const text=Buffer.concat(chunks).toString('utf8');
    let envelope;
    try { envelope=JSON.parse(text); } catch { throw Object.assign(Error(),{code:'VALIDATION_FAILED'}); }
    if(!envelope||Object.keys(envelope).sort().join(',')!=='arguments,method,protocolVersion,requestId'||
        envelope.protocolVersion!==1||typeof envelope.requestId!=='string'||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@+-]{0,99}$/.test(envelope.requestId)||!Array.isArray(envelope.arguments)||envelope.arguments.length!==1)
      throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
    const handler=handlers.get(envelope.method);
    if(!handler) { process.stdout.write(failure('UNSUPPORTED_METHOD',envelope.requestId,'unknown')+'\n'); process.exitCode=1; }
    else {
      const spec=methods.find(row=>row.method===envelope.method);
      if(bytes>spec.maxRequestBytes) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      const output=await handler(text,controller.signal);
      if(Buffer.byteLength(output)>17*1024*1024) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      process.stdout.write(output+'\n');
    }
  } catch(error) {
    process.stdout.write(failure(error?.code==='CANCELLED'?'CANCELLED':error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED')+'\n');
    process.exitCode=1;
  } finally { clearTimeout(deadline); process.removeListener('SIGINT',onSignal); process.removeListener('SIGTERM',onSignal); }
}
