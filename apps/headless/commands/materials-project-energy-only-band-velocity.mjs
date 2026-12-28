import { open } from 'node:fs/promises';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';
import { dispatchEnergyOnlyBandVelocityAgent, inspectEnergyOnlyBandVelocityEvidence }
  from '../../../packages/sdk/src/materials-project-energy-only-band-velocity.mjs';

const limit = 1024 * 1024;
const allowed = new Set(['AMBIGUOUS_CROSSING','CANCELLED','PATH_ONLY_SOURCE','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN']);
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
    if (size > maxBytes) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    parts.push(bytes);
  }
  controller.signal.throwIfAborted();
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts));
}

async function readRequest(path) {
  const file = await open(path, 'r');
  try {
    if (!(await file.stat()).isFile()) throw Error();
    const value = parseJSON(await readText(file.createReadStream({ autoClose: false, signal: controller.signal }), limit));
    return object(value, ['derivative','expected','geometry','pathOnly','reciprocalConvention','schema','selection',
      'sourceBandCount','stateDeclaration','stencil','velocity']);
  } finally { await file.close(); }
}

try {
  const args = process.argv.slice(2);
  let output;
  if (args.length === 1 && args[0] === 'agent') {
    output = await dispatchEnergyOnlyBandVelocityAgent(await readText(process.stdin, limit), controller.signal);
    if (!JSON.parse(output).ok) process.exitCode = 1;
  } else if (args.length === 2 && args[0] === 'inspect') {
    const request = await readRequest(args[1]);
    const sourceText = await readText(process.stdin, limit);
    output = JSON.stringify(await inspectEnergyOnlyBandVelocityEvidence({ ...request, sourceText }, controller.signal));
  } else throw Error();
  if (Buffer.byteLength(output) > 65536) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(output + '\n');
} catch (error) {
  const code = controller.signal.aborted ? 'CANCELLED' : allowed.has(error?.code) ? error.code : 'VALIDATION_FAILED';
  process.stderr.write('ENERGY_ONLY_BAND_VELOCITY_REJECTED ' + code + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
