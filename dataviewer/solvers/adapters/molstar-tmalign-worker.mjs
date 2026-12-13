import { TMAlign } from '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/tm-align.js';
import { Vec3 } from '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/vec3.js';
import { validateMolstarTMAlignInput, validateMolstarTMAlignPairs } from './molstar-tmalign-contract.mjs';
import { validateMolstarTraceViews } from './molstar-view-contract.mjs';

const MAX_PDB_COORDINATE = 999.999;
const MAX_RESULT_JSON_BYTES = 1_000_000;

function numericVector(value, label, min, max) {
  const typed = ArrayBuffer.isView(value) && !(value instanceof DataView);
  if ((!Array.isArray(value) && !typed) || value.length < min || value.length > max) throw new TypeError(`${label} has an unsupported array shape.`);
  const copy = Array.from(value);
  if (!copy.every(item => typeof item === 'number' && Number.isFinite(item))) throw new TypeError(`${label} must contain finite numbers.`);
  return copy;
}

function positions(points) {
  const value = TMAlign.Positions.empty(points.length);
  if (!value?.x || !value?.y || !value?.z
    || value.x.length !== points.length || value.y.length !== points.length || value.z.length !== points.length) {
    throw new TypeError('The pinned TM-align Positions API returned an unexpected shape.');
  }
  for (let i = 0; i < points.length; i += 1) {
    value.x[i] = points[i][0]; value.y[i] = points[i][1]; value.z[i] = points[i][2];
  }
  return value;
}

function pdbCoordinate(value) {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_PDB_COORDINATE) throw new RangeError('Aligned coordinates exceed the bounded PDB display range.');
  const encoded = value.toFixed(3);
  if (encoded.length > 8) throw new RangeError('Aligned coordinate does not fit a PDB coordinate field.');
  return encoded.padStart(8, ' ');
}

function atomLine(serial, chain, pointIndex, xyz) {
  const serialField = String(serial).padStart(5, ' '), residueField = String(pointIndex + 1).padStart(4, ' ');
  return `ATOM  ${serialField}  CA  UNK ${chain}${residueField}    ${xyz.map(pdbCoordinate).join('')}  1.00  0.00           C\n`;
}

// Preserve the default public PDB exactly: callers already rely on this projection.
function displayPdb(reference, movingAligned) {
  const rows = ['REMARK 950 CA-ONLY ALIGNMENT DISPLAY; CHAIN A=REFERENCE; CHAIN B=TRANSFORMED MOVING.\n',
    'REMARK 950 GENERIC C-ALPHA TRACE POINTS; RESIDUE NAMES ARE UNK; NO SEQUENCE OR FULL-ATOM STRUCTURE.\n'];
  let serial = 1;
  for (let i = 0; i < reference.length; i += 1) rows.push(atomLine(serial++, 'A', i, reference[i]));
  rows.push('TER\n');
  for (let i = 0; i < movingAligned.length; i += 1) rows.push(atomLine(serial++, 'B', i, movingAligned[i]));
  rows.push('TER\nEND\n');
  return rows.join('');
}

function isolatedPdb(rows, chain, title) {
  const text = [`REMARK 950 ${title}\n`,
    'REMARK 950 GENERIC C-ALPHA TRACE POINTS; RESIDUE NAMES ARE UNK; RESIDUE NUMBER IS ORIGINAL ZERO-BASED POINT INDEX PLUS ONE.\n',
    ...rows.map(({ index, point }, serial) => atomLine(serial + 1, chain, index, point)), 'TER\nEND\n'].join('');
  return { format: 'pdb', data: text, label: title, units: 'Å' };
}

