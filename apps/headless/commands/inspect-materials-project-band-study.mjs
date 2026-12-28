import { lstat, open } from 'node:fs/promises';
import { compareInspectedBandPoints, createInspectedBandStudy } from '../../../examples/inspected-band-study.mjs';
import { inspectMaterialsProjectBands } from '../../../packages/sdk/src/materials-project-bands.mjs';
import { reviewProjectionOrder } from '../../../packages/sdk/src/materials-project-projection-order.mjs';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';

const maxReceiptBytes = 65536;
const maxSliceBytes = 1048576;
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

async function readGroup(selectionPath, slicePath) {
  try {
    const selectionFile = await readExact(selectionPath, maxReceiptBytes);
    const sliceFile = await readExact(slicePath, maxSliceBytes);
    const receipt = object(parseJSON(selectionFile.text), ['expected', 'selection']);
    return { status: 'ready', group: { selection: receipt, sliceText: sliceFile.text } };
  } catch (error) {
    return { status: 'unavailable', code: failure(error) };
  }
}

function safeResult(value, includePrivate) {
  return {
    status: 'inspected',
    projectionAvailable: value.projection !== null,
    provenance: 'unverified',
    rights: 'unverified',
    ...(includePrivate ? { exportSHA256: value.exportSHA256,
      inspectionSHA256: value.inspectionSHA256 } : {})
  };
}

function unavailable(code) { return { status: 'unavailable', code }; }

function selectedTrace(reading, request) {
  const { identity, selection, sourcePosition, projection } = reading;
  return {
    materialId: identity.materialId, taskId: identity.taskId,
    structureSHA256: identity.structureSHA256, methodSHA256: identity.methodSHA256,
    sourceSHA256: identity.sourceSHA256, rightsSHA256: identity.rightsSHA256,
    sampling: identity.sampling, coordinateConvention: identity.coordinateConvention,
    energyZero: identity.energyZero, kFractional: reading.kFractional,
    selection, sourcePosition: sourcePosition ?? null,
    localSiteIndex: projection?.siteIndex ?? null, localOrbitalIndex: projection?.orbitalIndex ?? null,
    projectorDefinition: identity.projectorDefinition ?? null,
    orderCheck: reviewProjectionOrder(reading, request.sourceText),
    pointMatched: Boolean(reading.matchedSourcePoint),
    checkedEntries: reading.matchedSourceChecks?.length ?? 0,
    sourceGroup: reading.sourceGroup ?? null,
    projectorMatched: reading.matchedProjectorDefinition === true,
    pinnedRecords: ['sourceSHA256','methodSHA256','rightsSHA256'].filter(key=>Object.hasOwn(request.expected,key)),
    normalized: reading.normalized, projectionGap: reading.projectionGap
  };
}

try {
  const args = process.argv.slice(2);
  const paths = args.slice(0, 4);
  const options = args.slice(4);
  const allowedOptions = new Set(['--include-values', '--include-private', '--include-trace']);
  if (options.some(option => !allowedOptions.has(option)) || new Set(options).size !== options.length) {
    throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  }
  if (paths.length !== 4 || paths.some(path => !path || path.startsWith('--'))) {
    throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  }
  const includeValues = options.includes('--include-values');
  const includePrivate = options.includes('--include-private');
  const includeTrace = options.includes('--include-trace');
  if (includeTrace && !(includePrivate && includeValues)) {
    throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  }
  const projectionGroup = await readGroup(paths[0], paths[1]);
  const energyGroup = await readGroup(paths[2], paths[3]);
  const results = { projection: null, energy: null };
  const readings = {};
  const invalidGroup = { selection: { expected: {}, selection: {
    spin: 'nonpolarized', bandIndex: 0, kIndex: 0, siteId: null, orbital: null
  } }, sliceText: '{}' };
  for (const [name, group] of [['projection', projectionGroup], ['energy', energyGroup]]) {
    if (group.status !== 'ready') {
      results[name] = unavailable(group.code);
      continue;
    }
    try {
      // Construct and inspect one sibling at a time. The paired plan constructor
      // can reject a slot's bounded structure or aggregate serialization; that
      // must not suppress an independently useful result for the other slot.
      const study = createInspectedBandStudy({
        projection: name === 'projection' ? group.group : invalidGroup,
        energy: name === 'energy' ? group.group : invalidGroup
      });
      const request = study.requests[name];
      const inspected = await inspectMaterialsProjectBands(request, controller.signal);
      results[name] = safeResult(inspected, includePrivate);
      if (includeTrace) {
        results[name].trace = selectedTrace(inspected, request);
        readings[name] = inspected;
      }
      if (includeValues) results[name] = { ...results[name],
        energyEV: inspected.energyEV,
        rawProjection: inspected.projection?.rawValue ?? null };
    } catch (error) { results[name] = unavailable(failure(error)); }
  }
  const output = { authority: 'inspection-only', execution: 'not-run', phases: results };
  if (includeTrace) output.comparison = compareInspectedBandPoints(readings.projection, readings.energy);
  const text = JSON.stringify(output);
  if (Buffer.byteLength(text) > 8192) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(text + '\n');
  if (Object.values(results).some(row => row.status !== 'inspected')) process.exitCode = 1;
} catch (error) {
  process.stderr.write(JSON.stringify({ error: { code: failure(error),
    message: 'Offline band study inspection failed.' } }) + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
