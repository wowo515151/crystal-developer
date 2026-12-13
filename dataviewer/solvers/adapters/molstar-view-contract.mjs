const TRACE_VIEW_KEYS = Object.freeze(['aligned-overlay', 'reference', 'original-moving', 'aligned-pairs']);
const MAX_VIEW_JSON_BYTES = 1_000_000;
const DEFAULT_MOLSTAR_SUMMARY = 'Molstar TM-align aligned the submitted C-alpha coordinate traces. The display overlays the complete reference trace and transformed moving trace; it contains generic CA-only points, not sequence alignment or a full-atom structure.';

function plainRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${label} must be a plain record.`);
  return value;
}

function denseDataArray(value, label, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TypeError(`${label} has an unsupported array shape.`);
  if (Reflect.ownKeys(value).length !== value.length + 1) throw new TypeError(`${label} must be dense and contain no extra fields.`);
  const copy = new Array(value.length);
  for (let i = 0; i < value.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new TypeError(`${label} entries must be enumerable data values.`);
    copy[i] = descriptor.value;
  }
  return copy;
}

function dataRecord(value, label, requiredKeys) {
  plainRecord(value, label);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== requiredKeys.length || keys.some(key => typeof key !== 'string' || !requiredKeys.includes(key))) throw new TypeError(`${label} has unsupported or missing fields.`);
  const copy = {};
  for (const key of requiredKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new TypeError(`${label} fields must be enumerable data values.`);
    copy[key] = descriptor.value;
  }
  return copy;
}

function boundedPdb(value, label) {
  const structure = dataRecord(value, label, ['format', 'data', 'label', 'units']);
  if (structure.format !== 'pdb' || typeof structure.data !== 'string' || structure.data.length > 80_000
    || typeof structure.label !== 'string' || structure.label.length > 120 || structure.units !== 'Å') {
    throw new TypeError(`${label} must be a bounded PDB C-alpha trace view in Å.`);
  }
  return Object.freeze(structure);
}

function coordinateTriples(value, label, maximum, minCount = 3) {
  const points = denseDataArray(value, label, minCount, 64).map((rawPoint, index) => {
    const point = denseDataArray(rawPoint, `${label}[${index}]`, 3, 3);
    if (!point.every(component => typeof component === 'number' && Number.isFinite(component) && Math.abs(component) <= maximum)) {
      throw new RangeError(`${label}[${index}] must be a finite bounded coordinate triple.`);
    }
    return Object.freeze(point);
  });
  return Object.freeze(points);
}

function validatePdbCoordinates(structure, expected, label) {
  const rows = structure.data.split('\n');
  const atoms = [];
  for (const line of rows) {
    if (!line) continue;
    if (line.startsWith('ATOM  ')) {
      if (line.length < 78 || line.slice(12, 16) !== ' CA ' || line.slice(17, 20) !== 'UNK' || line.slice(76, 78) !== ' C') {
        throw new TypeError(`${label} contains a non-generic C-alpha atom record.`);
      }
      const coordinateFields = [line.slice(30, 38), line.slice(38, 46), line.slice(46, 54)];
      if (!coordinateFields.every(field => /^\s*-?\d+\.\d{3}$/u.test(field))) throw new TypeError(`${label} contains malformed PDB coordinate fields.`);
      const xyz = coordinateFields.map(Number);
      if (!xyz.every(Number.isFinite)) throw new TypeError(`${label} contains non-finite PDB coordinates.`);
      const residueField = line.slice(22, 26);
      if (!/^\s*\d{1,4}$/u.test(residueField)) throw new TypeError(`${label} contains an invalid PDB source-point index.`);
      atoms.push({ chain: line[21], residue: Number(residueField), xyz });
    } else if (!line.startsWith('REMARK 950 ') && line !== 'TER' && line !== 'END') {
      throw new TypeError(`${label} contains an unsupported PDB record.`);
    }
  }
  const expectedAtoms = expected.flatMap(([chain, indices, points]) => indices.map(index => ({ chain, index, point: points[index] })));
  if (atoms.length !== expectedAtoms.length) throw new RangeError(`${label} atom count does not match cached source points.`);
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i], expectedAtom = expectedAtoms[i];
    const expectedXYZ = expectedAtom.point.map(component => Number(component.toFixed(3)));
    if (atom.chain !== expectedAtom.chain || atom.residue !== expectedAtom.index + 1
      || atom.xyz.some((component, axis) => component !== expectedXYZ[axis])) {
      throw new TypeError(`${label} atom does not correspond to its cached source index and coordinates.`);
    }
  }
}

export function validateMolstarTraceViews(value, defaultStructure, expectedPairCount) {
  value = dataRecord(value, 'Molstar trace views', ['schema', 'selectedViewKey', 'views', 'referencePointIndices', 'movingPointIndices', 'alignmentPairs', 'transformBToA',
    'referenceCoordinatesAngstrom', 'movingCoordinatesAngstrom', 'transformedMovingCoordinatesAngstrom']);
  if (value.schema !== 'crystaldeveloper.molstar-tmalign-trace-views.v1'
    || !Array.isArray(value.views) || value.views.length !== TRACE_VIEW_KEYS.length
    || !TRACE_VIEW_KEYS.includes(value.selectedViewKey)) throw new TypeError('Molstar trace-view schema or selected view is invalid.');
  const rawViews = denseDataArray(value.views, 'Molstar trace views', TRACE_VIEW_KEYS.length, TRACE_VIEW_KEYS.length);
  const views = rawViews.map((rawView, index) => {
    const view = dataRecord(rawView, `Molstar trace view ${index}`, ['key', 'label', 'note', 'structure']);
    const key = TRACE_VIEW_KEYS[index];
    if (view.key !== key || typeof view.label !== 'string' || view.label.length > 120
      || typeof view.note !== 'string' || view.note.length > 240) {
      throw new TypeError('Molstar trace views must have the reviewed fixed keys and labels.');
    }
    const structure = boundedPdb(view.structure, `Molstar ${key} view`);
    return Object.freeze({ key, label: view.label, note: view.note, structure });
  });
  const selected = views.find(view => view.key === value.selectedViewKey);
  if (!selected || selected.structure.format !== defaultStructure?.format
    || selected.structure.data !== defaultStructure?.data || selected.structure.label !== defaultStructure?.label
    || selected.structure.units !== defaultStructure?.units) {
    throw new TypeError('The current result structure must match its selected cached view exactly.');
  }
  if (value.selectedViewKey === 'aligned-overlay'
    && (views[0].structure.data !== defaultStructure?.data || views[0].structure.label !== defaultStructure?.label)) {
    throw new TypeError('The default aligned overlay must match the original result structure exactly.');
  }
  if (!Array.isArray(value.referencePointIndices) || !Array.isArray(value.movingPointIndices)
    || !Array.isArray(value.alignmentPairs) || value.alignmentPairs.length < 1 || value.alignmentPairs.length > 64) {
    throw new TypeError('Molstar source point indices and aligned pairs are invalid.');
  }
  const referencePointIndices = denseDataArray(value.referencePointIndices, 'Reference source-point indices', 3, 64);
  const movingPointIndices = denseDataArray(value.movingPointIndices, 'Moving source-point indices', 3, 64);
  if (referencePointIndices.length < 3 || referencePointIndices.length > 64
    || movingPointIndices.length < 3 || movingPointIndices.length > 64
    || !referencePointIndices.every((index, at) => index === at)
    || !movingPointIndices.every((index, at) => index === at)) throw new RangeError('Molstar source indices must cover bounded ordered input traces.');
  const seenA = new Set(), seenB = new Set();
  const alignmentPairs = denseDataArray(value.alignmentPairs, 'Molstar alignment pairs', 1, 64).map(rawPair => {
    const pair = denseDataArray(rawPair, 'Molstar alignment pair', 2, 2);
    if (!pair.every(Number.isSafeInteger)
      || pair[0] < 0 || pair[0] >= referencePointIndices.length || pair[1] < 0 || pair[1] >= movingPointIndices.length
      || seenA.has(pair[0]) || seenB.has(pair[1])) throw new RangeError('Molstar alignment pairs must retain unique in-range source indices.');
    seenA.add(pair[0]); seenB.add(pair[1]);
    return Object.freeze([pair[0], pair[1]]);
  });
  if (!Number.isSafeInteger(expectedPairCount) || alignmentPairs.length !== expectedPairCount) throw new RangeError('Molstar cached alignment pairs must match the validated aligned-length metric.');
  const rawTransform = denseDataArray(value.transformBToA, 'Molstar moving-to-reference transform', 16, 16);
  if (!rawTransform.every(Number.isFinite)) throw new TypeError('Molstar moving-to-reference transform must contain 16 finite values.');
  const transformBToA = Object.freeze(rawTransform);
  const referenceCoordinatesAngstrom = coordinateTriples(value.referenceCoordinatesAngstrom, 'Reference coordinates', 200);
  const movingCoordinatesAngstrom = coordinateTriples(value.movingCoordinatesAngstrom, 'Original moving coordinates', 200);
  const transformedMovingCoordinatesAngstrom = coordinateTriples(value.transformedMovingCoordinatesAngstrom, 'Transformed moving coordinates', 999.999);
  if (referenceCoordinatesAngstrom.length !== referencePointIndices.length
    || movingCoordinatesAngstrom.length !== movingPointIndices.length
    || transformedMovingCoordinatesAngstrom.length !== movingPointIndices.length) throw new RangeError('Molstar cached coordinates do not match their source-index counts.');
  const referenceIndices = referencePointIndices;
  const movingIndices = movingPointIndices;
  const pairedReference = alignmentPairs.map(([a]) => a), pairedMoving = alignmentPairs.map(([, b]) => b);
  validatePdbCoordinates(views[0].structure, [['A', referenceIndices, referenceCoordinatesAngstrom], ['B', movingIndices, transformedMovingCoordinatesAngstrom]], 'Aligned overlay');
  validatePdbCoordinates(views[1].structure, [['A', referenceIndices, referenceCoordinatesAngstrom]], 'Reference-only view');
  validatePdbCoordinates(views[2].structure, [['B', movingIndices, movingCoordinatesAngstrom]], 'Original-moving view');
  validatePdbCoordinates(views[3].structure, [['A', pairedReference, referenceCoordinatesAngstrom], ['B', pairedMoving, transformedMovingCoordinatesAngstrom]], 'Aligned-pairs view');
  const normalized = Object.freeze({ schema: value.schema, selectedViewKey: value.selectedViewKey,
    views: Object.freeze(views), referencePointIndices: Object.freeze(referencePointIndices),
    movingPointIndices: Object.freeze(movingPointIndices), alignmentPairs: Object.freeze(alignmentPairs), transformBToA,
    referenceCoordinatesAngstrom, movingCoordinatesAngstrom, transformedMovingCoordinatesAngstrom });
  if (new TextEncoder().encode(JSON.stringify(normalized)).byteLength > MAX_VIEW_JSON_BYTES) throw new RangeError('Molstar trace views exceed the 1 MB JSON bound.');
  return normalized;
}

export function selectMolstarTraceView(result, key) {
  if (!result || !result.molstarTraceViews) throw new RangeError('No Molstar cached trace views are active.');
  if (!TRACE_VIEW_KEYS.includes(key)) throw new RangeError('Unknown Molstar cached trace view.');
  const view = result.molstarTraceViews.views.find(item => item.key === key);
  if (!view) throw new RangeError('Molstar cached trace view is missing.');
  const summaryByKey = {
    'aligned-overlay': DEFAULT_MOLSTAR_SUMMARY,
    reference: 'Displayed the submitted reference C-alpha trace only. Generic trace points are shown in the caller input Å convention; no sequence or full-atom structure is implied.',
    'original-moving': 'Displayed the submitted original moving C-alpha trace before the returned rigid transform. Generic trace points are shown in the caller input Å convention; no sequence or full-atom structure is implied.',
    'aligned-pairs': 'Displayed only the exact TM-align C-alpha pairs; original caller point indices are retained in the view. Generic trace points are shown in the caller input Å convention; no sequence or full-atom structure is implied.',
  };
  return Object.freeze({ ...result, summary: summaryByKey[key], structure: view.structure,
    molstarTraceViews: Object.freeze({ ...result.molstarTraceViews, selectedViewKey: key }) });
}

export const molstarTraceViewKeys = TRACE_VIEW_KEYS;