function checkedResult(raw, request) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('TM-align returned no result record.');
  const tmScoreA = raw.tmScoreA, tmScoreB = raw.tmScoreB, rmsd = raw.rmsd, alignedLength = raw.alignedLength;
  if (![tmScoreA, tmScoreB, rmsd].every(Number.isFinite) || tmScoreA < 0 || tmScoreA > 1.000001
    || tmScoreB < 0 || tmScoreB > 1.000001 || rmsd < 0
    || !Number.isSafeInteger(alignedLength) || alignedLength < 1
    || alignedLength > Math.min(request.referenceCoordinatesAngstrom.length, request.movingCoordinatesAngstrom.length)) {
    throw new RangeError('TM-align returned non-finite or out-of-scope metrics.');
  }
  const pairs = validateMolstarTMAlignPairs(raw, request.referenceCoordinatesAngstrom.length, request.movingCoordinatesAngstrom.length);
  const transform = numericVector(raw.bTransform, 'bTransform', 16, 16);
  const alignedMoving = request.movingCoordinatesAngstrom.map(point => {
    const output = new Float64Array(3);
    Vec3.transformMat4(output, point, transform);
    if (!output.every(Number.isFinite)) throw new RangeError('TM-align transform produced non-finite display coordinates.');
    return Array.from(output);
  });
  const defaultPdb = displayPdb(request.referenceCoordinatesAngstrom, alignedMoving);
  const referencePdb = isolatedPdb(request.referenceCoordinatesAngstrom.map((point, index) => ({ index, point })), 'A', 'CA-ONLY REFERENCE TRACE; NOT A COMPLETE MOLECULE.');
  const movingPdb = isolatedPdb(request.movingCoordinatesAngstrom.map((point, index) => ({ index, point })), 'B', 'CA-ONLY ORIGINAL MOVING TRACE; NOT A COMPLETE MOLECULE.');
  const alignedPairsPdb = [
    'REMARK 950 CA-ONLY ALIGNED PAIRS; CHAIN A=REFERENCE; CHAIN B=TRANSFORMED MOVING.\n',
    'REMARK 950 RESIDUE NUMBER IS ORIGINAL ZERO-BASED SOURCE POINT INDEX PLUS ONE; NO SEQUENCE OR FULL-ATOM STRUCTURE.\n',
    ...pairs.map(([referenceIndex, movingIndex], serial) => atomLine(serial + 1, 'A', referenceIndex, request.referenceCoordinatesAngstrom[referenceIndex])),
    'TER\n',
    ...pairs.map(([referenceIndex, movingIndex], serial) => atomLine(pairs.length + serial + 1, 'B', movingIndex, alignedMoving[movingIndex])),
    'TER\nEND\n',
  ].join('');
  const structure = { format: 'pdb', data: defaultPdb,
    label: 'CA-only overlay · chain A reference · chain B transformed moving', units: 'Å' };
  const molstarTraceViews = validateMolstarTraceViews({
    schema: 'crystaldeveloper.molstar-tmalign-trace-views.v1', selectedViewKey: 'aligned-overlay',
    views: [
      { key: 'aligned-overlay', label: 'Aligned overlay', note: 'Complete reference plus transformed moving C-alpha traces.', structure },
      { key: 'reference', label: 'Reference trace', note: 'Caller-supplied reference C-alpha points in input order.', structure: referencePdb },
      { key: 'original-moving', label: 'Original moving trace', note: 'Caller-supplied moving C-alpha points before the returned transform.', structure: movingPdb },
      { key: 'aligned-pairs', label: 'Aligned pairs', note: 'Only validated alignment pairs; residue numbers retain original source point indices.', structure: { format: 'pdb', data: alignedPairsPdb, label: 'CA-only aligned pairs · source-indexed', units: 'Å' } },
    ],
    referencePointIndices: request.referenceCoordinatesAngstrom.map((_, index) => index),
    movingPointIndices: request.movingCoordinatesAngstrom.map((_, index) => index), alignmentPairs: pairs, transformBToA: transform,
    referenceCoordinatesAngstrom: request.referenceCoordinatesAngstrom,
    movingCoordinatesAngstrom: request.movingCoordinatesAngstrom,
    transformedMovingCoordinatesAngstrom: alignedMoving,
  }, structure, pairs.length);
  const result = {
    summary: 'Molstar TM-align aligned the submitted C-alpha coordinate traces. The display overlays the complete reference trace and transformed moving trace; it contains generic CA-only points, not sequence alignment or a full-atom structure.',
    metrics: [
      { label: 'TM-score A', value: tmScoreA, units: 'dimensionless' },
      { label: 'TM-score B', value: tmScoreB, units: 'dimensionless' },
      { label: 'Aligned RMSD', value: rmsd, units: 'Å (input coordinate convention)' },
      { label: 'Aligned length', value: alignedLength, units: 'C-alpha pairs' },
    ],
    structure,
    molstarTraceViews,
    provenance: {
      engine: 'Molstar TM-align 5.13.0', method: 'TMAlign.compute',
      upstreamEntry: 'lib/mol-math/linear-algebra/3d/tm-align.js',
      transform: 'upstream bTransform applied moving-to-reference with upstream Vec3.transformMat4',
      coordinateConvention: 'caller-supplied C-alpha coordinates named in Å; low-level API does not separately declare units',
      sequenceIdentity: 'omitted because no sequences are submitted',
      alignmentPairCount: pairs.length,
    },
  };
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > MAX_RESULT_JSON_BYTES) throw new RangeError('Molstar trace-view result exceeds the 1 MB JSON bound.');
  return result;
}

self.addEventListener('message', async event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const request = validateMolstarTMAlignInput(message.input);
    const result = await TMAlign.compute({
      a: positions(request.referenceCoordinatesAngstrom),
      b: positions(request.movingCoordinatesAngstrom),
    });
    self.postMessage({ type: 'result', requestId: 1, result: checkedResult(result, request) });
  } catch (error) {
    const inputError = error instanceof TypeError || error instanceof RangeError;
    self.postMessage({ type: 'error', requestId: 1,
      code: inputError ? 'MOLSTAR_TMALIGN_INPUT_OR_RESULT_REJECTED' : 'MOLSTAR_TMALIGN_CALCULATION_FAILED',
      message: String(inputError ? error.message : 'Molstar TM-align calculation failed.').slice(0, 240) });
  }
});
