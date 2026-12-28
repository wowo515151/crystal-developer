#!/usr/bin/env node
import { open } from 'node:fs/promises';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { parseJSON } from '../../../packages/imports/src/json.ts';
import { inspectVaspProcar, pinVaspProcarInput } from '../../../packages/sdk/src/vasp-procar-printed.mjs';

const sourceLimit = 8 * 1024 * 1024, receiptLimit = 131072;
const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 15000);

async function readBytes(stream, limit) {
  const parts = []; let size = 0;
  for await (const part of stream) {
    size += part.byteLength;
    if (size > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    parts.push(new Uint8Array(part));
  }
  if (controller.signal.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return bytes;
}

async function readReceipt(path) {
  const file = await open(path, 'r');
  try {
    if (!(await file.stat()).isFile()) throw Error();
    const bytes = await readBytes(file.createReadStream({ autoClose: false, signal: controller.signal }), receiptLimit);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const value = parseJSON(text);
    inspectJson(value, { maxBytes: receiptLimit, maxDepth: 10, maxNodes: 12000, maxArrayLength: 512, maxProperties: 32 });
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  } finally { await file.close(); }
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !['pin', 'inspect'].includes(args[0]) || !args[1] || args[1].startsWith('--')) throw Error();
  const input = await readReceipt(args[1]);
  const sourceBytes = await readBytes(process.stdin, sourceLimit);
  let output;
  if (args[0] === 'pin') {
    if (Object.keys(input).sort().join(',') !== 'binding,selection') throw Error();
    output = { schema: 'vasp-procar-selection@1', binding: input.binding,
      selection: await pinVaspProcarInput(sourceBytes, input.binding, input.selection) };
  } else {
    if (Object.keys(input).sort().join(',') !== 'binding,schema,selection' || input.schema !== 'vasp-procar-selection@1') throw Error();
    output = await inspectVaspProcar({ sourceBytes, binding: input.binding, selection: input.selection }, controller.signal);
  }
  const text = JSON.stringify(output);
  if (args[0] === 'pin' && Buffer.byteLength(text) + 1 > receiptLimit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  if (Buffer.byteLength(text) > 262144) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(text + '\n');
} catch (error) {
  const code = controller.signal.aborted ? 'CANCELLED' : error?.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED';
  process.stderr.write(`VASP_PROCAR_INSPECTION_WITHHELD ${code}\n`);
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
