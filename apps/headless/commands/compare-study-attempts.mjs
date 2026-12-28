import { parseJSON } from '../../../packages/imports/src/json.ts';
import { compareStudyHistory, inspectStudyRecoveryParity } from '../src/compare-study-attempts.mjs';

import { inspectMolecularRecovery } from '../src/molecular-study.mjs';

// Independent custody and optional molecular evidence precede the sealed package.
// No file paths, platform callbacks, capabilities or URL resolution.
const controller=new AbortController();
function supportCounts({rows,paired,before,after}) {
  const unchanged = rows.filter(row => row.sameArtifactDigest === true).length;
  const changed = rows.filter(row => row.sameArtifactDigest === false).length;
  if (unchanged + changed !== paired) throw Error();
  return {
    schema: 'typed-study-history-counts@1',
    pairedSuccessfulBoth: paired,
    unchangedArtifact: unchanged,
    changedDigest: changed,
    unpaired: rows.length - paired,
    beforeCancelled: Number(before.cancelled),
    afterCancelled: Number(after.cancelled)
  };
}

const timer=setTimeout(()=>{ controller.abort(); process.stdin.destroy(); },15000);
try {
  const countsOnly=process.argv.length===3 && process.argv[2]==='--counts-only';
  const recovery=process.argv.length===3 && process.argv[2]==='--check-recovery';
  const molecular=process.argv.length===3 && process.argv[2]==='--check-molecular-recovery';
  if (process.argv.length!==2 && !countsOnly && !recovery && !molecular) throw Error();
  const maxBytes=2097152+1026+(molecular ? 8194+65538 : 0);
  const chunks=[];
  let bytes=0;
  for await (const chunk of process.stdin) {
    bytes+=chunk.length;
    if (bytes>maxBytes) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
    chunks.push(chunk);
  }
  controller.signal.throwIfAborted();
  const data=Buffer.concat(chunks);
  const decode=bytes=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  let offset=0;
  function readLine(limit) {
    const end=data.indexOf(10,offset);
    if (end<=offset || end-offset>limit+Number(data[end-1]===13)) throw Error();
    const content=data.subarray(offset,end);
    offset=end+1;
    return parseJSON(decode(content));
  }
  const selection=readLine(1024);
  // Preserve the original receipt bytes, including its line endings, inside
  // one JSON string. Each source has an independent bound and trust boundary.
  const roster=molecular ? readLine(8192) : null;
  const receipt=molecular ? readLine(65536) : null;
  if (data.length-offset>2097152) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
  const payload=decode(data.subarray(offset));
  const inspect=recovery ? inspectStudyRecoveryParity : compareStudyHistory;
  const report=molecular
    ? await inspectMolecularRecovery(payload,selection,receipt,roster,controller.signal)
    : await inspect(payload,selection,controller.signal);
  controller.signal.throwIfAborted();
  process.stdout.write(JSON.stringify(countsOnly ? supportCounts(report) : report)+'\n');
} catch (error) {
  const code=controller.signal.aborted ? 'CANCELLED' :
    ['RESOURCE_LIMIT','STALE_STUDY','STALE_SETTLEMENT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
  process.stderr.write('STUDY_HISTORY_REJECTED '+code+'\n');
  process.exitCode=1;
} finally { clearTimeout(timer); }
