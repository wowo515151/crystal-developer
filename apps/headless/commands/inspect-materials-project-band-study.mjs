import { lstat, open } from 'node:fs/promises';
import { createInspectedBandStudy } from '../../../examples/inspected-band-study.mjs';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';

const maxReceiptBytes = 65536;
const maxAggregateBytes = 1048576;
const timeoutMs = 15000;
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
const deadline = setTimeout(() => controller.abort(), timeoutMs);

function failure(error) {
  return ['CANCELLED', 'RESOURCE_LIMIT', 'STALE_SELECTION', 'UNSUPPORTED_SPIN'].includes(error?.code)
    ? error.code : 'VALIDATION_FAILED';
}

async function readExact(path, limit) {
  try {
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink()) throw Error();
    const file = await open(path, 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) throw Error();
      if (stat.size > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const buffer = Buffer.alloc(limit + 1);
      let count = 0;
      while (count < buffer.length) {
        controller.signal.throwIfAborted();
        const read = await file.read(buffer, count, buffer.length - count, null);
        if (read.bytesRead === 0) break;
        count += read.bytesRead;
      }
      if (count > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const bytes = buffer.subarray(0, count);
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      if (!Buffer.from(new TextEncoder().encode(text)).equals(bytes)) throw Error();
      return { text, bytes: count };
    } finally { await file.close(); }
  } catch (error) {
    throw Object.assign(Error(), { code: controller.signal.aborted ? 'CANCELLED' : failure(error) });
  }
}

async function readGroup(selectionPath, slicePath, remaining) {
  try {
    const selectionFile = await readExact(selectionPath, Math.min(maxReceiptBytes, remaining));
    const sliceFile = await readExact(slicePath, Math.max(0, remaining - selectionFile.bytes));
    const receipt = object(parseJSON(selectionFile.text), ['expected', 'selection']);
    return { status: 'ready', group: { selection: receipt, sliceText: sliceFile.text },
      bytes: selectionFile.bytes + sliceFile.bytes };
  } catch (error) {
    return { status: 'unavailable', code: failure(error) };
  }
}

function safeResult(value) {
  return {
    status: 'inspected',
    exportSHA256: value.exportSHA256,
    inspectionSHA256: value.inspectionSHA256,
    projectionAvailable: value.projection !== null,
    provenance: 'unverified',
    rights: 'unverified'
  };
}

function unavailable(code) { return { status: 'unavailable', code }; }

try {
  const args = process.argv.slice(2);
  const includeValues = args.at(-1) === '--include-values';
  const paths = includeValues ? args.slice(0, -1) : args;
  if (paths.length !== 4) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const projectionGroup = await readGroup(paths[0], paths[1], maxAggregateBytes);
  const energyGroup = await readGroup(paths[2], paths[3],
    Math.max(0, maxAggregateBytes - (projectionGroup.bytes ?? 0)));
  const results = { projection: null, energy: null };
  if (projectionGroup.status === 'ready' || energyGroup.status === 'ready') {
    const invalidGroup = { selection: { expected: {}, selection: {
      spin: 'nonpolarized', bandIndex: 0, kIndex: 0, siteId: null, orbital: null
    } }, sliceText: '{}' };
    const study = createInspectedBandStudy({
      projection: projectionGroup.status === 'ready' ? projectionGroup.group : invalidGroup,
      energy: energyGroup.status === 'ready' ? energyGroup.group : invalidGroup
    });
    for (const [name, group] of [['projection', projectionGroup], ['energy', energyGroup]]) {
      if (group.status !== 'ready') {
        results[name] = unavailable(group.code);
        continue;
      }
      try {
        const inspected = await study.projectInput(study.requests[name], controller.signal);
        results[name] = safeResult(inspected);
        if (includeValues) results[name] = { ...results[name],
          energyEV: inspected.energyEV,
          rawProjection: inspected.projection?.rawValue ?? null };
      } catch (error) { results[name] = unavailable(failure(error)); }
    }
  } else {
    results.projection = unavailable(projectionGroup.code);
    results.energy = unavailable(energyGroup.code);
  }
  const output = { authority: 'inspection-only', execution: 'not-run', phases: results };
  const text = JSON.stringify(output);
  if (Buffer.byteLength(text) > 8192) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(text + '\n');
  if (Object.values(results).some(row => row.status !== 'inspected')) process.exitCode = 1;
} catch (error) {
  process.stderr.write(JSON.stringify({ error: { code: failure(error),
    message: 'Offline band study inspection failed.' } }) + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
