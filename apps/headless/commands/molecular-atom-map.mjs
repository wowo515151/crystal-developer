import { atomMapWireLimit, dispatchMolecularMapAgent } from '../../../packages/sdk/src/molecular-atom-map.mjs';

import { parseJSON } from '../../../packages/imports/src/json.ts';
import { inspectMolecularMapPackage } from '../src/molecular-atom-map-project.mjs';

// Only stdin carries the caller's local selection, custody and whole archive.
// Even on success this support projection never echoes the map or project.
async function inspectMapArchiveInput(data, signal) {
  signal?.throwIfAborted();
  const decode=part=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(part);
  let offset=0;
  function frame(maxBytes) {
    const end=data.indexOf(10,offset);
    if (end<=offset || end-offset>maxBytes+Number(data[end-1]===13)) throw Error();
    const line=data.subarray(offset,end);
    offset=end+1;
    return parseJSON(decode(line));
  }
  const pins=frame(1024);
  const selection=frame(1048576);
  if (data.length-offset>2097152) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
  const checked=await inspectMolecularMapPackage(decode(data.subarray(offset)),selection,pins,signal);
  return JSON.stringify({schema:'molecular-map-package-check@1',state:checked.state,
    atomCount:checked.artifact.mapping.length,imported:checked.imported,executed:checked.executed,
    automaticSelection:checked.automaticSelection,scientificAdmission:checked.scientificAdmission,
    authority:checked.authority,resumeAllowed:checked.resumeAllowed,permissionStatus:checked.permissionStatus});
}

const controller=new AbortController();
const timer=setTimeout(()=>{controller.abort();process.stdin.destroy();},15000);
try {
  const mode=process.argv[2];
  if (process.argv.length!==3 || !['prepare','reopen','inspect-package'].includes(mode)) throw Error();
  const limit=mode==='inspect-package' ? 1026+1048578+2097152 : atomMapWireLimit+(mode==='reopen'?66:0);
  const chunks=[];
  let length=0;
  for await (const chunk of process.stdin) {
    length+=chunk.length;
    if (length>limit) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
    chunks.push(chunk);
  }
  controller.signal.throwIfAborted();
  const data=Buffer.concat(chunks);
  let output;
  if(mode==='inspect-package'){
    output=await inspectMapArchiveInput(data,controller.signal);
  }else{
    let pin, start=0;
    if (mode==='reopen') {
      const newline=data.indexOf(10);
      if (newline!==64 && !(newline===65 && data[64]===13)) throw Error();
      pin=data.subarray(0,64).toString('latin1');
      if (!/^[a-f0-9]{64}$/.test(pin)) throw Error();
      start=newline+1;
    }
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data.subarray(start));
    output=await dispatchMolecularMapAgent(text,pin,controller.signal);
  }
  controller.signal.throwIfAborted();
  process.stdout.write(output+'\n');
} catch(error) {
  const code=controller.signal.aborted ? 'CANCELLED' : error?.code==='RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED';
  process.stderr.write('MOLECULAR_MAP_REJECTED '+code+'\n');
  process.exitCode=1;
} finally { clearTimeout(timer); }
