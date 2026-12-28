import { atomMapWireLimit, dispatchMolecularMapAgent } from '../../../packages/sdk/src/molecular-atom-map.mjs';

const controller=new AbortController();
const timer=setTimeout(()=>{controller.abort();process.stdin.destroy();},15000);
try {
  const mode=process.argv[2];
  if (process.argv.length!==3 || !['prepare','reopen'].includes(mode)) throw Error();
  const chunks=[];
  let length=0;
  for await (const chunk of process.stdin) {
    length+=chunk.length;
    if (length>atomMapWireLimit+(mode==='reopen'?66:0)) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
    chunks.push(chunk);
  }
  controller.signal.throwIfAborted();
  const data=Buffer.concat(chunks);
  let pin, start=0;
  if (mode==='reopen') {
    const newline=data.indexOf(10);
    if (newline!==64 && !(newline===65 && data[64]===13)) throw Error();
    pin=data.subarray(0,64).toString('latin1');
    if (!/^[a-f0-9]{64}$/.test(pin)) throw Error();
    start=newline+1;
  }
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data.subarray(start));
  const output=await dispatchMolecularMapAgent(text,pin,controller.signal);
  controller.signal.throwIfAborted();
  process.stdout.write(output+'\n');
} catch(error) {
  const code=controller.signal.aborted ? 'CANCELLED' : error?.code==='RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED';
  process.stderr.write('MOLECULAR_MAP_REJECTED '+code+'\n');
  process.exitCode=1;
} finally { clearTimeout(timer); }
