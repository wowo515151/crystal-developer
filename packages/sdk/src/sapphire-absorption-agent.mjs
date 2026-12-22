import {screenSapphireAbsorption} from './sapphire-absorption-native.mjs';
import {inspectJson} from '../../contracts/src/json.ts';
export async function dispatchSapphireAbsorptionAgent(text,signal){
  let requestId='invalid-request',method='invalid-request';const fail=code=>{throw Object.assign(Error(),{code});};
  try{
    if(signal?.aborted)fail('CANCELLED');
    if(typeof text!=='string'||new TextEncoder().encode(text).length>136000)fail('RESOURCE_LIMIT');
    const c=JSON.parse(text);inspectJson(c,{maxBytes:136000,maxDepth:28,maxNodes:4208,maxArrayLength:128,maxProperties:64});
    if(!c||Object.keys(c).sort().join(',')!=='arguments,method,protocolVersion,requestId'||c.protocolVersion!==1||
      c.method!=='materials.sapphire.absorptionScreen'||typeof c.requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId)||
      !Array.isArray(c.arguments)||c.arguments.length!==2)fail('VALIDATION_FAILED');
    requestId=c.requestId;method=c.method;const value=await screenSapphireAbsorption(c.arguments[0],c.arguments[1],signal);
    return JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
  }catch(error){
    const code=['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','UNSUPPORTED_CAPABILITY','NUMERIC_RANGE'].includes(error?.code)?error.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,error:{code,message:'Sapphire absorption screen unavailable.',diagnostics:[]}});
  }
}
