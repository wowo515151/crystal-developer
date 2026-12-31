const BOHR_ANGSTROM = 0.529177210903;
const MAX_ATOMS = 100;
const MAX_AO = 256;
const MAX_MOS = 256;
const MAX_GRID_VOXELS = 300_000;
const MAX_DENSITY_OPS = 120_000_000;
const ELEMENT_SYMBOLS = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar',
  'K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr',
  'Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm',
  'Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb',
  'Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr',
  'Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];

const D_COMPONENTS = Object.freeze(['dxy', 'dyz', 'dz2', 'dxz', 'dx2-y2']);
const D_LABEL_SUFFIXES = Object.freeze(['xy', 'yz', 'z^2', 'xz', 'x2-y2']);
const D_POLYNOMIALS = Object.freeze({
  dxy: [[1, 1, 0, 1]],
  dyz: [[0, 1, 1, 1]],
  dz2: [[0, 0, 2, 2], [2, 0, 0, -1], [0, 2, 0, -1]],
  dxz: [[1, 0, 1, 1]],
  'dx2-y2': [[2, 0, 0, 1], [0, 2, 0, -1]],
});

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Stored QH9 ${label} is not finite.`);
  return number;
}

function gaussianMoment(power, p) {
  if (power % 2) return 0;
  let value = Math.sqrt(Math.PI / p);
  for (let n = 2; n <= power; n += 2) value *= (n - 1) / (2 * p);
  return value;
}

function primitiveNormD(exponent, component) {
  const terms = D_POLYNOMIALS[component];
  if (!terms) throw new Error('Stored QH9 d component is unsupported.');
  let overlap = 0;
  for (const [ax, ay, az, ca] of terms) {
    for (const [bx, by, bz, cb] of terms) {
      overlap += ca * cb * gaussianMoment(ax + bx, 2 * exponent)
        * gaussianMoment(ay + by, 2 * exponent) * gaussianMoment(az + bz, 2 * exponent);
    }
  }
  if (!(overlap > 0) || !Number.isFinite(overlap)) throw new Error('Stored QH9 d primitive normalization is invalid.');
  return 1 / Math.sqrt(overlap);
}

function aoPolynomial(component) {
  if (component === 's') return [[0, 0, 0, 1]];
  if (component === 'px') return [[1, 0, 0, 1]];
  if (component === 'py') return [[0, 1, 0, 1]];
  if (component === 'pz') return [[0, 0, 1, 1]];
  return D_POLYNOMIALS[component];
}

function sameCenterPolynomialOverlap(polyA, polyB, exponentSum) {
  let overlap = 0;
  for (const [ax, ay, az, ca] of polyA) for (const [bx, by, bz, cb] of polyB) {
    overlap += ca * cb * gaussianMoment(ax + bx, exponentSum)
      * gaussianMoment(ay + by, exponentSum) * gaussianMoment(az + bz, exponentSum);
  }
  return overlap;
}

function contractionNormalization(primitives, angular, component) {
  const polynomial = aoPolynomial(component);
  let norm2 = 0;
  for (const a of primitives) for (const b of primitives) {
    const normA = angular === 'D' ? primitiveNormD(a.exponent, component)
      : angular === 'P' ? Math.sqrt((2 * a.exponent / Math.PI) ** 1.5 * 4 * a.exponent)
        : Math.sqrt((2 * a.exponent / Math.PI) ** 1.5);
    const normB = angular === 'D' ? primitiveNormD(b.exponent, component)
      : angular === 'P' ? Math.sqrt((2 * b.exponent / Math.PI) ** 1.5 * 4 * b.exponent)
        : Math.sqrt((2 * b.exponent / Math.PI) ** 1.5);
    norm2 += a.coefficient * b.coefficient * normA * normB
      * sameCenterPolynomialOverlap(polynomial, polynomial, a.exponent + b.exponent);
  }
  if (!(norm2 > 0) || !Number.isFinite(norm2)) throw new Error('Stored QH9 contracted AO normalization is invalid.');
  return 1 / Math.sqrt(norm2);
}

function validatePayload(payload) {
  if (!payload || payload.schema !== 'crystal-developer.stored-qh9-spatial-molecular.v1') throw new Error('Stored QH9 molecular payload has an unsupported schema.');
  if (!payload.source || !/^[a-f0-9]{64}$/i.test(String(payload.source.shardSHA256 || ''))
    || !/^qm9_[0-9]{6}$/.test(String(payload.source.moleculeId || ''))
    || payload.source.license !== 'CC BY 4.0') throw new Error('Stored QH9 source identity or license is invalid.');
  if (payload.coordinateUnits !== 'angstrom' || !Array.isArray(payload.atoms) || !payload.atoms.length || payload.atoms.length > MAX_ATOMS) throw new Error('Stored QH9 geometry is missing or outside limits.');
  for (const [index, atom] of payload.atoms.entries()) {
    if (!Number.isSafeInteger(atom?.atomicNumber) || atom.atomicNumber < 1 || atom.atomicNumber > 118
      || !Array.isArray(atom.positionAngstrom) || atom.positionAngstrom.length !== 3
      || atom.positionAngstrom.some(value => !Number.isFinite(value))) throw new Error(`Stored QH9 atom ${index + 1} is invalid.`);
  }
  const aoCount = Number(payload.basisFunctions);
  if (!Number.isSafeInteger(aoCount) || aoCount < 1 || aoCount > MAX_AO
    || payload.aoConvention !== 'qh9' || !Array.isArray(payload.aoLabels) || payload.aoLabels.length !== aoCount
    || !payload.aoLabels.every(label => typeof label === 'string' && label.length <= 64)
    || !Array.isArray(payload.aoSourceIndices) || payload.aoSourceIndices.length !== aoCount
    || !Array.isArray(payload.aoPhaseSigns) || payload.aoPhaseSigns.length !== aoCount) throw new Error('Stored QH9 AO count, convention, or labels are invalid.');
  if (payload.aoSourceIndices.some(value => !Number.isSafeInteger(value) || value < 0 || value >= aoCount)
    || new Set(payload.aoSourceIndices).size !== aoCount
    || payload.aoPhaseSigns.some(value => value !== 1 && value !== -1)) throw new Error('Stored QH9 source AO map or phase signs are invalid.');
  if (!Array.isArray(payload.shells) || !payload.shells.length || payload.shells.length > MAX_AO) throw new Error('Stored QH9 basis shell list is invalid.');
  const aoSlots = new Set();
  const shellLabels = new Set();
  for (const [shellIndex, shell] of payload.shells.entries()) {
    const expected = shell?.angular === 'S' ? 1 : shell?.angular === 'P' ? 3 : shell?.angular === 'D' ? 5 : 0;
    if (!Number.isSafeInteger(shell?.atomIndex) || shell.atomIndex < 0 || shell.atomIndex >= payload.atoms.length
      || !expected || !Array.isArray(shell.primitives) || !shell.primitives.length || shell.primitives.length > 64
      || !Array.isArray(shell.aoIndices) || shell.aoIndices.length !== expected) throw new Error(`Stored QH9 basis shell ${shellIndex + 1} is invalid.`);
    if (shell.angular === 'D' && (!Array.isArray(shell.components) || shell.components.length !== D_COMPONENTS.length
      || shell.components.some((value, i) => value !== D_COMPONENTS[i]))) throw new Error(`Stored QH9 d shell ${shellIndex + 1} has an unsupported real-spherical order.`);
    for (const primitive of shell.primitives) {
      const exponent = finite(primitive?.exponent, 'primitive exponent');
      finite(primitive?.coefficient, 'primitive coefficient');
      if (exponent <= 0) throw new Error('Stored QH9 primitive exponent must be positive.');
    }
    for (const index of shell.aoIndices) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= aoCount || aoSlots.has(index)) throw new Error('Stored QH9 AO mapping is duplicated or outside its basis.');
      aoSlots.add(index);
    }
    const element = ELEMENT_SYMBOLS[payload.atoms[shell.atomIndex].atomicNumber];
    if (!element) throw new Error(`Stored QH9 shell ${shellIndex + 1} has an unsupported source element.`);
    const suffixes = shell.angular === 'S' ? ['s'] : shell.angular === 'P' ? ['px', 'py', 'pz'] : D_COMPONENTS;
    for (let componentIndex = 0; componentIndex < shell.aoIndices.length; componentIndex++) {
      const aoIndex = shell.aoIndices[componentIndex];
      const label = payload.aoLabels[aoIndex];
      const match = label.match(/^(\d+):([A-Z][a-z]?):(\d+)([spd])(.*)$/);
      const expectedL = shell.angular.toLowerCase();
      if (!match || Number(match[1]) !== shell.atomIndex || match[2] !== element || match[4] !== expectedL) throw new Error(`Stored QH9 AO ${aoIndex} label does not match its source atom/shell ownership.`);
      const shellLabel = `${match[1]}:${match[2]}:${match[3]}:${match[4]}`;
      if (componentIndex === 0 && shellLabels.has(shellLabel)) throw new Error(`Stored QH9 source shell ${shellLabel} is duplicated.`);
      shellLabels.add(shellLabel);
      const component = match[5];
      const expectedComponent = shell.angular === 'S' ? '' : shell.angular === 'D' ? D_LABEL_SUFFIXES[componentIndex] : suffixes[componentIndex].slice(1);
      if (component !== expectedComponent) throw new Error(`Stored QH9 AO ${aoIndex} label does not match its ordered ${shell.angular} component.`);
    }
  }
  if (aoSlots.size !== aoCount || [...aoSlots].some(index => index < 0 || index >= aoCount)) throw new Error('Stored QH9 AO mapping is incomplete.');
  if (!Array.isArray(payload.molecularOrbitals) || !payload.molecularOrbitals.length || payload.molecularOrbitals.length > MAX_MOS) throw new Error('Stored QH9 MO list is missing or outside limits.');
  const sourceMoIndices = new Set();
  for (const orbital of payload.molecularOrbitals) {
    if (!Number.isSafeInteger(orbital?.sourceIndex) || orbital.sourceIndex < 1
      || !Number.isFinite(orbital.sourceOccupation) || !Array.isArray(orbital.coefficients) || orbital.coefficients.length !== aoCount) throw new Error('Stored QH9 MO index, source occupation, or coefficient count is invalid.');
    if (sourceMoIndices.has(orbital.sourceIndex)) throw new Error('Stored QH9 source MO indices are duplicated.');
    sourceMoIndices.add(orbital.sourceIndex);
    finite(orbital.energyHartree, 'source orbital energy');
    for (const coefficient of orbital.coefficients) finite(coefficient, 'MO coefficient');
  }
  if (!Array.isArray(payload.densityMatrixCCSD) || payload.densityMatrixCCSD.length !== aoCount) throw new Error('Stored QH9 CCSD density matrix is missing or has invalid dimensions.');
  let asymmetry = 0;
  for (let i = 0; i < aoCount; i++) {
    const row = payload.densityMatrixCCSD[i];
    if (!Array.isArray(row) || row.length !== aoCount) throw new Error('Stored QH9 CCSD density matrix is not square.');
    for (let j = 0; j < aoCount; j++) {
      const value = finite(row[j], 'CCSD density element');
      asymmetry = Math.max(asymmetry, Math.abs(value - finite(payload.densityMatrixCCSD[j]?.[i], 'CCSD density transpose')));
    }
  }
  if (asymmetry > 1e-8) throw new Error('Stored QH9 CCSD density matrix is not symmetric within the source precision bound.');
  return payload;
}

function gridSpec(atoms, { spacingBohr, marginBohr, maxDimension, maxVoxels }) {
  if (!Number.isFinite(spacingBohr) || spacingBohr <= 0 || !Number.isFinite(marginBohr) || marginBohr <= 0
    || !Number.isSafeInteger(maxDimension) || maxDimension < 2 || maxDimension > 96
    || !Number.isSafeInteger(maxVoxels) || maxVoxels < 8 || maxVoxels > MAX_GRID_VOXELS) throw new Error('Stored QH9 evaluation grid request is invalid.');
  const centers = atoms.map(atom => atom.positionAngstrom.map(value => value / BOHR_ANGSTROM));
  const minimum = [0, 1, 2].map(axis => Math.min(...centers.map(point => point[axis])) - marginBohr);
  const maximum = [0, 1, 2].map(axis => Math.max(...centers.map(point => point[axis])) + marginBohr);
  let spacing = Math.max(spacingBohr, ...[0, 1, 2].map(axis => (maximum[axis] - minimum[axis]) / (maxDimension - 1)));
  let dimensions = [0, 1, 2].map(axis => Math.max(2, Math.ceil((maximum[axis] - minimum[axis]) / spacing) + 1));
  while (dimensions[0] * dimensions[1] * dimensions[2] > maxVoxels) {
    spacing *= 1.01;
    dimensions = [0, 1, 2].map(axis => Math.max(2, Math.ceil((maximum[axis] - minimum[axis]) / spacing) + 1));
  }
  return { centers, originBohr: minimum, spacingBohr: spacing, dimensions,
    axesBohr: [[spacing, 0, 0], [0, spacing, 0], [0, 0, spacing]],
    voxelCount: dimensions[0] * dimensions[1] * dimensions[2] };
}

function prepareShells(payload) {
  return payload.shells.map(shell => {
    const primitives = shell.primitives.map(primitive => {
    const exponent = Number(primitive.exponent);
    return { exponent, coefficient: Number(primitive.coefficient),
      normS: Math.sqrt((2 * exponent / Math.PI) ** 1.5),
      normP: Math.sqrt((2 * exponent / Math.PI) ** 1.5 * 4 * exponent),
      normD: shell.angular === 'D' ? shell.components.map(component => primitiveNormD(exponent, component)) : null };
    });
    return { ...shell, primitives,
      contractionNorm: shell.angular === 'D' ? shell.components.map(component => contractionNormalization(primitives, 'D', component))
        : contractionNormalization(primitives, shell.angular, shell.angular === 'S' ? 's' : 'px') };
  });
}

function fillAOs(ao, preparedShells, centers, x, y, z) {
  ao.fill(0);
  for (const shell of preparedShells) {
    const center = centers[shell.atomIndex];
    const dx = x - center[0], dy = y - center[1], dz = z - center[2];
    const r2 = dx * dx + dy * dy + dz * dz;
    let s = 0, p = 0, d = shell.angular === 'D' ? [0, 0, 0, 0, 0] : null;
    for (const primitive of shell.primitives) {
      const common = primitive.coefficient * Math.exp(-primitive.exponent * r2);
      if (shell.angular === 'S') s += common * primitive.normS;
      if (shell.angular === 'P') p += common * primitive.normP;
      if (shell.angular === 'D') for (let i = 0; i < 5; i++) d[i] += common * primitive.normD[i] * shell.contractionNorm[i];
    }
    if (shell.angular === 'S') ao[shell.aoIndices[0]] = s * shell.contractionNorm;
    else if (shell.angular === 'P') {
      ao[shell.aoIndices[0]] = p * shell.contractionNorm; ao[shell.aoIndices[0]] *= dx;
      ao[shell.aoIndices[1]] = p * shell.contractionNorm * dy;
      ao[shell.aoIndices[2]] = p * shell.contractionNorm * dz;
    } else {
      ao[shell.aoIndices[0]] = d[0] * dx * dy;
      ao[shell.aoIndices[1]] = d[1] * dy * dz;
      ao[shell.aoIndices[2]] = d[2] * (2 * dz * dz - dx * dx - dy * dy);
      ao[shell.aoIndices[3]] = d[3] * dx * dz;
      ao[shell.aoIndices[4]] = d[4] * (dx * dx - dy * dy);
    }
  }
}

function abortError() { return new DOMException('Stored QH9 field evaluation was cancelled.', 'AbortError'); }

const projectionCounts = ['dispatches', 'submissions', 'readbacks'];
const receiptKeys = ['backend', 'deviceIdentitySHA256', 'adapterClass', 'hardwareGainEligible',
  ...projectionCounts, 'maxReferenceError', 'elapsedMs'];
const gpuKeys = [...receiptKeys, 'fallbackAdapterStatus', 'cleanup', 'inputSHA256', 'limits'];
const cpuKeys = [...receiptKeys, 'fallbackReason'];
const limitKeys = ['maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeWorkgroupSizeX',
  'maxComputeInvocationsPerWorkgroup', 'maxComputeWorkgroupsPerDimension'];

function requireProjection(condition) {
  if (!condition) throw new Error('Stored QH9 projection has incomplete or inconsistent batch evidence.');
}

function receiptCopy(record, fields) {
  requireProjection(record && typeof record === 'object' && !Array.isArray(record)
    && [Object.prototype, null].includes(Object.getPrototypeOf(record))
    && Reflect.ownKeys(record).length === fields.length);
  const copy = {};
  for (const key of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    requireProjection(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'));
    copy[key] = descriptor.value;
  }
  return copy;
}

function projectionSnapshot(receipt) {
  requireProjection(receipt && typeof receipt === 'object');
  const gpu = Object.getOwnPropertyDescriptor(receipt, 'backend')?.value === 'webgpu';
  const item = receiptCopy(receipt, gpu ? gpuKeys : cpuKeys);
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  requireProjection(item.hardwareGainEligible === false && Number.isFinite(item.elapsedMs)
    && item.elapsedMs >= 0 && Number.isFinite(item.maxReferenceError) && item.maxReferenceError >= 0);
  if (gpu) {
    requireProjection(item.cleanup === 'completed' && hash(item.inputSHA256) && hash(item.deviceIdentitySHA256)
      && ['physical-candidate-unverified', 'software', 'reported-fallback', 'unclassified'].includes(item.adapterClass)
      && ['reported-not-fallback', 'not-exposed', 'reported-fallback'].includes(item.fallbackAdapterStatus)
      && (item.adapterClass === 'reported-fallback') === (item.fallbackAdapterStatus === 'reported-fallback')
      && projectionCounts.every(key => Number.isSafeInteger(item[key]) && item[key] > 0));
    item.limits = Object.freeze(receiptCopy(item.limits, limitKeys));
    requireProjection(limitKeys.every(key => Number.isSafeInteger(item.limits[key]) && item.limits[key] > 0));
  } else {
    requireProjection(item.backend === 'cpu-fallback' && item.deviceIdentitySHA256 === null
      && item.adapterClass === 'not-used' && item.maxReferenceError === 0
      && projectionCounts.every(key => item[key] === 0)
      && ['browser-worker-unavailable', 'webgpu-api-unavailable', 'gpu-worker-construction-unavailable',
        'gpujs-unavailable', 'gpujs-runtime', 'gpujs-fallback'].includes(item.fallbackReason));
  }
  return item;
}

/** Passive metadata only. A projector may recycle both the receipt and its nested limits. */
export function createStoredQh9ProjectionLedger() {
  const batchInputSHA256 = [];
  let summary = null, usable = true;
  return Object.freeze({
    append(receipt) {
      // Keep the ledger closed after any rejected batch, even if a caller catches the error.
      requireProjection(usable);
      usable = false;
      const item = projectionSnapshot(receipt);
      if (item.backend === 'webgpu') batchInputSHA256.push(item.inputSHA256);
      if (!summary) {
        // Preserve the existing first-batch elapsedMs and inputSHA256. Neither covers the whole grid.
        summary = { ...item, batches:1, projectionBatchElapsedMs:item.elapsedMs };
        usable = true;
        return;
      }
      requireProjection(item.backend === summary.backend && item.deviceIdentitySHA256 === summary.deviceIdentitySHA256
        && item.adapterClass === summary.adapterClass && item.fallbackAdapterStatus === summary.fallbackAdapterStatus
        && item.fallbackReason === summary.fallbackReason
        && (item.backend !== 'webgpu' || limitKeys.every(key => item.limits[key] === summary.limits[key])));
      const elapsed = summary.projectionBatchElapsedMs + item.elapsedMs;
      requireProjection(Number.isFinite(elapsed) &&
        projectionCounts.every(key => Number.isSafeInteger(summary[key] + item[key])));
      for (const key of projectionCounts) summary[key] += item[key];
      summary.batches++;
      summary.projectionBatchElapsedMs = elapsed;
      summary.maxReferenceError = Math.max(summary.maxReferenceError, item.maxReferenceError);
      usable = true;
    },
    finish(gridElapsedMs) {
      requireProjection(usable && summary && Number.isFinite(gridElapsedMs) && gridElapsedMs >= 0);
      usable = false;
      if (summary.backend === 'webgpu') summary.batchInputSHA256 = Object.freeze(batchInputSHA256);
      return Object.freeze({ ...summary, gridElapsedMs });
    }
  });
}

async function evaluate(payload, { signal, gridPolicy, valueUnits, sampleValue, projectBatch, maxOpsPerVoxel = Infinity }) {
  const started = performance.now();
  const aoCount = payload.basisFunctions;
  const operationLimitVoxels = Number.isFinite(maxOpsPerVoxel) ? Math.max(8, Math.floor(MAX_DENSITY_OPS / maxOpsPerVoxel)) : MAX_GRID_VOXELS;
  const boundedPolicy = Number.isFinite(maxOpsPerVoxel)
    ? { ...gridPolicy, maxVoxels: Math.min(gridPolicy.maxVoxels, operationLimitVoxels) } : gridPolicy;
  const spec = gridSpec(payload.atoms, boundedPolicy);
  const values = new Float32Array(spec.voxelCount);
  const preparedShells = prepareShells(payload);
  const ao = new Float64Array(aoCount);
  const [nx, ny, nz] = spec.dimensions;
  let min = Infinity, max = -Infinity;
  const ledger = projectBatch ? createStoredQh9ProjectionLedger() : null;
  let pendingRows = [], pendingIndices = [];
  const saveValue = (index, value) => {
    if (!Number.isFinite(value) || Math.abs(value) > 3.4e38) throw new Error('Stored QH9 evaluation produced a non-finite or out-of-range value.');
    values[index] = value; min = Math.min(min, value); max = Math.max(max, value);
  };
  const flushProjection = async () => {
    if (!pendingRows.length) return;
    if (signal?.aborted) throw abortError();
    const reply = await projectBatch({ rows: pendingRows, indices: pendingIndices, payload, signal });
    if (signal?.aborted) throw abortError();
    if (!reply || !Array.isArray(reply.values) || reply.values.length !== pendingRows.length ||
        reply.values.some(value => !Number.isFinite(value) || Math.abs(value) > 3.4e38)) {
      throw new Error('Projected stored-QH9 batch result is malformed.');
    }
    ledger.append(Object.getOwnPropertyDescriptor(reply, 'receipt')?.value);
    reply.values.forEach((value, offset) => saveValue(pendingIndices[offset], value));
    pendingRows = []; pendingIndices = [];
  };
  for (let ix = 0; ix < nx; ix++) {
    if (signal?.aborted) throw abortError();
    const x = spec.originBohr[0] + ix * spec.spacingBohr;
    for (let iy = 0; iy < ny; iy++) {
      const y = spec.originBohr[1] + iy * spec.spacingBohr;
      for (let iz = 0; iz < nz; iz++) {
        const z = spec.originBohr[2] + iz * spec.spacingBohr;
        fillAOs(ao, preparedShells, spec.centers, x, y, z);
        const index = ix * ny * nz + iy * nz + iz;
        if (projectBatch) {
          pendingRows.push(Array.from(ao)); pendingIndices.push(index);
          if (pendingRows.length >= 2048) await flushProjection();
        } else saveValue(index, sampleValue(ao, payload));
      }
    }
    await flushProjection();
    if ((ix + 1) % 1 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (signal?.aborted) throw abortError();
  const projection = ledger?.finish(performance.now() - started);
  return Object.freeze({ ...spec, values, valueUnits, minimum: min, maximum: max,
    ...(projection ? { projection } : {}),
    sourceGeometry: payload.source.geometryBinding,
    atoms: payload.atoms.map((atom, atomIndex) => Object.freeze({ atomicNumber: atom.atomicNumber,
      positionBohr: Object.freeze(spec.centers[atomIndex]) })) });
}

export async function evaluateStoredQh9Mo(rawPayload, sourceIndex, { signal, ...gridPolicy } = {}) {
  const payload = validatePayload(rawPayload);
  const orbital = payload.molecularOrbitals.find(item => item.sourceIndex === sourceIndex);
  if (!orbital) throw new Error('The requested source QH9 MO index is not present in this record.');
  const grid = await evaluate(payload, { signal, gridPolicy, valueUnits: 'bohr^-3/2', sampleValue: ao => {
    let value = 0; for (let i = 0; i < ao.length; i++) value += orbital.coefficients[i] * ao[i]; return value;
  } });
  return Object.freeze({ ...grid, quantity: 'orbital', sourceIndex, sourceOccupation: orbital.sourceOccupation,
    energyHartree: orbital.energyHartree, basisConvention: payload.aoConvention });
}

/** Run the existing retained RHF orbital grid with an explicitly supplied batch projector. */
export async function evaluateStoredQh9MoProjected(rawPayload, sourceIndex, projector, { signal, ...gridPolicy } = {}) {
  const payload = validatePayload(rawPayload);
  const orbital = payload.molecularOrbitals.find(item => item.sourceIndex === sourceIndex);
  if (!orbital) throw new Error('The requested source QH9 MO index is not present in this record.');
  if (!projector || projector.id !== 'cafes-qh9-gpujs-projector@1' || typeof projector.project !== 'function')
    throw new TypeError('A fixed first-party QH9 projector is required.');
  const grid = await evaluate(payload, { signal, gridPolicy, valueUnits: 'bohr^-3/2',
    projectBatch: batch => projector.project({ rows: batch.rows, coefficients: orbital.coefficients,
      source: { sampleId: payload.source.sampleId, moleculeId: payload.source.moleculeId,
        shardSHA256: payload.source.shardSHA256, geometryFrameSHA256: payload.source.geometryFrameSHA256,
        aoConvention: payload.aoConvention, sourceIndex }, signal }),
    sampleValue: () => { throw new Error('Projected QH9 evaluation attempted CPU scalar sampling.'); } });
  return Object.freeze({ ...grid, quantity: 'orbital', sourceIndex, sourceOccupation: orbital.sourceOccupation,
    energyHartree: orbital.energyHartree, basisConvention: payload.aoConvention });
}

export function evaluateStoredQh9AtPoint(rawPayload, sourceIndex, pointBohr) {
  const payload = validatePayload(rawPayload);
  if (!Array.isArray(pointBohr) || pointBohr.length !== 3 || pointBohr.some(value => !Number.isFinite(value))) throw new Error('Stored QH9 sample point must be three finite Bohr coordinates.');
  const orbital = payload.molecularOrbitals.find(item => item.sourceIndex === sourceIndex);
  if (!orbital) throw new Error('The requested source QH9 MO index is not present in this record.');
  const centers = payload.atoms.map(atom => atom.positionAngstrom.map(value => value / BOHR_ANGSTROM));
  const ao = new Float64Array(payload.basisFunctions);
  fillAOs(ao, prepareShells(payload), centers, ...pointBohr);
  let amplitude = 0, density = 0;
  for (let i = 0; i < ao.length; i++) {
    amplitude += orbital.coefficients[i] * ao[i];
    density += payload.densityMatrixCCSD[i][i] * ao[i] * ao[i];
    for (let j = i + 1; j < ao.length; j++) density += 2 * payload.densityMatrixCCSD[i][j] * ao[i] * ao[j];
  }
  return Object.freeze({ sourceMO: sourceIndex, sourceOccupation: orbital.sourceOccupation,
    energyHartree: orbital.energyHartree, signedAmplitudeBohrMinusThreeHalves: amplitude,
    rhoCCSDSpinSummedUnrelaxedElectronsPerBohr3: density,
    aoVector: Object.freeze(Array.from(ao)) });
}

export async function evaluateStoredQh9CcsdDensity(rawPayload, { signal, ...gridPolicy } = {}) {
  const payload = validatePayload(rawPayload); const density = payload.densityMatrixCCSD;
  const grid = await evaluate(payload, { signal, gridPolicy, valueUnits: 'electron/bohr^3', maxOpsPerVoxel: payload.basisFunctions ** 2,
    sampleValue: ao => {
      let value = 0;
      for (let i = 0; i < ao.length; i++) {
        value += density[i][i] * ao[i] * ao[i];
        for (let j = i + 1; j < ao.length; j++) value += 2 * density[i][j] * ao[i] * ao[j];
      }
      return value;
    } });
  return Object.freeze({ ...grid, quantity: 'electron-density', densityConvention: payload.densityConvention,
    basisConvention: payload.aoConvention });
}

export function storedQh9Cube(payload, evaluated, { label = 'Stored molecular field' } = {}) {
  if (!evaluated || !(evaluated.values instanceof Float32Array) || evaluated.values.length !== evaluated.voxelCount
    || evaluated.dimensions.reduce((a, b) => a * b, 1) !== evaluated.voxelCount || evaluated.voxelCount > MAX_GRID_VOXELS) throw new Error('Stored QH9 output grid is inconsistent.');
  const safeLabel = String(label).replace(/[\r\n\0]/g, ' ').slice(0, 120);
  const comment = evaluated.quantity === 'electron-density'
    ? 'Stored source spin-summed unrelaxed CCSD 1-RDM density; rho=phi^T D phi; no extra spin factor; values in electron/bohr^3; no solver'
    : `Stored source RHF MO ${evaluated.sourceIndex}; occupation ${evaluated.sourceOccupation}; eigenvalue ${evaluated.energyHartree} Hartree; signed amplitude in bohr^-3/2; no solver`;
  const lines = [safeLabel, comment.slice(0, 160),
    `${evaluated.atoms.length} ${evaluated.originBohr.map(value => value.toFixed(10)).join(' ')}`];
  for (let axis = 0; axis < 3; axis++) lines.push(`${evaluated.dimensions[axis]} ${evaluated.axesBohr[axis].map(value => value.toFixed(10)).join(' ')}`);
  for (const atom of evaluated.atoms) lines.push(`${atom.atomicNumber} 0.000000 ${atom.positionBohr.map(value => value.toFixed(10)).join(' ')}`);
  for (let i = 0; i < evaluated.values.length; i += 6) lines.push(Array.from(evaluated.values.subarray(i, i + 6), value => value.toExponential(7)).join(' '));
  return `${lines.join('\n')}\n`;
}

export const STORED_QH9_LIMITS = Object.freeze({ maxAtoms: MAX_ATOMS, maxBasisFunctions: MAX_AO,
  maxMolecularOrbitals: MAX_MOS, maxGridVoxels: MAX_GRID_VOXELS, maxDensityOps: MAX_DENSITY_OPS });
