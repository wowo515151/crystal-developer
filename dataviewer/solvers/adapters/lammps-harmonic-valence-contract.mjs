const TOP_KEYS = ['name', 'coordinatesReduced', 'siteLabels', 'bonds', 'angles'];
const BOND_KEYS = ['i', 'j', 'forceConstant', 'equilibriumDistance'];
const ANGLE_KEYS = ['i', 'center', 'j', 'forceConstant', 'equilibriumDegrees'];
const MAX_JSON_CHARS = 16_384;

function recordData(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} must be an ordinary object.`);
  }
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || ownKeys.some(key => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError(`${label} must contain exactly: ${keys.join(', ')}.`);
  }
  const data = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label}.${key} must be an own enumerable data property.`);
    }
    data[key] = descriptor.value;
  }
  return data;
}

function denseArray(value, label, minimum, maximum) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be an ordinary array.`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor?.value;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum) {
    throw new RangeError(`${label} must contain ${minimum} through ${maximum} entries.`);
  }
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== length + 1 || !ownKeys.includes('length')
    || ownKeys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/u.test(key) || Number(key) >= length))) {
    throw new TypeError(`${label} must be dense and have no extra properties.`);
  }
  const items = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label}[${index}] must be an own enumerable data property.`);
    }
    items.push(descriptor.value);
  }
  return items;
}

