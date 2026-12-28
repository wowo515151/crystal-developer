import { open } from 'node:fs/promises';
import { inspectProjectionOrder } from '../../../packages/sdk/src/materials-project-projection-order.mjs';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';
import { dispatchMaterialsProjectBandsAgent, inspectMaterialsProjectBands }
  from '../../../packages/sdk/src/materials-project-bands.mjs';
import { inspectMaterialsProjectBandPair, inspectProjectionOrderPair } from '../../../packages/sdk/src/materials-project-band-pair.mjs';
import { dispatchMaterialsProjectBandPackageAgent } from '../../../packages/sdk/src/materials-project-band-package.mjs';

const limit = 1024 * 1024;
const allowed = new Set(['CANCELLED','RESOURCE_LIMIT','UNSUPPORTED_SPIN','STALE_SELECTION']);
const controller = new AbortController();
const deadline = setTimeout(() => {
  controller.abort();
  process.stdin.destroy();
}, 15000);

async function readText(stream, maxBytes) {
  const parts = [];
  let size = 0;
  for await (const bytes of stream) {
    size += bytes.length;
    if (size > maxBytes) throw Object.assign(Error(), {code:'RESOURCE_LIMIT'});
    parts.push(bytes);
  }
  controller.signal.throwIfAborted();
  // Preserve a BOM for explicit rejection instead of silently changing pinned bytes.
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(parts));
}

async function readSelection(path) {
  const file = await open(path,'r');
  try {
    if (!(await file.stat()).isFile()) throw Error();
    const stream = file.createReadStream({autoClose:false,signal:controller.signal});
    return object(parseJSON(await readText(stream,65536)),['expected','selection']);
  } finally {
    await file.close();
  }
}

async function readLocalText(path) {
  const file = await open(path,'r');
  try {
    if (!(await file.stat()).isFile()) throw Error();
    return await readText(file.createReadStream({autoClose:false,signal:controller.signal}),limit);
  } finally {
    await file.close();
  }
}

async function readPhase(selectionPath,slicePath) {
  try {
    const [receipt,sourceText]=await Promise.all([readSelection(selectionPath),readLocalText(slicePath)]);
    return {expected:receipt.expected,selection:receipt.selection,sourceText};
  } catch(error) {
    throw Object.assign(Error(),{code:controller.signal.aborted?'CANCELLED':allowed.has(error?.code)?error.code:'VALIDATION_FAILED'});
  }
}

try {
  const args = process.argv.slice(2);
  const errorsOnly=args[0]==='check-order-pair'&&args[1]==='--errors-only'&&args.length===6;
  if(args.slice(1).includes('--errors-only')&&!errorsOnly) throw Error();
  let output;
  if (args.length===1 && args[0]==='agent') {
    const text=await readText(process.stdin,4*limit+65536+16384);
    let command;
    try { command=parseJSON(text); } catch { command=undefined; }
    const pairPackage=command?.method==='catalogue.materials-project-band-package';
    if (!pairPackage && Buffer.byteLength(text)>limit) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
    output = pairPackage
      ? await dispatchMaterialsProjectBandPackageAgent(text,controller.signal)
      : await dispatchMaterialsProjectBandsAgent(text,controller.signal);
    if (!JSON.parse(output).ok) process.exitCode = 1;
  } else if (args.length===2 && (args[0]==='inspect' || args[0]==='check-order')) {
    const receipt = await readSelection(args[1]);
    const sourceText = await readText(process.stdin,limit);
    const inspect = args[0]==='check-order' ? inspectProjectionOrder : inspectMaterialsProjectBands;
    output = JSON.stringify(await inspect({...receipt,sourceText},controller.signal));
  } else if ((args.length===5 || errorsOnly) && (args[0]==='inspect-pair' || args[0]==='check-order-pair')) {
    const paths=errorsOnly?args.slice(2):args.slice(1);
    if (paths.some(arg => !arg || arg.startsWith('--') ||
        arg==='inspect-pair' || arg==='check-order-pair')) throw Error();
    const phases=[];
    for (const [selectionPath,slicePath] of [[paths[0],paths[1]],[paths[2],paths[3]]]) {
      try { phases.push(await readPhase(selectionPath,slicePath)); }
      catch(error) { phases.push({readFailure:error?.code??'VALIDATION_FAILED'}); }
    }
    const inspectPair = args[0]==='check-order-pair' ? inspectProjectionOrderPair : inspectMaterialsProjectBandPair;
    const result=await inspectPair(phases,controller.signal);
    output=errorsOnly?JSON.stringify({errors:[...new Set(result.phases
      .filter(phase=>phase.status==='unavailable').map(phase=>phase.code))].sort()}):JSON.stringify(result);
  } else throw Error();
  const outputLimit=args[0]==='inspect-pair' ? 2*65536+1024 : args[0]==='agent' ? 2*limit+65536+8192 : 65536;
  if (Buffer.byteLength(output)>outputLimit) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
  process.stdout.write(output+'\n');
} catch (error) {
  const code = controller.signal.aborted ? 'CANCELLED' : allowed.has(error?.code) ? error.code : 'VALIDATION_FAILED';
  process.stderr.write('BAND_SELECTION_REJECTED '+code+'\n');
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
}
