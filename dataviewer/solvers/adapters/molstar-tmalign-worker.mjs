import { TMAlign } from '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/tm-align.js';
import { Vec3 } from '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/vec3.js';
import { validateMolstarTMAlignInput, validateMolstarTMAlignPairs } from './molstar-tmalign-contract.mjs';

const MAX_PDB_COORDINATE = 999.999;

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

function atomLine(serial, chain, residue, xyz) {
  const serialField = String(serial).padStart(5, ' '), residueField = String(residue).padStart(4, ' ');
  return `ATOM  ${serialField}  CA  UNK ${chain}${residueField}    ${xyz.map(pdbCoordinate).join('')}  1.00  0.00           C\n`;
}

function displayPdb(reference, movingAligned) {
  const rows = ['REMARK 950 CA-ONLY ALIGNMENT DISPLAY; CHAIN A=REFERENCE; CHAIN B=TRANSFORMED MOVING.\n',
    'REMARK 950 GENERIC C-ALPHA TRACE POINTS; RESIDUE NAMES ARE UNK; NO SEQUENCE OR FULL-ATOM STRUCTURE.\n'];
  let serial = 1;
  for (let i = 0; i < reference.length; i += 1) rows.push(atomLine(serial++, 'A', i + 1, reference[i]));
  rows.push('TER\n');
  for (let i = 0; i < movingAligned.length; i += 1) rows.push(atomLine(serial++, 'B', i + 1, movingAligned[i]));
  rows.push('TER\nEND\n');
  return rows.join('');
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
  return {
    summary: 'Molstar TM-align aligned the submitted C-alpha coordinate traces. The display overlays the complete reference trace and transformed moving trace; it contains generic CA-only points, not sequence alignment or a full-atom structure.',
    metrics: [
      { label: 'TM-score A', value: tmScoreA, units: 'dimensionless' },
      { label: 'TM-score B', value: tmScoreB, units: 'dimensionless' },
      { label: 'Aligned RMSD', value: rmsd, units: 'Å (input coordinate convention)' },
      { label: 'Aligned length', value: alignedLength, units: 'C-alpha pairs' },
    ],
    structure: { format: 'pdb', data: displayPdb(request.referenceCoordinatesAngstrom, alignedMoving),
      label: 'CA-only overlay · chain A reference · chain B transformed moving', units: 'Å' },
    provenance: {
      engine: 'Molstar TM-align 5.13.0', method: 'TMAlign.compute',
      upstreamEntry: 'lib/mol-math/linear-algebra/3d/tm-align.js',
      transform: 'upstream bTransform applied moving-to-reference with upstream Vec3.transformMat4',
      coordinateConvention: 'caller-supplied C-alpha coordinates named in Å; low-level API does not separately declare units',
      sequenceIdentity: 'omitted because no sequences are submitted',
      alignmentPairCount: pairs.length,
    },
  };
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