function finiteNumber(value, label, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} must be finite and within [${minimum}, ${maximum}].`);
  }
  return value;
}

function siteIndex(value, count, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= count) {
    throw new RangeError(`${label} must be a zero-based site index in [0, ${count - 1}].`);
  }
  return value;
}

function freezeInput(copy) {
  for (const row of copy.coordinatesReduced) Object.freeze(row);
  for (const item of copy.bonds) Object.freeze(item);
  for (const item of copy.angles) Object.freeze(item);
  Object.freeze(copy.coordinatesReduced);
  Object.freeze(copy.siteLabels);
  Object.freeze(copy.bonds);
  Object.freeze(copy.angles);
  return Object.freeze(copy);
}

export function validateHarmonicValenceInput(raw) {
  const top = recordData(raw, TOP_KEYS, 'Input');
  if (typeof top.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u.test(top.name)) {
    throw new TypeError('name must match the bounded ASCII identifier format.');
  }
  const coordinateRows = denseArray(top.coordinatesReduced, 'coordinatesReduced', 2, 8);
  const labelsRaw = denseArray(top.siteLabels, 'siteLabels', 2, 8);
  if (labelsRaw.length !== coordinateRows.length) throw new RangeError('siteLabels count must match coordinatesReduced.');
  const bondRows = denseArray(top.bonds, 'bonds', 0, 12);
  const angleRows = denseArray(top.angles, 'angles', 0, 12);
  if (bondRows.length + angleRows.length < 1 || bondRows.length + angleRows.length > 16) {
    throw new RangeError('Input must contain 1 through 16 total explicit interactions.');
  }

  const coordinatesReduced = coordinateRows.map((row, site) => denseArray(row, `coordinatesReduced[${site}]`, 3, 3)
    .map((value, axis) => finiteNumber(value, `coordinatesReduced[${site}][${axis}]`, -20, 20)));
  const siteLabels = labelsRaw.map((label, index) => {
    if (typeof label !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/u.test(label)) {
      throw new TypeError(`siteLabels[${index}] must match the bounded ASCII identifier format.`);
    }
    return label;
  });
  if (new Set(siteLabels).size !== siteLabels.length) throw new TypeError('siteLabels must be unique.');

  const bonds = [];
  const bondKeys = new Set();
  for (let index = 0; index < bondRows.length; index += 1) {
    const item = recordData(bondRows[index], BOND_KEYS, `bonds[${index}]`);
    const i = siteIndex(item.i, coordinatesReduced.length, `bonds[${index}].i`);
    const j = siteIndex(item.j, coordinatesReduced.length, `bonds[${index}].j`);
    if (i === j) throw new RangeError(`bonds[${index}] must use two distinct sites.`);
    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    if (bondKeys.has(key)) throw new TypeError('Duplicate or reversed-equivalent bond records are not allowed.');
    bondKeys.add(key);
    const forceConstant = finiteNumber(item.forceConstant, `bonds[${index}].forceConstant`, 0, 100);
    const equilibriumDistance = finiteNumber(item.equilibriumDistance, `bonds[${index}].equilibriumDistance`, 0.1, 20);
    const distance = Math.hypot(...coordinatesReduced[i].map((value, axis) => value - coordinatesReduced[j][axis]));
    if (!Number.isFinite(distance) || distance < 0.001) throw new RangeError(`bonds[${index}] geometric distance must be at least 0.001.`);
    bonds.push({ i, j, forceConstant, equilibriumDistance });
  }

  const angles = [];
  const angleKeys = new Set();
  for (let index = 0; index < angleRows.length; index += 1) {
    const item = recordData(angleRows[index], ANGLE_KEYS, `angles[${index}]`);
    const i = siteIndex(item.i, coordinatesReduced.length, `angles[${index}].i`);
    const center = siteIndex(item.center, coordinatesReduced.length, `angles[${index}].center`);
    const j = siteIndex(item.j, coordinatesReduced.length, `angles[${index}].j`);
    if (i === center || j === center || i === j) throw new RangeError(`angles[${index}] must use three distinct sites.`);
    const endpoints = i < j ? `${i}:${j}` : `${j}:${i}`;
    const key = `${center}:${endpoints}`;
    if (angleKeys.has(key)) throw new TypeError('Duplicate or end-reversed-equivalent angle records are not allowed.');
    angleKeys.add(key);
    const forceConstant = finiteNumber(item.forceConstant, `angles[${index}].forceConstant`, 0, 100);
    const equilibriumDegrees = finiteNumber(item.equilibriumDegrees, `angles[${index}].equilibriumDegrees`, 0, 180);
    const left = coordinatesReduced[i].map((value, axis) => value - coordinatesReduced[center][axis]);
    const right = coordinatesReduced[j].map((value, axis) => value - coordinatesReduced[center][axis]);
    const leftLength = Math.hypot(...left), rightLength = Math.hypot(...right);
    if (leftLength < 0.001 || rightLength < 0.001) throw new RangeError(`angles[${index}] arms must each be at least 0.001.`);
    const cross = [left[1] * right[2] - left[2] * right[1], left[2] * right[0] - left[0] * right[2], left[0] * right[1] - left[1] * right[0]];
    const dot = left.reduce((sum, value, axis) => sum + value * right[axis], 0);
    const measuredDegrees = Math.atan2(Math.hypot(...cross), dot) * 180 / Math.PI;
    if (!Number.isFinite(measuredDegrees) || measuredDegrees <= 1 || measuredDegrees >= 179) {
      throw new RangeError(`angles[${index}] measured angle must be strictly between 1 and 179 degrees.`);
    }
    angles.push({ i, center, j, forceConstant, equilibriumDegrees });
  }

  const copy = { name: top.name, coordinatesReduced, siteLabels, bonds, angles };
  const serialized = JSON.stringify(copy);
  if (serialized.length > MAX_JSON_CHARS) throw new RangeError(`Serialized input must be no longer than ${MAX_JSON_CHARS} characters.`);
  return freezeInput(copy);
}

export function validateHarmonicValenceFloat32Snapshot(rawInput, rawSnapshot) {
  const input = validateHarmonicValenceInput(rawInput);
  if (!rawSnapshot || typeof rawSnapshot !== 'object' || Array.isArray(rawSnapshot)) {
    throw new TypeError('LAMMPS particle snapshot must be an object.');
  }
  const countDescriptor = Object.getOwnPropertyDescriptor(rawSnapshot, 'count');
  const positionsDescriptor = Object.getOwnPropertyDescriptor(rawSnapshot, 'positions');
  if (!countDescriptor || !Object.hasOwn(countDescriptor, 'value')
    || !positionsDescriptor || !Object.hasOwn(positionsDescriptor, 'value')) {
    throw new TypeError('LAMMPS particle snapshot must expose own data properties count and positions.');
  }
  if (countDescriptor.value !== input.coordinatesReduced.length) {
    throw new RangeError('LAMMPS Float32 transport site count differs from the supplied coordinates.');
  }
  const positions = positionsDescriptor.value;
  if (!(positions instanceof Float32Array) || positions.BYTES_PER_ELEMENT !== 4) {
    throw new TypeError('LAMMPS coordinate transport must be a Float32Array.');
  }
  const expectedLength = input.coordinatesReduced.length * 3;
  if (positions.length !== expectedLength) {
    throw new RangeError('LAMMPS Float32 coordinate transport has the wrong shape.');
  }
  for (let site = 0; site < input.coordinatesReduced.length; site += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      const index = site * 3 + axis;
      const actual = positions[index];
      const expected = Math.fround(input.coordinatesReduced[site][axis]);
      if (!Number.isFinite(actual) || actual !== expected) {
        throw new RangeError(`LAMMPS Float32 coordinate transport differs from supplied site ${site}, axis ${axis}.`);
      }
    }
  }
  return true;
}

export function captureHarmonicEngineErrorTail(line) {
  if (typeof line !== 'string') return '';
  const bounded = line.slice(0, 1024);
  const normalized = bounded
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/gu, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!/^(?:LAMMPS\s+)?ERROR(?:\s|:)/iu.test(normalized)) return '';
  return normalized.slice(-120);
}

const numberLiteral = value => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Only finite validated numbers may enter the fixed LAMMPS template.');
  return String(value);
};

export function composeHarmonicValenceScript(raw) {
  const input = validateHarmonicValenceInput(raw);
  const bondTypeCount = Math.max(1, input.bonds.length);
  const angleTypeCount = Math.max(1, input.angles.length);
  const lines = [
    'units lj', 'atom_style angle', 'boundary f f f',
    'region box block -64 64 -64 64 -64 64 units box',
    `create_box 1 box bond/types ${bondTypeCount} angle/types ${angleTypeCount} extra/bond/per/atom 12 extra/angle/per/atom 12 extra/special/per/atom 24`,
    'mass 1 1.0', 'neighbor 2.0 nsq', 'comm_modify cutoff 128.0', 'pair_style none',
    'bond_style harmonic', 'angle_style harmonic',
  ];
  if (input.bonds.length) {
    input.bonds.forEach((bond, index) => lines.push(`bond_coeff ${index + 1} ${numberLiteral(bond.forceConstant)} ${numberLiteral(bond.equilibriumDistance)}`));
  } else lines.push('bond_coeff 1 0.0 1.0');
  if (input.angles.length) {
    input.angles.forEach((angle, index) => lines.push(`angle_coeff ${index + 1} ${numberLiteral(angle.forceConstant)} ${numberLiteral(angle.equilibriumDegrees)}`));
  } else lines.push('angle_coeff 1 0.0 90.0');
  input.coordinatesReduced.forEach(point => lines.push(`create_atoms 1 single ${point.map(numberLiteral).join(' ')} units box`));
  input.bonds.forEach((bond, index) => lines.push(`create_bonds single/bond ${index + 1} ${bond.i + 1} ${bond.j + 1}`));
  input.angles.forEach((angle, index) => {
    const special = index === input.angles.length - 1 ? 'yes' : 'no';
    lines.push(`create_bonds single/angle ${index + 1} ${angle.i + 1} ${angle.center + 1} ${angle.j + 1} special ${special}`);
  });
  lines.push(
    'compute cvalence all pe bond angle', 'compute cbond all pe bond', 'compute cangle all pe angle',
    'thermo 1', 'thermo_style custom step pe c_cvalence c_cbond c_cangle', 'thermo_modify norm no', 'run 1'
  );
  return lines.join('\n');
}

function readEnergyData(value) {
  const item = recordData(value, ['total', 'bond', 'angle'], 'Native energy scalars');
  for (const key of ['total', 'bond', 'angle']) {
    if (typeof item[key] !== 'number' || !Number.isFinite(item[key]) || item[key] < 0) {
      throw new RangeError(`Native ${key} energy must be a finite nonnegative number.`);
    }
  }
  const componentSum = item.bond + item.angle;
  if (!Number.isFinite(componentSum)) throw new RangeError('Bond plus angle energy must remain finite.');
  const decompositionAllowance = 64 * Number.EPSILON * Math.max(1, componentSum);
  if (Math.abs(item.total - componentSum) > decompositionAllowance) {
    throw new RangeError('Total energy must agree with the bond plus angle components within the frozen floating-point decomposition guard.');
  }
  return item;
}

export function buildHarmonicValenceResult(rawInput, rawEnergies) {
  const input = validateHarmonicValenceInput(rawInput);
  const energies = readEnergyData(rawEnergies);
  const center = [0, 1, 2].map(axis => input.coordinatesReduced.reduce((sum, point) => sum + point[axis], 0) / input.coordinatesReduced.length);
  const displayCoordinates = input.coordinatesReduced.map(point => point.map((value, axis) => value - center[axis]));
  return {
    summary: 'Static harmonic valence energies for caller-supplied generic points. Inputs and energy coefficients use reduced units; displayed geometry is the supplied point set centered for viewing. No species, chemistry, or physical parameterization is inferred.',
    metrics: [
      { label: 'Total harmonic valence energy', value: energies.total, units: 'reduced LJ energy units' },
      { label: 'Harmonic bond energy', value: energies.bond, units: 'reduced LJ energy units' },
      { label: 'Harmonic angle energy', value: energies.angle, units: 'reduced LJ energy units' },
    ],
    network: {
      label: 'Caller-supplied reduced points · schematic display only (1 display Å per reduced length)',
      nodeCoordinatesAngstrom: displayCoordinates, nodeLabels: [...input.siteLabels], edges: [], nodeValues: null,
      edgeMeaning: 'No edges displayed; explicit topology is supplied separately by the caller.',
      coordinatesMeaning: 'Centered caller-supplied coordinates; display scale is schematic only, not native runtime positions.',
    },
    provenance: {
      engine: 'Pinned LAMMPS serial WebAssembly runtime',
      energyUnits: 'Raw reduced LAMMPS LJ energy units; no physical mapping is supplied.',
      model: 'Caller-supplied explicit harmonic bonds and angles; no atom typing or inferred topology.',
      scope: 'One-step static energy decomposition without a time-integration fix; no forces, minimization, or dynamics.',
    },
  };
}
