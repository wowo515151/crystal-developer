import { inspectQeProjwfcPrinted, pinQeProjwfcSelection } from '../../data/src/qe-projwfc-printed.mjs';

const method='catalogue.quantum-espresso-projwfc-printed';
export async function inspectQuantumEspressoProjwfc(request, signal) {
  if(signal?.aborted) throw Object.assign(Error('Cancelled'),{code:'CANCELLED'});
  if(!request || typeof request.sourceText!=='string') throw Object.assign(Error('Missing output'),{code:'VALIDATION_FAILED'});
  const result=await inspectQeProjwfcPrinted(request.sourceText,request.binding,request.selection,signal);
  if(signal?.aborted) throw Object.assign(Error('Cancelled'),{code:'CANCELLED'});
  return result;
}
export { pinQeProjwfcSelection };
export async function dispatchQuantumEspressoProjwfcAgent(text,signal) {
  let requestId='invalid-request';
  try {
    const request=JSON.parse(text);
    if(request.protocolVersion!==1||request.method!==method||typeof request.requestId!=='string'||!Array.isArray(request.arguments)||request.arguments.length!==1) throw Error();
    requestId=request.requestId;
    const value=await inspectQuantumEspressoProjwfc(request.arguments[0],signal);
    return JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
  } catch(error) {
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,error:{code:error.code||'VALIDATION_FAILED',message:'QE printed projection review withheld.'}});
  }
}
