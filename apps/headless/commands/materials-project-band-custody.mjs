import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';
import { compareMaterialsProjectSourceRow, inspectMaterialsProjectBandCustodyPair,
  inspectMaterialsProjectBandsWithCustody } from '../../../packages/sdk/src/materials-project-band-custody.mjs';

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

async function readSet(paths,used=0) {
  const values=[];
  for(const path of paths) {
    const item=await readExactText(path,aggregateLimit-used);
    used+=item.bytes;
    values.push(item.text);
  }
  if(controller.signal.aborted) throw Object.assign(Error(),{code:'CANCELLED'});
  const receipt=object(parseJSON(values[0]),['expected','selection']);
  return {expected:receipt.expected,selection:receipt.selection,sourceText:values[1],sourceRecordText:values[2],
    methodRecordText:values[3],rightsRecordText:values[4]};
}

function compareTaskGroup(record,declared,review) {
  if(record===undefined) return declared ? {status:'missing-independent-record'} : undefined;
  const group=object(record,['spin','kIndex','siteIndex','orbitalIndex','members']);
  const stale=()=>{throw Object.assign(Error(),{code:'STALE_SELECTION'});};
  if(!declared || ['spin','kIndex','siteIndex','orbitalIndex'].some(key=>group[key]!==declared[key])) stale();
  if(!Array.isArray(group.members) || group.members.length!==declared.multiplicity) stale();
  const remaining=new Map(declared.members.map(member=>[member.bandIndex,member]));
  for(const entry of group.members) {
    const member=object(entry,['bandIndex','energyEV','rawValue']);
    const expected=remaining.get(member.bandIndex);
    if(!expected || expected.energyEV!==member.energyEV || expected.rawValue!==member.rawValue) stale();
    remaining.delete(member.bandIndex);
  }
  if(remaining.size) stale();
  return {status:review==='declared-group-only'?'matched-declaration':'withheld',compared:group.members.length};
}

async function checkTaskRoute(digest,path,paths) {
  const route=await readExactText(path,aggregateLimit);
  if(!/^[a-f0-9]{64}$/.test(digest)) throw Error();
  const stale=()=>{throw Object.assign(Error(),{code:'STALE_SELECTION'});};
  if(createHash('sha256').update(route.text).digest('hex')!==digest) stale();
  const evidence=object(parseJSON(route.text),['schema','release','collection','sampling','bandProperty','sourceGroup'],['sourceGroup']);
  if(evidence.schema!=='mp-band-task-route@1') throw Error();
  const property=object(evidence.bandProperty,['material_id','task_id']);
  const request=await readSet(paths,route.bytes);
  const result=await compareMaterialsProjectSourceRow(request,controller.signal);
  const row=parseJSON(request.sourceRecordText);
  if(property.material_id!==row.materialId || property.task_id!==row.taskId ||
    evidence.sampling!==row.point.sampling || evidence.collection!==row.collection ||
    evidence.release!==row.release) stale();
  const group=compareTaskGroup(evidence.sourceGroup,request.expected.sourceGroup,result.receipt.groupReview);
  return {...result,taskRoute:{status:'matched',sha256:digest,sampling:evidence.sampling,
    ...(group ? {group} : {})}};
}

async function inspectSet(paths) {
  return await inspectMaterialsProjectBandsWithCustody(await readSet(paths),controller.signal);
}

try {
  const args=process.argv.slice(2);
  if(args.some((arg,index)=>index>0&&(arg==='--pair-summary'||arg==='--pair'||arg==='--source-row'||arg==='--task-route'))) {
    throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  } else if(args[0]==='--task-route') {
    if(args.length!==8) throw Error();
    const result=await checkTaskRoute(args[1],args[2],args.slice(3));
    process.stdout.write(JSON.stringify(result)+'\n');
  } else if(args[0]==='--source-row') {
    if(args.length!==6) throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
    const request=await readSet(args.slice(1));
    process.stdout.write(JSON.stringify(await compareMaterialsProjectSourceRow(request,controller.signal))+'\n');
  } else if((args[0]==='--pair'||args[0]==='--pair-summary')&&args.length!==11) {
    throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  } else if(args.length===5&&args[0]!=='--pair'&&args[0]!=='--pair-summary') {
    process.stdout.write(JSON.stringify(await inspectSet(args))+'\n');
  } else if((args[0]==='--pair'||args[0]==='--pair-summary')&&args.length===11) {
    const summary=args[0]==='--pair-summary';
    const requests=[];
    for(let index=0;index<2;index++) {
      if(controller.signal.aborted) { requests.push({readFailure:'CANCELLED'}); continue; }
      try { requests.push(await readSet(args.slice(1+index*5,6+index*5))); }
      catch(error) { requests.push({readFailure:errorCode(error)}); }
    }
    const pair=await inspectMaterialsProjectBandCustodyPair(requests,controller.signal);
    if(summary) process.stdout.write(JSON.stringify({phases:pair.phases.map(phase=>phase.status==='inspected'
      ? {status:'inspected'}:{status:'unavailable',code:phase.code})})+'\n');
    else process.stdout.write(JSON.stringify(pair)+'\n');
  } else throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
} catch(error) {
  const code=controller.signal.aborted?'CANCELLED':errorCode(error);
  process.stderr.write(JSON.stringify({error:{code,message:'Offline band custody check failed.'}})+'\n');
  process.exitCode=1;
}
