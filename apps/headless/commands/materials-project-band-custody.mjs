import { lstat, open } from 'node:fs/promises';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';
import { inspectMaterialsProjectBandsWithCustody } from '../../../packages/sdk/src/materials-project-band-custody.mjs';

const aggregateLimit=1048576;
const encoder=new TextEncoder();
const controller=new AbortController();
process.once('SIGINT',()=>controller.abort());

async function readExactText(path,remaining) {
  try {
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()) throw Error();
    const file=await open(path,'r');
    try {
      const stat=await file.stat();
      if(!stat.isFile()||stat.size>remaining) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      const bounded=Buffer.alloc(remaining+1);
      let count=0;
      while(count<bounded.length) {
        const result=await file.read(bounded,count,bounded.length-count,null);
        if(result.bytesRead===0) break;
        count+=result.bytesRead;
      }
      if(count>remaining) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      const bytes=bounded.subarray(0,count);
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
      if(!Buffer.from(encoder.encode(text)).equals(bytes)) throw Error();
      return {text,bytes:bytes.length};
    } finally { await file.close(); }
  } catch(error) {
    throw Object.assign(Error(),{code:error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED'});
  }
}

function errorCode(error) {
  return ['CANCELLED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN'].includes(error?.code)
    ? error.code : 'VALIDATION_FAILED';
}

async function inspectSet(paths) {
  let used=0;
  const values=[];
  for(const path of paths) {
    const item=await readExactText(path,aggregateLimit-used);
    used+=item.bytes;
    values.push(item.text);
  }
  if(controller.signal.aborted) throw Object.assign(Error(),{code:'CANCELLED'});
  const receipt=object(parseJSON(values[0]),['expected','selection']);
  return await inspectMaterialsProjectBandsWithCustody({expected:receipt.expected,selection:receipt.selection,
    sourceText:values[1],sourceRecordText:values[2],methodRecordText:values[3],rightsRecordText:values[4]},controller.signal);
}

try {
  const args=process.argv.slice(2);
  if(args.includes('--pair-summary')&&(args[0]!=='--pair-summary'||args.length!==11)) {
    throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  } else if((args[0]==='--pair'||args[0]==='--pair-summary')&&args.length!==11) {
    throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  } else if(args.length===5&&args[0]!=='--pair'&&args[0]!=='--pair-summary') {
    process.stdout.write(JSON.stringify(await inspectSet(args))+'\n');
  } else if((args[0]==='--pair'||args[0]==='--pair-summary')&&args.length===11) {
    const summary=args[0]==='--pair-summary';
    const phases=[];
    for(let index=0;index<2;index++) {
      if(controller.signal.aborted) { phases.push({status:'unavailable',code:'CANCELLED'}); continue; }
      try {
        const value=await inspectSet(args.slice(1+index*5,6+index*5));
        phases.push(summary?{status:'inspected'}:{status:'inspected',value});
      }
      catch(error) { phases.push({status:'unavailable',code:errorCode(error)}); }
    }
    if(summary) process.stdout.write(JSON.stringify({phases})+'\n');
    else {
      const [a,b]=phases;
      const reuse={source:null,structure:null,phaseIdentity:'not-established',physicalComparison:'not-performed'};
      if(a.status==='inspected'&&b.status==='inspected') {
        reuse.source=a.value.custody.sourceSHA256===b.value.custody.sourceSHA256;
        reuse.structure=a.value.identity.structureSHA256===b.value.identity.structureSHA256;
      }
      process.stdout.write(JSON.stringify({phases,reuse})+'\n');
    }
  } else throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
} catch(error) {
  const code=controller.signal.aborted?'CANCELLED':errorCode(error);
  process.stderr.write(JSON.stringify({error:{code,message:'Offline band custody check failed.'}})+'\n');
  process.exitCode=1;
}
