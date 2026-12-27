import { parseJSON } from '../../../packages/imports/src/json.ts';
import { compareStudyHistory } from '../src/compare-study-attempts.mjs';

// One independently held selection line, then the complete bounded package.
// No file paths, platform callbacks, capabilities or URL resolution.
const controller=new AbortController();
const timer=setTimeout(()=>{ controller.abort(); process.stdin.destroy(); },15000);
try {
  if (process.argv.length!==2) throw Error();
  const chunks=[];
  let bytes=0;
  for await (const chunk of process.stdin) {
    bytes+=chunk.length;
    if (bytes>2097152+1026) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
    chunks.push(chunk);
  }
  controller.signal.throwIfAborted();
  const data=Buffer.concat(chunks);
  const index=data.indexOf(10);
  if (index<=0 || index>1025) throw Error();
  const decode=bytes=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const selection=parseJSON(decode(data.subarray(0,index)));
  const report=await compareStudyHistory(decode(data.subarray(index+1)),selection,controller.signal);
  controller.signal.throwIfAborted();
  process.stdout.write(JSON.stringify(report)+'\n');
} catch (error) {
  const code=controller.signal.aborted ? 'CANCELLED' :
    ['RESOURCE_LIMIT','STALE_STUDY','STALE_SETTLEMENT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
  process.stderr.write('STUDY_HISTORY_REJECTED '+code+'\n');
  process.exitCode=1;
} finally { clearTimeout(timer); }
