const BOHR_ANGSTROM = 0.529177210903;
const MAX_ATOMS = 512;
const MAX_AO = 2048;
const MAX_MOS = 2048;
const MAX_GRID_VOXELS = 300_000;

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Stored Gaussian ${label} is not finite.`);
  return number;
}

function primitiveNorm(exponent, angularDegree) {
  const base = (2 * exponent / Math.PI) ** 1.5;
  if (angularDegree === 0) return Math.sqrt(base);
  if (angularDegree === 1) return Math.sqrt(base * 4 * exponent);
  throw new Error('Only stored Gaussian S/P primitives are supported.');
}

function validatePayload(payload) {
  if (!payload || payload.schema !== 'crystal-developer.stored-gaussian-sp-mo.v1') throw new Error('Stored Gaussian coefficient payload has an unsupported schema.');
  if (!payload.source || !/^[a-f0-9]{64}$/i.test(String(payload.source.outputSHA256 || ''))
    || !/^[a-zA-Z0-9._-]{1,80}$/.test(String(payload.source.itemId || ''))) throw new Error('Stored Gaussian source identity or output hash is invalid.');
  if (payload.coordinateUnits !== 'angstrom' || !Array.isArray(payload.atoms) || !payload.atoms.length || payload.atoms.length > MAX_ATOMS) throw new Error('Stored Gaussian geometry is missing or outside limits.');
  for (const [index, atom] of payload.atoms.entries()) {
    if (!Number.isSafeInteger(atom?.atomicNumber) || atom.atomicNumber < 1 || atom.atomicNumber > 118
      || !Array.isArray(atom.positionAngstrom) || atom.positionAngstrom.length !== 3
      || atom.positionAngstrom.some(value => !Number.isFinite(value))) throw new Error(`Stored Gaussian atom ${index + 1} is invalid.`);
  }
  const aoCount = Number(payload.basisFunctions);
  if (!Number.isSafeInteger(aoCount) || aoCount < 1 || aoCount > MAX_AO || !Array.isArray(payload.aoLabels) || payload.aoLabels.length !== aoCount) throw new Error('Stored Gaussian AO count or labels are invalid.');
  if (!Array.isArray(payload.shells) || !payload.shells.length || payload.shells.length > MAX_AO) throw new Error('Stored Gaussian basis shell list is invalid.');
  const aoSlots = new Set();
  for (const [shellIndex, shell] of payload.shells.entries()) {
    if (!Number.isSafeInteger(shell?.atomIndex) || shell.atomIndex < 0 || shell.atomIndex >= payload.atoms.length
      || !['S', 'P'].includes(shell.angular) || !Array.isArray(shell.primitives) || !shell.primitives.length || shell.primitives.length > 64
      || !Array.isArray(shell.aoIndices) || shell.aoIndices.length !== (shell.angular === 'S' ? 1 : 3)) throw new Error(`Stored Gaussian shell ${shellIndex + 1} is invalid or unsupported.`);
    for (const primitive of shell.primitives) {
      const exponent = finite(primitive?.exponent, 'primitive exponent');
      finite(primitive?.coefficient, 'primitive coefficient');
      if (exponent <= 0) throw new Error('Stored Gaussian primitive exponent must be positive.');
    }
    for (const index of shell.aoIndices) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= aoCount || aoSlots.has(index)) throw new Error('Stored Gaussian AO mapping is duplicated or outside its basis.');
      aoSlots.add(index);
    }
  }
  if (aoSlots.size !== aoCount || [...aoSlots].sort((a, b) => a - b).some((index, i) => index !== i)) throw new Error('Stored Gaussian AO mapping is incomplete.');
  if (!Array.isArray(payload.molecularOrbitals) || !payload.molecularOrbitals.length || payload.molecularOrbitals.length > MAX_MOS) throw new Error('Stored Gaussian MO list is missing or outside limits.');
  const indices = new Set();
  for (const orbital of payload.molecularOrbitals) {
    if (!Number.isSafeInteger(orbital?.sourceIndex) || orbital.sourceIndex < 1 || indices.has(orbital.sourceIndex)
      || !['O', 'V'].includes(orbital.occupancyMarker) || !Array.isArray(orbital.coefficients) || orbital.coefficients.length !== aoCount) throw new Error('Stored Gaussian MO index, marker, or coefficient count is invalid.');
    indices.add(orbital.sourceIndex);
    finite(orbital.eigenvalueSourceUnits, 'source eigenvalue');
    for (const coefficient of orbital.coefficients) finite(coefficient, 'MO coefficient');
  }
  return payload;
}

function gridSpec(atoms, { spacingBohr, marginBohr, maxDimension, maxVoxels }) {
  if (!Number.isFinite(spacingBohr) || spacingBohr <= 0 || !Number.isFinite(marginBohr) || marginBohr <= 0
    || !Number.isSafeInteger(maxDimension) || maxDimension < 2 || maxDimension > 96
    || !Number.isSafeInteger(maxVoxels) || maxVoxels < 8 || maxVoxels > MAX_GRID_VOXELS) throw new Error('Stored Gaussian evaluation grid request is invalid.');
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

function abortError() {
  return new DOMException('Stored Gaussian MO evaluation was cancelled.', 'AbortError');
}

/** Evaluate the exact selected stored coefficient column; this performs no SCF/solver step. */
export async function evaluateStoredGaussianMo(rawPayload, sourceIndex, {
  spacingBohr = 0.65, marginBohr = 4.5, maxDimension = 48, maxVoxels = 110_592,
  signal, yieldEverySlices = 1,
} = {}) {
  const payload = validatePayload(rawPayload);
  if (!Number.isSafeInteger(sourceIndex)) throw new Error('Stored Gaussian source MO index must be an integer.');
  const orbital = payload.molecularOrbitals.find(item => item.sourceIndex === sourceIndex);
  if (!orbital) throw new Error('The requested source MO index is not present in this record.');
  if (!Number.isSafeInteger(yieldEverySlices) || yieldEverySlices < 1 || yieldEverySlices > 8) throw new Error('Stored Gaussian evaluation yield interval is invalid.');
  const spec = gridSpec(payload.atoms, { spacingBohr, marginBohr, maxDimension, maxVoxels });
  const values = new Float32Array(spec.voxelCount);
  const preparedShells = payload.shells.map(shell => ({ ...shell, primitives: shell.primitives.map(primitive => {
    const exponent = Number(primitive.exponent);
    const common = { exponent, coefficient: Number(primitive.coefficient), exponentialFactor: null };
    common.normS = primitiveNorm(exponent, 0);
    common.normP = primitiveNorm(exponent, 1);
    return common;
  }) }));
  const ao = new Float64Array(payload.basisFunctions);
  const [nx, ny, nz] = spec.dimensions;
  // Match CUBE/3Dmol's flat-field index: x*ny*nz + y*nz + z (z fastest).
  for (let ix = 0; ix < nx; ix++) {
    if (signal?.aborted) throw abortError();
    const x = spec.originBohr[0] + ix * spec.spacingBohr;
    for (let iy = 0; iy < ny; iy++) {
      const y = spec.originBohr[1] + iy * spec.spacingBohr;
      for (let iz = 0; iz < nz; iz++) {
        const z = spec.originBohr[2] + iz * spec.spacingBohr;
        ao.fill(0);
        for (const shell of preparedShells) {
          const center = spec.centers[shell.atomIndex];
          const dx = x - center[0], dy = y - center[1], dz = z - center[2];
          const r2 = dx * dx + dy * dy + dz * dz;
          let s = 0, p = 0;
          for (const primitive of shell.primitives) {
            const common = primitive.coefficient * Math.exp(-primitive.exponent * r2);
            s += common * primitive.normS;
            if (shell.angular === 'P') p += common * primitive.normP;
          }
          if (shell.angular === 'S') ao[shell.aoIndices[0]] = s;
          else {
            ao[shell.aoIndices[0]] = p * dx;
            ao[shell.aoIndices[1]] = p * dy;
            ao[shell.aoIndices[2]] = p * dz;
          }
        }
        let value = 0;
        for (let i = 0; i < ao.length; i++) value += orbital.coefficients[i] * ao[i];
        if (!Number.isFinite(value) || Math.abs(value) > 3.4e38) throw new Error('Stored Gaussian evaluation produced a non-finite or out-of-range value.');
        values[ix * ny * nz + iy * nz + iz] = value;
      }
    }
    if ((ix + 1) % yieldEverySlices === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  if (signal?.aborted) throw abortError();
  return Object.freeze({ ...spec, values, sourceIndex, occupancyMarker: orbital.occupancyMarker,
    eigenvalueSourceUnits: orbital.eigenvalueSourceUnits, valueUnits: 'bohr^-3/2',
    valueUnitsBasis: payload.basisConvention, sourceGeometry: payload.source.geometryBinding,
    atoms: payload.atoms.map((atom, atomIndex) => Object.freeze({ atomicNumber: atom.atomicNumber,
      positionBohr: Object.freeze(spec.centers[atomIndex]) })) });
}

export function storedGaussianCube(payload, evaluated, { label = 'Stored Gaussian MO' } = {}) {
  if (!evaluated || !(evaluated.values instanceof Float32Array) || evaluated.values.length !== evaluated.voxelCount
    || evaluated.dimensions.reduce((a, b) => a * b, 1) !== evaluated.voxelCount || evaluated.voxelCount > MAX_GRID_VOXELS) throw new Error('Stored Gaussian output grid is inconsistent.');
  const safeLabel = String(label).replace(/[\r\n\0]/g, ' ').slice(0, 120);
  const lines = [safeLabel, `Stored ${payload.source.provider} MO ${evaluated.sourceIndex}; source coefficient evaluation, no solver`,
    `${evaluated.atoms.length} ${evaluated.originBohr.map(value => value.toFixed(10)).join(' ')}`];
  for (let axis = 0; axis < 3; axis++) lines.push(`${evaluated.dimensions[axis]} ${evaluated.axesBohr[axis].map(value => value.toFixed(10)).join(' ')}`);
  for (const atom of evaluated.atoms) lines.push(`${atom.atomicNumber} 0.000000 ${atom.positionBohr.map(value => value.toFixed(10)).join(' ')}`);
  for (let i = 0; i < evaluated.values.length; i += 6) lines.push(Array.from(evaluated.values.subarray(i, i + 6), value => value.toExponential(7)).join(' '));
  return `${lines.join('\n')}\n`;
}

export const STORED_GAUSSIAN_LIMITS = Object.freeze({ maxAtoms: MAX_ATOMS, maxBasisFunctions: MAX_AO,
  maxMolecularOrbitals: MAX_MOS, maxGridVoxels: MAX_GRID_VOXELS });
